import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import { runProxySelfProbe } from "../proxy/probe-proxy.mjs";
import {
  NEGATIVE_PROBE_URL,
  SCENARIO_D_URL,
  SCENARIO_POLICIES,
  buildPhase1RoutingAllowlist,
} from "../fixtures/ums-fixtures.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import {
  INSTRUMENTATION_BOUNDARIES,
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyNonSyntheticResponses,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

function readInstalledPlaywrightVersion() {
  const pkgPath = path.join(HARNESS_ROOT, "node_modules", "playwright", "package.json");
  if (fs.existsSync(pkgPath)) {
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
  }
  const harnessPkg = JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, "package.json"), "utf8"));
  return harnessPkg.dependencies?.playwright || "unknown";
}

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export async function runPhase1Verification(options = {}) {
  const useHeadlessNew = Boolean(options.headlessNew);
  const cleanupProfile = options.cleanupProfile !== false;
  const startedAt = new Date().toISOString();
  const runtime = createCampaignRuntime({
    campaign: "phase1",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const profileDir = runtime.paths.phase1ProfileDir();
  prepareHardenedProfile(profileDir, { clean: true });

  // 1. Verify immutable baseline 0554 artifacts built by root `npm run build`
  const artifacts = verifyBaselineArtifacts(REPO_ROOT);

  // 2. Start local loopback deny-all proxy & run automated self-probe
  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();
  const selfProbe = await runProxySelfProbe(proxy);

  // Reset proxy logs after self-probe so browser runtime logs stay completely separate
  proxy.resetLogs();

  let browserVersion = null;
  let browserLaunchError = null;
  let browserSessionObserved = false;
  let routingController = null;
  let context = null;
  let serviceWorkerCount = null;
  const observedServiceWorkerUrls = new Set();

  const umsUrl = SCENARIO_POLICIES.A.entryUrl;
  const navigationResults = {
    syntheticUmsHttps: { url: umsUrl, status: "NOT TESTED", details: null },
    syntheticScenarioDHttps: { url: SCENARIO_D_URL, status: "NOT TESTED", details: null },
    connectOrderCheck: { status: "NOT TESTED", connectCountDuringFulfill: null, httpCountDuringFulfill: null },
    negativeRouteProbe: { url: NEGATIVE_PROBE_URL, status: "NOT TESTED", details: null },
  };

  let postDetectedFatal = false;
  const sessionTracker = createBrowserSessionTracker(proxy);
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });
  const session = campaignLifecycle.createSession({
    label: "phase1",
    profileDir,
    sessionTracker,
  });
  let lifecycleSummary = null;

  try {
    const launchOpts = buildChromiumLaunchOptions({
      extensionDir: artifacts.extensionDir,
      proxyServerUrl: proxyAddr.serverUrl,
      headlessNew: useHeadlessNew,
    });

    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);

    browserVersion = context.browser()?.version() || "unknown";
    for (const sw of context.serviceWorkers()) {
      observedServiceWorkerUrls.add(sw.url());
    }
    context.on("serviceworker", (sw) => {
      observedServiceWorkerUrls.add(sw.url());
    });
    serviceWorkerCount = observedServiceWorkerUrls.size;

    // Register catch-all route and response observers BEFORE creating or navigating any page
    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: "Phase1-Automated-Routing",
      allowlist: buildPhase1RoutingAllowlist(),
      onPostDetected: () => {
        postDetectedFatal = true;
      },
    });
    browserSessionObserved = true;

    const page = context.pages()[0] || (await context.newPage());

    // 3. Synthetic UMS HTTPS navigation (must fulfill in-memory without CONNECT to proxy)
    try {
      const resUms = await page.goto(umsUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
      const titleUms = await page.title();
      const hasForm = (await page.locator("#formDiemQTHT").count()) === 1;
      const fulfilledInRouteLog = routingController
        .getRouteLog()
        .some((e) => e.url === umsUrl && e.decision === "FULFILLED");

      const ok = resUms?.status() === 200 && titleUms.includes("AUD-35A Synthetic UMS") && hasForm && fulfilledInRouteLog;
      navigationResults.syntheticUmsHttps = {
        url: umsUrl,
        status: ok ? "PASS" : "FAIL",
        details: {
          httpStatus: resUms?.status() ?? null,
          title: titleUms,
          hasSyntheticForm: hasForm,
          fulfilledInRouteLog,
        },
      };
    } catch (err) {
      navigationResults.syntheticUmsHttps = {
        url: umsUrl,
        status: "FAIL",
        details: { error: err?.message || String(err) },
      };
    }

    // 4. Synthetic Scenario D HTTPS navigation (`https://example.com/` allowlisted & fulfilled in-memory)
    try {
      const resD = await page.goto(SCENARIO_D_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
      const titleD = await page.title();
      const fulfilledInRouteLog = routingController
        .getRouteLog()
        .some((e) => e.url === SCENARIO_D_URL && e.decision === "FULFILLED");

      const ok = resD?.status() === 200 && titleD.includes("AUD-35A Wrong-Origin Fixture") && fulfilledInRouteLog;
      navigationResults.syntheticScenarioDHttps = {
        url: SCENARIO_D_URL,
        status: ok ? "PASS" : "FAIL",
        details: {
          httpStatus: resD?.status() ?? null,
          title: titleD,
          fulfilledInRouteLog,
        },
      };
    } catch (err) {
      navigationResults.syntheticScenarioDHttps = {
        url: SCENARIO_D_URL,
        status: "FAIL",
        details: { error: err?.message || String(err) },
      };
    }

    // 5. Cross-check proxy CONNECT/HTTP log right after fulfilled HTTPS navigations
    const connectDuringFulfill = proxy.getConnectLog();
    const httpDuringFulfill = proxy.getHttpLog();
    const fulfillBothPassed =
      navigationResults.syntheticUmsHttps.status === "PASS" &&
      navigationResults.syntheticScenarioDHttps.status === "PASS";
    const connectOrderPassed =
      fulfillBothPassed && connectDuringFulfill.length === 0 && httpDuringFulfill.length === 0;

    navigationResults.connectOrderCheck = {
      status: connectOrderPassed ? "PASS" : "FAIL",
      connectCountDuringFulfill: connectDuringFulfill.length,
      httpCountDuringFulfill: httpDuringFulfill.length,
      connectEntriesDuringFulfill: connectDuringFulfill,
      httpEntriesDuringFulfill: httpDuringFulfill,
    };

    // 6. Negative route probe (`https://blocked.invalid/` must be ABORTED by context.route)
    let negError = null;
    try {
      await page.goto(NEGATIVE_PROBE_URL, { waitUntil: "domcontentloaded", timeout: 10000 });
    } catch (err) {
      negError = err?.message || String(err);
    }
    const abortedInRouteLog = routingController
      .getRouteLog()
      .some((e) => e.url === NEGATIVE_PROBE_URL && e.decision === "ABORTED");
    const negPassed = Boolean(negError) && abortedInRouteLog;
    navigationResults.negativeRouteProbe = {
      url: NEGATIVE_PROBE_URL,
      status: negPassed ? "PASS" : "FAIL",
      details: {
        navigationAborted: Boolean(negError),
        abortedInRouteLog,
        error: negError,
      },
    };
  } catch (err) {
    browserLaunchError = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(browserLaunchError);
    }
    navigationResults.syntheticUmsHttps.status = "BLOCKED";
    navigationResults.syntheticUmsHttps.details = { reason: browserLaunchError };
    navigationResults.syntheticScenarioDHttps.status = "BLOCKED";
    navigationResults.syntheticScenarioDHttps.details = { reason: browserLaunchError };
    navigationResults.connectOrderCheck.status = "BLOCKED";
    navigationResults.negativeRouteProbe.status = "BLOCKED";
    navigationResults.negativeRouteProbe.details = { reason: browserLaunchError };
  } finally {
    await session.closeContext({
      beforeClose: (ctx) => {
        for (const sw of ctx.serviceWorkers()) {
          observedServiceWorkerUrls.add(sw.url());
        }
        serviceWorkerCount = observedServiceWorkerUrls.size;
      },
    });
    await proxy.stop();
    lifecycleSummary = campaignLifecycle.finalize();
  }

  const browserSession = sessionTracker.getEvidence();
  const routeLog = routingController ? routingController.getRouteLog() : [];
  const observedEvents = routingController ? routingController.getObservedEvents() : null;
  const proxyHttpLog = proxy.getHttpLog();
  const proxyConnectLog = proxy.getConnectLog();
  const proxySnapshot = proxy.getRuntimeSnapshot();

  // Shared telemetry schema (returns NOT OBSERVED instead of assumed 0 when browser did not launch)
  const metrics = buildTelemetryMetrics({
    routingController,
    proxy,
    browserSessionObserved,
    browserSession,
  });

  // Save separated logs strictly in external runtime reports directory (never inside repo)
  const routeLogPath = runtime.getReportPath("route.log.json");
  const proxyHttpLogPath = runtime.getReportPath("proxy-http.log.json");
  const proxyConnectLogPath = runtime.getReportPath("proxy-connect.log.json");
  const selfProbeLogPath = runtime.getReportPath("proxy-self-probe.log.json");
  const reportPath = runtime.getReportPath("phase1-report.json");

  writeJsonFile(routeLogPath, routeLog);
  writeJsonFile(proxyHttpLogPath, proxyHttpLog);
  writeJsonFile(proxyConnectLogPath, proxyConnectLog);
  writeJsonFile(selfProbeLogPath, selfProbe);

  const egressSafetyGate = evaluateEgressSafetyGate(metrics, {
    proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
    proxy,
    browserSession,
  });
  const egressBreakdown = buildEgressBreakdown(metrics);
  const classifiedResponses = observedEvents
    ? classifyNonSyntheticResponses({
        nonSyntheticResponses: observedEvents.nonSyntheticResponses,
        proxyHttpLog,
        proxyHasForwardingCodePath: proxySnapshot.hasForwardingCodePath,
      })
    : null;

  const browserAllPassed =
    !browserLaunchError &&
    !postDetectedFatal &&
    lifecycleSummary?.runStatus === "COMPLETED" &&
    egressSafetyGate.passed &&
    navigationResults.syntheticUmsHttps.status === "PASS" &&
    navigationResults.syntheticScenarioDHttps.status === "PASS" &&
    navigationResults.connectOrderCheck.status === "PASS" &&
    navigationResults.negativeRouteProbe.status === "PASS";

  const overallPhase1Status =
    selfProbe.overallStatus === "PASS" && browserAllPassed
      ? "PASS"
      : browserLaunchError
        ? "PARTIAL"
        : "FAIL";

  const report = {
    schema: "aud35a-phase1-report-v6",
    startedAt,
    finishedAt: new Date().toISOString(),
    overallPhase1Status,
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      profileCleanedAfterClose: Boolean(lifecycleSummary && lifecycleSummary.cleanedProfileDirs.length > 0),
      lifecycle: lifecycleSummary,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      display: process.env.DISPLAY || null,
      launchMode: useHeadlessNew ? "chromium-headless-new (channel: chromium)" : "headed (headless: false)",
      playwrightVersion: readInstalledPlaywrightVersion(),
      chromiumVersion: browserVersion,
      observedServiceWorkersInContext: serviceWorkerCount,
      observedServiceWorkerUrls: Array.from(observedServiceWorkerUrls),
      serviceWorkerInterceptionLimitation: INSTRUMENTATION_BOUNDARIES.serviceWorkerInterception,
      browserLaunchError,
    },
    baselineArtifacts: artifacts,
    networkIsolation: {
      proxyAddress: proxyAddr.serverUrl,
      proxyRuntimeSnapshot: proxySnapshot,
      proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
      instrumentationScope: INSTRUMENTATION_BOUNDARIES,
      proxySelfProbe: {
        overallStatus: selfProbe.overallStatus,
        httpStatus: selfProbe.httpProbe.status,
        connectStatus: selfProbe.connectProbe.status,
        uniqueRequestIds: selfProbe.uniqueRequestIds,
        runtimeSnapshotValid: selfProbe.runtimeSnapshotValid,
        noForwardingCodePath: selfProbe.sourceAudit.noForwardingCodePath,
      },
      playwrightRouting: navigationResults,
      egressSafetyGate,
      egressBreakdown,
      metrics,
      observedContextEventCounts: observedEvents
        ? {
            requests: observedEvents.requests.length,
            pageRequests: observedEvents.pageRequests.length,
            serviceWorkerRequests: observedEvents.serviceWorkerRequests.length,
            unknownInitiatorRequests: observedEvents.unknownInitiatorRequests.length,
            syntheticResponses: observedEvents.syntheticResponses.length,
            proxyGeneratedDenialResponses: classifiedResponses.proxyGeneratedDenialResponses.length,
            ambiguousProxyResponses: classifiedResponses.ambiguousProxyResponses.length,
            remoteNonProductionResponsesAllStatuses: classifiedResponses.remoteNonProductionResponses.length,
            remoteProductionResponsesAllStatuses: classifiedResponses.remoteProductionResponses.length,
            remoteSuccessfulNonProductionResponses2xx: classifiedResponses.remoteSuccessfulNonProduction2xx.length,
            remoteSuccessfulProductionResponses2xx: classifiedResponses.remoteSuccessfulProduction2xx.length,
            failedRequests: observedEvents.failedRequests.length,
          }
        : null,
    },
    // Strict Phase 1 / Phase 2 boundary: NEVER mark Phase 2 items PASS in Phase 1
    phase2ManualScope: {
      toolbarClickScenariosABCD: "NOT TESTED",
      mv3ServiceWorkerIdleInactiveWakeUp: "NOT TESTED",
      domParserInstantiations: [1122, 1433, 2177, 2479, 3146],
      domParserCallSites: [
        { line: 1170, mime: "application/xml", description: "Parse XML from XLSX", phase1: "NOT TESTED", phase2Policy: "Read-only observation" },
        { line: 1408, mime: "text/html", description: "scanSingleClass initial scan/rescan", phase1: "NOT TESTED", phase2Policy: "Read-only observation" },
        { line: 2479, mime: "text/html", description: "Prefetch multi-column", phase1: "NOT TESTED", phase2Policy: "Read-only observation" },
        { line: 3166, mime: "text/html", description: "Pre-save parsing before POST", phase1: "NOT TESTED", phase2Policy: "NOT TESTED (0-POST policy)" },
      ],
      trustedTypesByMime: [
        { mime: "application/xml", callSite: 1170, description: "XLSX XML parsing", phase1: "NOT TESTED" },
        { mime: "text/html", callSite: 1408, description: "Initial scan/rescan", phase1: "NOT TESTED" },
        { mime: "text/html", callSite: 2479, description: "Prefetch multi-column", phase1: "NOT TESTED" },
        { mime: "text/html", callSite: 3166, description: "Pre-save parsing", phase1: "NOT TESTED" },
      ],
      googleChromeBrandedManualSmoke: "NOT TESTED",
    },
    logPaths: {
      report: reportPath,
      routeLog: routeLogPath,
      proxyHttpLog: proxyHttpLogPath,
      proxyConnectLog: proxyConnectLogPath,
      proxySelfProbeLog: selfProbeLogPath,
    },
  };

  writeJsonFile(reportPath, report);
  return report;
}
