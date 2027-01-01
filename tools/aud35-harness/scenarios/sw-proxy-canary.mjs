import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyInitiator,
  classifyNonSyntheticResponses,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

const FAIL_CLOSED_HOST_RESOLVER_RULE = "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";
const PROBE_A_HTTPS_URL = "https://sw-probe-a-https.invalid/aud35-sw-layer1-https";
const PROBE_A_HTTP_URL = "http://sw-probe-a-http.invalid/aud35-sw-layer1-http";
const PROBE_B_HTTPS_URL = "https://sw-canary-https.invalid/aud35-sw-layer2-connect-canary";
const PROBE_B_HTTP_URL = "http://sw-canary-http.invalid/aud35-sw-layer2-http-canary";

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function readInstalledPlaywrightVersion() {
  const pkgPath = path.join(HARNESS_ROOT, "node_modules", "playwright", "package.json");
  if (fs.existsSync(pkgPath)) {
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
  }
  return "unknown";
}

function isExtensionBackgroundWorker(worker) {
  const url = worker?.url?.() || "";
  return url.startsWith("chrome-extension://") && url.endsWith("/background.js");
}

async function waitForExtensionServiceWorker(context, timeoutMs = 15000) {
  const existing = context.serviceWorkers().find(isExtensionBackgroundWorker);
  if (existing) return existing;

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      context.off("serviceworker", onSw);
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for MV3 extension Service Worker`));
    }, timeoutMs);

    function onSw(worker) {
      if (isExtensionBackgroundWorker(worker)) {
        clearTimeout(timer);
        context.off("serviceworker", onSw);
        resolve(worker);
      }
    }

    context.on("serviceworker", onSw);
  });
}

async function evaluateSwGetFetch(worker, targetUrl) {
  return await worker.evaluate(async (url) => {
    try {
      const res = await fetch(url, { method: "GET", cache: "no-store" });
      const proxyHeader = res.headers.get("x-aud35-proxy");
      const proxyRequestId = res.headers.get("x-aud35-proxy-request-id");
      return {
        fetchResolved: true,
        status: res.status,
        type: res.type,
        proxyHeader,
        proxyRequestId,
      };
    } catch (err) {
      return {
        fetchResolved: false,
        errorName: err?.name || "Error",
        errorMessage: err?.message || String(err),
      };
    }
  }, targetUrl);
}

/**
 * Probe A: Real MV3 Extension Service Worker GET fetch with BOTH Layer 1 (context.route)
 * AND Layer 2 (loopback deny-all proxy) active. Empirically records whether BrowserContext
 * events, request.serviceWorker(), Page events, Layer 1 route handler, and/or Layer 2 proxy
 * observe or reject SW-originated requests.
 */
async function runProbeA({ artifacts, headlessNew, runtime, campaignLifecycle }) {
  const profileDir = runtime.paths.swCanaryProbeAProfileDir();
  prepareHardenedProfile(profileDir, { clean: true });

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();
  let context = null;

  const pageRequestEvents = [];
  const swRequestWorkerUrls = [];
  let workerUrl = null;
  let browserVersion = null;
  let error = null;
  let httpsOutcome = null;
  let httpOutcome = null;
  let routingController = null;
  let browserSessionObserved = false;

  const launchOpts = buildChromiumLaunchOptions({
    extensionDir: artifacts.extensionDir,
    proxyServerUrl: proxyAddr.serverUrl,
    headlessNew,
  });
  launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];

  const sessionTracker = createBrowserSessionTracker(proxy);
  const session = campaignLifecycle.createSession({
    label: "sw-canary-probe-a",
    profileDir,
    sessionTracker,
  });
  let closeOutcome = null;

  try {
    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);
    browserVersion = context.browser()?.version() || "unknown";

    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: "SW-ProbeA-Layer1And2",
      allowlist: new Map(),
    });
    browserSessionObserved = true;

    context.on("request", (req) => {
      const reqSw = typeof req.serviceWorker === "function" ? req.serviceWorker() : null;
      if (reqSw && (req.url() === PROBE_A_HTTPS_URL || req.url() === PROBE_A_HTTP_URL)) {
        swRequestWorkerUrls.push({ url: req.url(), workerUrl: reqSw.url() });
      }
    });

    const page = context.pages()[0] || (await context.newPage());
    page.on("request", (req) => {
      pageRequestEvents.push({ method: req.method(), url: req.url() });
    });

    const sw = await waitForExtensionServiceWorker(context);
    workerUrl = sw.url();

    httpsOutcome = await evaluateSwGetFetch(sw, PROBE_A_HTTPS_URL);
    httpOutcome = await evaluateSwGetFetch(sw, PROBE_A_HTTP_URL);
    // Allow asynchronous CDP/proxy log callbacks to flush
    await new Promise((r) => setTimeout(r, 250));
  } catch (err) {
    error = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(error);
    }
  } finally {
    closeOutcome = await session.closeContext();
    await proxy.stop();
  }

  const browserSession = sessionTracker.getEvidence();
  const routeLog = routingController ? routingController.getRouteLog() : [];
  const observed = routingController ? routingController.getObservedEvents() : null;
  const proxyHttpLog = proxy.getHttpLog();
  const proxyConnectLog = proxy.getConnectLog();
  const proxySnapshot = proxy.getRuntimeSnapshot();
  const metrics = buildTelemetryMetrics({
    routingController,
    proxy,
    browserSessionObserved,
    browserSession,
  });
  const egressSafetyGate = evaluateEgressSafetyGate(metrics, {
    proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
    proxy,
    browserSession,
  });

  const matchingContextRequests = observed
    ? observed.requests.filter((r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL)
    : [];
  const matchingSwInitiatorRequests = observed
    ? observed.serviceWorkerRequests.filter((r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL)
    : [];
  const matchingRouteEntries = routeLog.filter(
    (r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL
  );
  const matchingPageRequests = pageRequestEvents.filter(
    (r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL
  );
  const matchingFailedRequests = observed
    ? observed.failedRequests.filter((r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL)
    : [];
  const matchingResponses = observed
    ? observed.nonSyntheticResponses.filter((r) => r.url === PROBE_A_HTTPS_URL || r.url === PROBE_A_HTTP_URL)
    : [];
  const matchingProxyConnect = proxyConnectLog.filter((e) =>
    String(e.authority || e.host || "").includes("sw-probe-a-https.invalid")
  );
  const matchingProxyHttp = proxyHttpLog.filter((e) =>
    String(e.url || e.host || "").includes("sw-probe-a-http.invalid")
  );

  const httpsBlockedByLayer1 = matchingRouteEntries.some(
    (e) => e.url === PROBE_A_HTTPS_URL && e.decision === "ABORTED"
  );
  const httpBlockedByLayer1 = matchingRouteEntries.some(
    (e) => e.url === PROBE_A_HTTP_URL && e.decision === "ABORTED"
  );
  const httpsBlockedByLayer2 = matchingProxyConnect.some((e) => e.decision === "DENIED_403");
  const httpBlockedByLayer2 = matchingProxyHttp.some((e) => e.decision === "DENIED_403");

  return {
    probe: "Probe-A-Layer1-And-Layer2-Active",
    status: error
      ? "BLOCKED"
      : (httpsBlockedByLayer1 || httpsBlockedByLayer2) &&
          (httpBlockedByLayer1 || httpBlockedByLayer2) &&
          egressSafetyGate.passed &&
          closeOutcome.contextClosed
        ? "PASS"
        : "FAIL",
    error,
    browserVersion,
    contextLifecycle: closeOutcome,
    extensionServiceWorkerUrl: workerUrl,
    failClosedHostResolverRule: FAIL_CLOSED_HOST_RESOLVER_RULE,
    proxyAddress: proxyAddr.serverUrl,
    proxyRuntimeSnapshot: proxySnapshot,
    targets: {
      https: PROBE_A_HTTPS_URL,
      http: PROBE_A_HTTP_URL,
    },
    workerFetchOutcomes: {
      https: httpsOutcome,
      http: httpOutcome,
    },
    empiricalFindings: {
      observedByBrowserContextRequestEvent: matchingContextRequests.length,
      observedWithServiceWorkerInitiator: matchingSwInitiatorRequests.length,
      requestServiceWorkerMatchesExactExtensionWorker:
        Boolean(workerUrl) &&
        swRequestWorkerUrls.length === 2 &&
        swRequestWorkerUrls.every((e) => e.workerUrl === workerUrl),
      requestServiceWorkerEntries: swRequestWorkerUrls,
      observedByPageRequestEvent: matchingPageRequests.length,
      observedByLayer1RouteHandler: matchingRouteEntries.length,
      httpsBlockedByLayer1,
      httpBlockedByLayer1,
      httpsDeniedByLayer2ProxyConnect: httpsBlockedByLayer2,
      httpDeniedByLayer2ProxyHttp: httpBlockedByLayer2,
      observedFailedRequests: matchingFailedRequests,
      observedResponses: matchingResponses,
      layer1RouteEntries: matchingRouteEntries,
      layer2ProxyConnectEntries: matchingProxyConnect,
      layer2ProxyHttpEntries: matchingProxyHttp,
    },
    egressSafetyGate,
    egressBreakdown: buildEgressBreakdown(metrics),
    metrics,
  };
}

/**
 * Probe B: Real MV3 Extension Service Worker Layer 2-ONLY Chromium integration canary.
 * Launches a dedicated context with NO context.route() registered, keeping local loopback
 * deny-all proxy + fail-closed host-resolver rules active, and empirically verifies Chromium
 * sends SW-originated HTTPS CONNECT and HTTP GET requests through the local loopback proxy
 * where they are denied with 403 Forbidden + unique X-AUD35-Proxy-Request-Id (zero forwarding,
 * zero remote egress, zero POST).
 */
async function runProbeB({ artifacts, headlessNew, runtime, campaignLifecycle }) {
  const profileDir = runtime.paths.swCanaryProbeBProfileDir();
  prepareHardenedProfile(profileDir, { clean: true });

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();
  let context = null;

  const contextRequests = [];
  const contextResponses = [];
  const contextFailedRequests = [];
  let workerUrl = null;
  let browserVersion = null;
  let error = null;
  let httpsOutcome = null;
  let httpOutcome = null;

  const launchOpts = buildChromiumLaunchOptions({
    extensionDir: artifacts.extensionDir,
    proxyServerUrl: proxyAddr.serverUrl,
    headlessNew,
  });
  launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];

  const sessionTracker = createBrowserSessionTracker(proxy);
  const session = campaignLifecycle.createSession({
    label: "sw-canary-probe-b",
    profileDir,
    sessionTracker,
  });

  const startSnapshot = proxy.getRuntimeSnapshot();
  // Fail-closed pre-flight check BEFORE running canary
  const failClosedVerified =
    launchOpts.proxy?.server === proxyAddr.serverUrl &&
    proxyAddr.host === "127.0.0.1" &&
    startSnapshot.state === "STARTED" &&
    startSnapshot.boundLoopback === true &&
    startSnapshot.hasForwardingCodePath === false &&
    launchOpts.args.includes(`--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`);

  if (!failClosedVerified) {
    const closeOutcome = session.markNoContextCreated(
      "Fail-closed proxy/resolver invariants could not be verified before canary launch"
    );
    await proxy.stop();
    return {
      probe: "Probe-B-Layer2-Only-Canary",
      status: "BLOCKED",
      error: "Fail-closed proxy/resolver invariants could not be verified before canary launch",
      contextLifecycle: closeOutcome,
    };
  }

  let closeOutcome = null;
  try {
    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);
    browserVersion = context.browser()?.version() || "unknown";

    // Intentionally NO context.route() registered — pure Layer 2 backstop canary
    context.on("request", (req) => {
      contextRequests.push({
        method: req.method(),
        url: req.url(),
        initiator: classifyInitiator(req),
      });
    });
    context.on("response", (res) => {
      const req = res.request();
      const rawHeaders = typeof res.headers === "function" ? res.headers() : {};
      const readLower = (name) => {
        for (const [k, v] of Object.entries(rawHeaders)) {
          if (k.toLowerCase() === name) return String(v ?? "");
        }
        return "";
      };
      const proxyHeader = readLower("x-aud35-proxy").trim().toLowerCase();
      const proxyRequestId = readLower("x-aud35-proxy-request-id").trim();
      contextResponses.push({
        method: req.method(),
        url: res.url(),
        status: res.status(),
        is2xx: res.status() >= 200 && res.status() < 300,
        isProductionHost: false,
        hasProxyDenyHeader: proxyHeader === "deny-all",
        proxyRequestId: proxyRequestId || null,
        initiator: classifyInitiator(req),
      });
    });
    context.on("requestfailed", (req) => {
      contextFailedRequests.push({
        method: req.method(),
        url: req.url(),
        initiator: classifyInitiator(req),
        failureText: req.failure()?.errorText || "unknown",
      });
    });

    const sw = await waitForExtensionServiceWorker(context);
    workerUrl = sw.url();

    httpsOutcome = await evaluateSwGetFetch(sw, PROBE_B_HTTPS_URL);
    httpOutcome = await evaluateSwGetFetch(sw, PROBE_B_HTTP_URL);
    await new Promise((r) => setTimeout(r, 250));
  } catch (err) {
    error = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(error);
    }
  } finally {
    closeOutcome = await session.closeContext();
    await proxy.stop();
  }

  const browserSession = sessionTracker.getEvidence();
  void browserSession;
  const proxyHttpLog = proxy.getHttpLog();
  const proxyConnectLog = proxy.getConnectLog();
  const proxySnapshot = proxy.getRuntimeSnapshot();

  const connectEntries = proxyConnectLog.filter((e) =>
    String(e.authority || e.host || "").includes("sw-canary-https.invalid")
  );
  const httpEntries = proxyHttpLog.filter((e) =>
    String(e.url || e.host || "").includes("sw-canary-http.invalid")
  );

  const classified = classifyNonSyntheticResponses({
    nonSyntheticResponses: contextResponses,
    proxyHttpLog,
    proxyHasForwardingCodePath: proxySnapshot.hasForwardingCodePath,
  });

  const httpsConnectDenied403 = connectEntries.some((e) => e.decision === "DENIED_403" && Boolean(e.requestId));
  const httpsFetchRejected = httpsOutcome?.fetchResolved === false;
  const httpProxyDenied403 = httpEntries.some((e) => e.decision === "DENIED_403" && Boolean(e.requestId));
  const httpRequestIdCorrelated =
    Boolean(httpOutcome?.proxyRequestId) &&
    httpEntries.some((e) => e.requestId === httpOutcome.proxyRequestId);
  const httpWorkerSawProxy403 =
    httpOutcome?.fetchResolved === true &&
    httpOutcome?.status === 403 &&
    String(httpOutcome?.proxyHeader || "").toLowerCase() === "deny-all" &&
    httpRequestIdCorrelated;
  const zeroRemoteOriginResponses =
    classified.remoteNonProductionResponses.length === 0 &&
    classified.remoteProductionResponses.length === 0 &&
    classified.ambiguousProxyResponses.length === 0;
  const zeroPostAttempts =
    !contextRequests.some((r) => r.method.toUpperCase() === "POST") &&
    !proxyHttpLog.some((e) => String(e.method || "").toUpperCase() === "POST");

  const canaryPassed =
    !error &&
    failClosedVerified &&
    closeOutcome.contextClosed &&
    httpsConnectDenied403 &&
    httpsFetchRejected &&
    httpProxyDenied403 &&
    (httpWorkerSawProxy403 || httpOutcome?.fetchResolved === false) &&
    zeroRemoteOriginResponses &&
    zeroPostAttempts &&
    proxySnapshot.hasForwardingCodePath === false;

  return {
    probe: "Probe-B-Layer2-Only-Canary",
    status: error ? "BLOCKED" : canaryPassed ? "PASS" : "FAIL",
    error,
    browserVersion,
    contextLifecycle: closeOutcome,
    extensionServiceWorkerUrl: workerUrl,
    failClosedVerified,
    failClosedHostResolverRule: FAIL_CLOSED_HOST_RESOLVER_RULE,
    proxyAddress: proxyAddr.serverUrl,
    proxyRuntimeSnapshot: proxySnapshot,
    proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
    layer1RouteRegistered: false,
    targets: {
      https: PROBE_B_HTTPS_URL,
      http: PROBE_B_HTTP_URL,
    },
    workerFetchOutcomes: {
      https: httpsOutcome,
      http: httpOutcome,
    },
    checks: {
      httpsConnectDenied403,
      httpsFetchRejected,
      httpProxyDenied403,
      httpRequestIdCorrelated,
      httpWorkerSawProxy403,
      zeroRemoteOriginResponses,
      zeroPostAttempts,
      noForwardingCodePath: proxySnapshot.hasForwardingCodePath === false,
      resolverDidNotSuppressProxyDelivery: httpsConnectDenied403 && httpProxyDenied403,
    },
    empiricalLogs: {
      proxyConnectEntries: connectEntries,
      proxyHttpEntries: httpEntries,
      totalProxyConnectDenied: proxyConnectLog.filter((e) => e.decision === "DENIED_403").length,
      totalProxyHttpDenied: proxyHttpLog.filter((e) => e.decision === "DENIED_403").length,
      contextRequests,
      contextResponses,
      contextFailedRequests,
      classifiedResponses: {
        proxyGeneratedDenials: classified.proxyGeneratedDenialResponses.length,
        ambiguousProxyResponses: classified.ambiguousProxyResponses.length,
        remoteNonProductionResponses: classified.remoteNonProductionResponses.length,
        remoteProductionResponses: classified.remoteProductionResponses.length,
      },
    },
  };
}

export async function runServiceWorkerProxyCanary(options = {}) {
  const headlessNew = Boolean(options.headlessNew);
  const cleanupProfile = options.cleanupProfile !== false;
  const startedAt = new Date().toISOString();
  const artifacts = verifyBaselineArtifacts(REPO_ROOT);
  const runtime = createCampaignRuntime({
    campaign: "sw-canary",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });

  const probeA = await runProbeA({ artifacts, headlessNew, runtime, campaignLifecycle });
  const probeB = await runProbeB({ artifacts, headlessNew, runtime, campaignLifecycle });
  const lifecycleSummary = campaignLifecycle.finalize();

  const overallStatus =
    lifecycleSummary.runStatus === "COMPLETED" && probeA.status === "PASS" && probeB.status === "PASS"
      ? "PASS"
      : probeA.status === "BLOCKED" || probeB.status === "BLOCKED"
        ? "BLOCKED"
        : "FAIL";

  const outPath = runtime.getReportPath("sw-proxy-canary-report.json");
  const report = {
    schema: "aud35a-sw-proxy-canary-v2",
    startedAt,
    finishedAt: new Date().toISOString(),
    overallStatus,
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      reportPath: outPath,
      profileCleanedAfterClose: Boolean(lifecycleSummary.cleanedProfileDirs.length > 0),
      lifecycle: lifecycleSummary,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      launchMode: headlessNew ? "chromium-headless-new (channel: chromium)" : "headed (headless: false)",
      playwrightVersion: readInstalledPlaywrightVersion(),
    },
    probeA,
    probeB,
  };

  writeJsonFile(outPath, report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const headlessNew = process.argv.includes("--headless-new");
  const report = await runServiceWorkerProxyCanary({ headlessNew });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.overallStatus === "PASS" ? 0 : report.overallStatus === "BLOCKED" ? 2 : 1);
}
