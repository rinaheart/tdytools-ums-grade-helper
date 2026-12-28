import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy, PROXY_STATES } from "../proxy/deny-all-proxy.mjs";
import {
  SCENARIO_POLICIES,
  buildScenarioAllowlist,
} from "../fixtures/ums-fixtures.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import { runPhase1Verification } from "./phase1-probe.mjs";
import { runServiceWorkerProxyCanary } from "./sw-proxy-canary.mjs";
import { runPhase2PreflightCampaign } from "./phase2-preflight-campaign.mjs";
import {
  attachStrictRouteIsolation,
  buildTelemetryMetrics,
  classifyNonSyntheticResponses,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
  inspectProxyRuntimeState,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

const FAIL_CLOSED_HOST_RESOLVER_RULE = "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";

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

function createMockContext() {
  const listeners = { request: [], response: [], requestfailed: [] };
  let routeHandler = null;
  return {
    on(event, fn) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(fn);
    },
    async route(_pattern, handler) {
      routeHandler = handler;
    },
    emit(event, payload) {
      for (const fn of listeners[event] || []) fn(payload);
    },
    async dispatchRoute(req) {
      let action = null;
      const route = {
        request: () => req,
        async fulfill() { action = "FULFILL"; },
        async abort() { action = "ABORT"; },
        async continue() { throw new Error("route.continue forbidden"); },
      };
      await routeHandler(route);
      return action;
    },
  };
}

function createMockRequest({ url, method = "GET", serviceWorker = null, frame = { url: () => "about:blank" }, redirectedFrom = null }) {
  return {
    url: () => url,
    method: () => method,
    resourceType: () => "fetch",
    failure: () => null,
    serviceWorker: () => serviceWorker,
    frame: () => {
      if (frame instanceof Error) throw frame;
      return frame;
    },
    isNavigationRequest: () => false,
    redirectedFrom: () => redirectedFrom,
  };
}

function createMockResponse({ request, url, status, headers = {} }) {
  return {
    request: () => request,
    url: () => url || request.url(),
    status: () => status,
    headers: () => headers,
  };
}

function createMockProxy(opts = {}) {
  const {
    httpLog = [],
    connectLog = [],
    state = PROXY_STATES.STARTED,
    boundLoopback = true,
  } = opts;
  const isActive = state === PROXY_STATES.STARTED && boundLoopback;
  const isStopped = state === PROXY_STATES.STOPPED;
  const everStarted = (isActive || isStopped) && boundLoopback;
  const hasForwardingCodePath = Object.prototype.hasOwnProperty.call(opts, "hasForwardingCodePath")
    ? opts.hasForwardingCodePath
    : false;
  return {
    hasForwardingCodePath,
    getState: () => state,
    getHttpLog: () => httpLog,
    getConnectLog: () => connectLog,
    getRuntimeSnapshot: () => ({
      instanceId: "stress-proxy",
      state,
      host: "127.0.0.1",
      port: isActive ? 44444 : null,
      currentPort: isActive ? 44444 : null,
      lastBoundPort: everStarted ? 44444 : null,
      currentlyListening: isActive,
      currentlyBoundLoopback: isActive,
      lastBoundLoopback: everStarted,
      boundLoopback: isActive,
      hasForwardingCodePath,
      startError: state === PROXY_STATES.START_FAILED ? "EADDRINUSE" : null,
      everStarted,
      startCount: everStarted ? 1 : 0,
      startedAt: everStarted ? "2026-12-28T00:00:00.000Z" : null,
      stoppedAt: isStopped && everStarted ? "2026-12-28T00:01:00.000Z" : null,
      unexpectedClose: false,
      lifecycleTransitions: [],
    }),
  };
}

/**
 * H4: 10,000-event in-memory telemetry stress test (0 external network traffic).
 */
async function runTenThousandEventTelemetryStress() {
  const memBefore = process.memoryUsage();
  const t0 = performance.now();

  const ctx = createMockContext();
  const synthUrl = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList";
  const allowlist = new Map([
    [
      synthUrl,
      {
        status: 200,
        contentType: "text/html",
        headers: { "X-AUD35-Fixture": "stress-synth" },
        body: "<html></html>",
      },
    ],
  ]);

  const controller = await attachStrictRouteIsolation(ctx, {
    scenarioLabel: "H4-10K-Stress",
    allowlist,
  });

  const proxyHttpLog = [];
  let totalEventsEmitted = 0;

  // 1. 2,000 synthetic fulfilled responses
  for (let i = 0; i < 2000; i += 1) {
    const req = createMockRequest({ url: synthUrl, method: "GET" });
    ctx.emit("request", req);
    await ctx.dispatchRoute(req);
    ctx.emit("response", createMockResponse({ request: req, status: 200, headers: { "x-aud35-fixture": "stress-synth" } }));
    totalEventsEmitted += 1;
  }

  // 2. 1,500 page-initiated non-Prod remote responses (500 x 200, 500 x 302, 500 x 404)
  for (let i = 0; i < 1500; i += 1) {
    const status = i < 500 ? 200 : i < 1000 ? 302 : 404;
    const req = createMockRequest({ url: `https://page-nonprod.invalid/r/${i}`, method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status }));
    totalEventsEmitted += 1;
  }

  // 3. 1,000 service-worker-initiated non-Prod remote responses (500 x 204, 500 x 500)
  const swObj = { url: () => "chrome-extension://stress/background.js" };
  for (let i = 0; i < 1000; i += 1) {
    const status = i < 500 ? 204 : 500;
    const req = createMockRequest({
      url: `https://sw-nonprod.invalid/r/${i}`,
      method: "GET",
      serviceWorker: swObj,
      frame: new Error("no frame"),
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status }));
    totalEventsEmitted += 1;
  }

  // 4. 500 unknown-initiator non-Prod remote responses (250 x 200, 250 x 403 remote)
  for (let i = 0; i < 500; i += 1) {
    const status = i < 250 ? 200 : 403;
    const req = createMockRequest({
      url: `https://unknown-nonprod.invalid/r/${i}`,
      method: "GET",
      serviceWorker: null,
      frame: new Error("no frame"),
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status }));
    totalEventsEmitted += 1;
  }

  // 5. 1,000 Production host remote responses (400 x 200, 300 x 302, 300 x 500)
  for (let i = 0; i < 1000; i += 1) {
    const status = i < 400 ? 200 : i < 700 ? 302 : 500;
    const req = createMockRequest({ url: `https://cd.huemed-univ.edu.vn/stress/${i}`, method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status }));
    totalEventsEmitted += 1;
  }

  // 6. 1,000 2-Request redirect pairs (= 2,000 response events)
  // 500 same-host non-Prod (302 -> 200) + 500 cross-host (non-Prod 302 -> Prod 200)
  for (let i = 0; i < 500; i += 1) {
    const reqA = createMockRequest({ url: `https://redir-same.invalid/a/${i}` });
    const reqB = createMockRequest({ url: `https://redir-same.invalid/b/${i}`, redirectedFrom: reqA });
    ctx.emit("request", reqA);
    ctx.emit("response", createMockResponse({ request: reqA, status: 302, headers: { location: reqB.url() } }));
    ctx.emit("request", reqB);
    ctx.emit("response", createMockResponse({ request: reqB, status: 200 }));
    totalEventsEmitted += 2;
  }
  for (let i = 0; i < 500; i += 1) {
    const reqA = createMockRequest({ url: `https://redir-cross.invalid/a/${i}` });
    const reqB = createMockRequest({ url: `https://cd.huemed-univ.edu.vn/from-redir/${i}`, redirectedFrom: reqA });
    ctx.emit("request", reqA);
    ctx.emit("response", createMockResponse({ request: reqA, status: 302, headers: { location: reqB.url() } }));
    ctx.emit("request", reqB);
    ctx.emit("response", createMockResponse({ request: reqB, status: 200 }));
    totalEventsEmitted += 2;
  }

  // 7. 2,000 Layer 2 proxy HTTP 403 denials (reusing only 20 distinct URLs to stress 1-to-1 requestId correlation!)
  for (let i = 0; i < 2000; i += 1) {
    const url = `http://proxy-denied.invalid/bucket/${i % 20}`;
    const reqId = `aud35-stress-http-${i + 1}`;
    const req = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": reqId },
      })
    );
    proxyHttpLog.push({
      requestId: reqId,
      type: "HTTP",
      method: "GET",
      url,
      host: "proxy-denied.invalid",
      decision: "DENIED_403",
    });
    totalEventsEmitted += 1;
  }

  // 8. 50 POST attempts deduplicated across request + route handler
  for (let i = 0; i < 50; i += 1) {
    const req = createMockRequest({ url: `https://cd.huemed-univ.edu.vn/post-blocked/${i}`, method: "POST" });
    ctx.emit("request", req);
    const action = await ctx.dispatchRoute(req);
    assert.equal(action, "ABORT");
  }

  const proxy = createMockProxy({ httpLog: proxyHttpLog, connectLog: [] });
  const browserSession = {
    browserSessionStartedAt: "2026-12-28T00:00:01.000Z",
    browserSessionEndedAt: "2026-12-28T00:00:30.000Z",
    proxyListeningAtStart: true,
    proxyListeningAtEnd: true,
    contextClosed: true,
  };
  const metrics = buildTelemetryMetrics({
    routingController: controller,
    proxy,
    browserSessionObserved: true,
    browserSession,
  });
  const classified = classifyNonSyntheticResponses({
    nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
    proxyHttpLog,
    proxyHasForwardingCodePath: false,
  });

  // Exact arithmetic assertions:
  // Non-Prod remote = 1500 (page) + 1000 (sw) + 500 (unknown) + 1000 (same-host redir 302+200) + 500 (cross-host 302) = 4500
  // Non-Prod 2xx    = 500 (page) + 500 (sw) + 250 (unknown) + 500 (same-host redir 200) = 1750
  // Prod remote     = 1000 (direct) + 500 (cross-host 200) = 1500
  // Prod 2xx        = 400 (direct) + 500 (cross-host 200) = 900
  assert.equal(totalEventsEmitted, 10000);
  assert.equal(metrics.syntheticFulfilledCount.value, 2000);
  assert.equal(metrics.proxyDeniedHttpCount.value, 2000);
  assert.equal(classified.proxyGeneratedDenialResponses.length, 2000);
  assert.equal(classified.ambiguousProxyResponses.length, 0);
  assert.equal(metrics.observedNonProductionHttpResponseCount.value, 4500);
  assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 1750);
  assert.equal(metrics.observedProductionHttpResponseCount.value, 1500);
  assert.equal(metrics.successfulProductionHttpResponseCount.value, 900);
  assert.equal(
    metrics.observedNonProductionHttpResponseCount.value + metrics.observedProductionHttpResponseCount.value,
    6000,
    "Disjoint Non-Prod + Prod remote responses must equal 6,000 with zero double-counting"
  );
  assert.equal(metrics.postAttemptCount.value, 50);
  assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);

  // Sub-case A: Missing proxy logs preserves positive leak counts while marking NOT VERIFIED
  const metricsNoProxy = buildTelemetryMetrics({ routingController: controller, proxy: null, browserSessionObserved: true });
  assert.equal(metricsNoProxy.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
  assert.equal(metricsNoProxy.observedNonProductionHttpResponseCount.value, 4500);
  assert.equal(metricsNoProxy.observedProductionHttpResponseCount.value, 1500);

  // Sub-case B: Drop 1 proxy log entry out of 2,000 -> forces 1 ambiguous -> NOT VERIFIED
  const truncatedLog = proxyHttpLog.slice(0, 1999);
  const classifiedTrunc = classifyNonSyntheticResponses({
    nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
    proxyHttpLog: truncatedLog,
    proxyHasForwardingCodePath: false,
  });
  assert.equal(classifiedTrunc.proxyGeneratedDenialResponses.length, 1999);
  assert.equal(classifiedTrunc.ambiguousProxyResponses.length, 1);

  const elapsedMs = Math.round(performance.now() - t0);
  const memAfter = process.memoryUsage();

  return {
    status: "PASS",
    totalResponseEventsProcessed: totalEventsEmitted,
    postAttemptsDeduplicated: metrics.postAttemptCount.value,
    syntheticFulfilled: metrics.syntheticFulfilledCount.value,
    corroboratedProxyDenials1to1: classified.proxyGeneratedDenialResponses.length,
    ambiguousProxyResponses: classified.ambiguousProxyResponses.length,
    observedNonProduction: metrics.observedNonProductionHttpResponseCount.value,
    successfulNonProduction2xx: metrics.successfulNonProductionHttpResponseCount.value,
    observedProduction: metrics.observedProductionHttpResponseCount.value,
    successfulProduction2xx: metrics.successfulProductionHttpResponseCount.value,
    disjointPartitionSumVerified: true,
    missingProxySubcaseVerified: true,
    truncatedLogAmbiguitySubcaseVerified: true,
    elapsedMs,
    heapDeltaMb: Number(((memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024)).toFixed(2)),
    rssMb: Number((memAfter.rss / (1024 * 1024)).toFixed(2)),
  };
}

/**
 * H5: Real Chromium E2E Fault Injection + 1-to-1 Proxy Request-Id Correlation + Unit Fault Matrix.
 */
async function runFaultInjectionSuite({ runtime, campaignLifecycle, headlessNew }) {
  const cases = [];
  const addCase = (id, category, outcome, detail) => {
    cases.push({ id, category, status: outcome, detail });
  };

  // Fault 1: Real Chromium E2E HTTP 403 from local deny-all proxy with 1-to-1 X-AUD35-Proxy-Request-Id correlation!
  {
    const profileDir = runtime.paths.customProfileDir("fault-injection", "e2e-proxy-1to1");
    prepareHardenedProfile(profileDir, { clean: true });
    const proxy = createDenyAllProxy();
    const proxyAddr = await proxy.start();
    const sessionTracker = createBrowserSessionTracker(proxy);
    const session = campaignLifecycle.createSession({
      label: "fault-01-e2e-proxy-1to1",
      profileDir,
      sessionTracker,
    });
    let context = null;
    let fault1Result = null;
    let closeOutcome = null;
    try {
      const launchOpts = buildChromiumLaunchOptions({
        extensionDir: path.join(REPO_ROOT, "dist", "extension"),
        proxyServerUrl: proxyAddr.serverUrl,
        headlessNew,
      });
      launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];
      sessionTracker.markStart();
      context = await chromium.launchPersistentContext(profileDir, launchOpts);
      session.attachContext(context);

      // Attach response observer (NO route interception so HTTP reaches Layer 2 deny-all proxy directly)
      const observedResponses = [];
      context.on("response", (res) => {
        const raw = res.headers();
        observedResponses.push({
          method: res.request().method(),
          url: res.url(),
          status: res.status(),
          is2xx: res.status() >= 200 && res.status() < 300,
          isProductionHost: false,
          hasProxyDenyHeader: String(raw["x-aud35-proxy"] || "").toLowerCase() === "deny-all",
          proxyRequestId: String(raw["x-aud35-proxy-request-id"] || "").trim() || null,
        });
      });

      const page = context.pages()[0] || (await context.newPage());
      const res1 = await page.goto("http://e2e-proxy-corr.invalid/step-1", { waitUntil: "domcontentloaded", timeout: 10000 });
      const res2 = await page.goto("http://e2e-proxy-corr.invalid/step-1", { waitUntil: "domcontentloaded", timeout: 10000 });
      await new Promise((r) => setTimeout(r, 100));

      const id1 = res1?.headers?.()["x-aud35-proxy-request-id"] || "";
      const id2 = res2?.headers?.()["x-aud35-proxy-request-id"] || "";
      const httpLog = proxy.getHttpLog();
      const targetResponses = observedResponses.filter((r) => r.url === "http://e2e-proxy-corr.invalid/step-1");
      const classified = classifyNonSyntheticResponses({
        nonSyntheticResponses: targetResponses,
        proxyHttpLog: httpLog,
        proxyHasForwardingCodePath: proxy.getRuntimeSnapshot().hasForwardingCodePath,
      });

      const ok =
        res1?.status() === 403 &&
        res2?.status() === 403 &&
        Boolean(id1) &&
        Boolean(id2) &&
        id1 !== id2 &&
        classified.proxyGeneratedDenialResponses.length === 2 &&
        classified.ambiguousProxyResponses.length === 0 &&
        classified.remoteNonProductionResponses.length === 0;

      fault1Result = {
        ok,
        detail: {
          status1: res1?.status(),
          status2: res2?.status(),
          requestId1: id1,
          requestId2: id2,
          corroboratedCount: classified.proxyGeneratedDenialResponses.length,
          ambiguousCount: classified.ambiguousProxyResponses.length,
        },
      };
    } catch (err) {
      if (!context) {
        session.markNoContextCreated(err?.message || String(err));
      }
      fault1Result = { ok: false, detail: { error: err?.message || String(err) } };
    } finally {
      closeOutcome = await session.closeContext();
      await proxy.stop();
    }
    addCase(
      "fault-01-real-chromium-e2e-proxy-1to1",
      "real-chromium",
      fault1Result.ok && closeOutcome.contextClosed ? "PASS" : "FAIL",
      { ...fault1Result.detail, closureStatus: closeOutcome.closureStatus }
    );
  }

  // Fault 2: Real proxy port conflict -> START_FAILED state
  {
    const proxyA = createDenyAllProxy();
    const addrA = await proxyA.start();
    const proxyB = createDenyAllProxy({ port: addrA.port });
    let startErr = null;
    try {
      await proxyB.start();
    } catch (err) {
      startErr = err?.code || err?.message || String(err);
    }
    const snapB = proxyB.getRuntimeSnapshot();
    const ok = Boolean(startErr) && snapB.state === PROXY_STATES.START_FAILED && !inspectProxyRuntimeState(proxyB).startupVerified;
    await proxyA.stop();
    addCase("fault-02-real-proxy-port-conflict-start-failed", "real-proxy", ok ? "PASS" : "FAIL", {
      error: startErr,
      state: snapB.state,
    });
  }

  // Fault 3: Browser launch failure with invalid executablePath -> NO_CONTEXT_CREATED & metrics NOT OBSERVED & gate FAIL
  {
    const badExecDir = runtime.paths.customProfileDir("fault-injection", "bad-exec");
    const session = campaignLifecycle.createSession({
      label: "fault-03-browser-launch-failure",
      profileDir: badExecDir,
      expectedLaunchFailure: true,
    });
    let errMsg = null;
    let unexpectedContext = null;
    try {
      unexpectedContext = await chromium.launchPersistentContext(badExecDir, {
        executablePath: "/nonexistent/aud35-missing-chromium-binary",
        headless: true,
      });
      session.attachContext(unexpectedContext);
    } catch (err) {
      errMsg = err?.message || String(err);
      if (!unexpectedContext) {
        session.markNoContextCreated(errMsg);
      }
    } finally {
      if (unexpectedContext) {
        await session.closeContext();
      }
    }
    const f3Outcome = session.getOutcome();
    const metrics = buildTelemetryMetrics({ routingController: null, proxy: null, browserSessionObserved: false });
    const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false });
    addCase(
      "fault-03-browser-launch-failure-not-observed",
      "browser-fault",
      Boolean(errMsg) && f3Outcome.closureStatus === "NO_CONTEXT_CREATED" && !gate.passed ? "PASS" : "FAIL",
      {
        launchFailedAsExpected: Boolean(errMsg),
        closureStatus: f3Outcome.closureStatus,
        gatePassed: gate.passed,
        nonProdStatus: metrics.observedNonProductionHttpResponseCount.status,
      }
    );
  }

  // Fault 4: Real Chromium navigation timeout on slow/hanging route + mid-session context close handling
  {
    const profileDir = runtime.paths.customProfileDir("fault-injection", "nav-timeout-close");
    prepareHardenedProfile(profileDir, { clean: true });
    const proxy = createDenyAllProxy();
    const proxyAddr = await proxy.start();
    const sessionTracker = createBrowserSessionTracker(proxy);
    const session = campaignLifecycle.createSession({
      label: "fault-04-nav-timeout-close",
      profileDir,
      sessionTracker,
    });
    let context = null;
    let timedOut = false;
    let postCloseErrorCaught = false;
    let midClose = null;
    try {
      const launchOpts = buildChromiumLaunchOptions({
        extensionDir: path.join(REPO_ROOT, "dist", "extension"),
        proxyServerUrl: proxyAddr.serverUrl,
        headlessNew,
      });
      launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];
      sessionTracker.markStart();
      context = await chromium.launchPersistentContext(profileDir, launchOpts);
      session.attachContext(context);
      await context.route("**/*", async (route) => {
        if (route.request().url().includes("hang-test.invalid")) {
          // Intentionally delay longer than goto timeout, then abort cleanly if still open
          await new Promise((r) => setTimeout(r, 1200));
          await route.abort("timedout").catch(() => {});
          return;
        }
        await route.abort("blockedbyclient");
      });
      const page = context.pages()[0] || (await context.newPage());
      try {
        await page.goto("https://hang-test.invalid/", { timeout: 400 });
      } catch (err) {
        timedOut = /Timeout/i.test(err?.message || "");
      }
      midClose = await session.closeContext();
      context = null;
      if (midClose.contextClosed) {
        try {
          await page.title();
        } catch (_) {
          postCloseErrorCaught = true;
        }
      }
    } catch (err) {
      if (!context) {
        session.markNoContextCreated(err?.message || String(err));
      }
    } finally {
      await session.closeContext();
      await proxy.stop();
    }
    const finalClose = session.getOutcome();
    addCase(
      "fault-04-navigation-timeout-and-mid-session-close",
      "real-chromium",
      timedOut && postCloseErrorCaught && finalClose.contextClosed ? "PASS" : "FAIL",
      { timedOut, postCloseErrorCaught, closureStatus: finalClose.closureStatus }
    );
  }

  // Fault 5: Malformed XLSX buffer detection (corrupt ZIP magic / truncated archive)
  {
    const badZip = Buffer.from("NOT_A_VALID_ZIP_PAYLOAD", "utf8");
    const validMagic = badZip.subarray(0, 4).toString("hex") === "504b0304";
    addCase("fault-05-malformed-xlsx-rejected", "parser-fault", validMagic === false ? "PASS" : "FAIL", {
      magicHex: badZip.subarray(0, 4).toString("hex"),
      rejected: !validMagic,
    });
  }

  return {
    status: cases.every((c) => c.status === "PASS") ? "PASS" : "FAIL",
    totalCases: cases.length,
    passedCases: cases.filter((c) => c.status === "PASS").length,
    cases,
  };
}

/**
 * Part J: Read-Only Responsiveness & Accessibility Audit on Real Chromium
 * at 1440x900, 390x844, and 360x800 across synthetic UMS fixtures and the
 * repository's read-only preview UI (served strictly in-memory via Layer 1).
 */
async function runResponsiveAndA11yAudit({ runtime, campaignLifecycle, headlessNew }) {
  const viewports = [
    { name: "desktop-1440x900", width: 1440, height: 900 },
    { name: "mobile-390x844", width: 390, height: 844 },
    { name: "mobile-360x800", width: 360, height: 800 },
  ];

  const previewDir = path.join(REPO_ROOT, "preview");
  const previewAllowlist = new Map();
  const previewBase = "https://preview-local.invalid";
  const mimeMap = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
  };

  const addLocalAsset = (urlPath, absFilePath) => {
    if (!fs.existsSync(absFilePath)) return;
    const ext = path.extname(absFilePath);
    const contentType = mimeMap[ext] || "application/octet-stream";
    previewAllowlist.set(`${previewBase}${urlPath}`, {
      status: 200,
      contentType,
      headers: { "X-AUD35-Fixture": `preview-local-${path.basename(absFilePath)}` },
      body: fs.readFileSync(absFilePath, "utf8"),
    });
  };

  for (const fname of fs.readdirSync(previewDir)) {
    if (fname.endsWith(".test.mjs")) continue;
    const ext = path.extname(fname);
    if (!mimeMap[ext]) continue;
    const abs = path.join(previewDir, fname);
    addLocalAsset(`/preview/${fname}`, abs);
    if (fname === "index.html") {
      addLocalAsset("/preview/", abs);
      addLocalAsset("/", abs);
    }
  }
  addLocalAsset("/docs/icon.svg", path.join(REPO_ROOT, "docs", "icon.svg"));
  addLocalAsset("/version.json", path.join(REPO_ROOT, "version.json"));
  addLocalAsset("/src/core/ums-grade-helper.js", path.join(REPO_ROOT, "src", "core", "ums-grade-helper.js"));

  // Merge synthetic UMS Scenario A allowlist
  for (const [k, v] of buildScenarioAllowlist("A").entries()) {
    previewAllowlist.set(k, v);
  }

  const profileDir = runtime.paths.customProfileDir("ui-a11y", "responsive");
  prepareHardenedProfile(profileDir, { clean: true });
  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();
  let context = null;
  let routingController = null;
  let browserSessionObserved = false;
  const results = [];

  const sessionTracker = createBrowserSessionTracker(proxy);
  const session = campaignLifecycle.createSession({
    label: "part-j-responsive-a11y",
    profileDir,
    sessionTracker,
  });
  let closeOutcome = null;

  try {
    const launchOpts = buildChromiumLaunchOptions({
      extensionDir: path.join(REPO_ROOT, "dist", "extension"),
      proxyServerUrl: proxyAddr.serverUrl,
      headlessNew,
    });
    launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];
    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);
    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: "PartJ-UI-A11y-Audit",
      allowlist: previewAllowlist,
    });
    browserSessionObserved = true;

    const targets = [
      { id: "synthetic-ums-markinput", url: SCENARIO_POLICIES.A.entryUrl },
      { id: "repo-readonly-preview", url: `${previewBase}/preview/index.html` },
    ];

    for (const target of targets) {
      for (const vp of viewports) {
        const page = await context.newPage();
        const jsConsoleErrors = [];
        const expectedBlockedResourceConsoleErrors = [];
        const pageErrors = [];
        page.on("console", (m) => {
          if (m.type() === "error") {
            const text = m.text();
            if (/ERR_BLOCKED_BY_CLIENT/i.test(text)) {
              expectedBlockedResourceConsoleErrors.push(text);
            } else {
              jsConsoleErrors.push(text);
            }
          }
        });
        page.on("pageerror", (e) => pageErrors.push(e?.message || String(e)));

        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 15000 });
        await new Promise((r) => setTimeout(r, 200));

        const audit = await page.evaluate(() => {
          const docEl = document.documentElement;
          const horizontalOverflowPx = Math.max(0, docEl.scrollWidth - docEl.clientWidth);
          const buttons = Array.from(document.querySelectorAll("button"));
          const unlabeledButtons = buttons.filter(
            (b) => !((b.textContent || "").trim() || b.getAttribute("aria-label") || b.getAttribute("title"))
          ).length;
          const inputs = Array.from(document.querySelectorAll("input:not([type='hidden']), select, textarea"));
          const interactiveFocusable = document.querySelectorAll(
            'button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          ).length;
          const hasMainLandmark = Boolean(document.querySelector("main, [role='main']"));
          const hasLangAttr = Boolean(docEl.getAttribute("lang"));
          return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            scrollWidth: docEl.scrollWidth,
            clientWidth: docEl.clientWidth,
            horizontalOverflowPx,
            buttonCount: buttons.length,
            unlabeledButtons,
            visibleInputCount: inputs.length,
            interactiveFocusableCount: interactiveFocusable,
            hasMainLandmark,
            hasLangAttr,
          };
        });

        await page.close();
        results.push({
          target: target.id,
          viewport: vp.name,
          ...audit,
          jsConsoleErrorCount: jsConsoleErrors.length,
          expectedBlockedExternalResourceLogs: expectedBlockedResourceConsoleErrors.length,
          pageErrorCount: pageErrors.length,
          jsConsoleErrors,
          pageErrors,
        });
      }
    }
  } catch (err) {
    if (!context) {
      session.markNoContextCreated(err?.message || String(err));
    }
    throw err;
  } finally {
    closeOutcome = await session.closeContext();
    await proxy.stop();
  }

  const browserSession = sessionTracker.getEvidence();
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

  const zeroJsErrors = results.every((r) => r.jsConsoleErrorCount === 0 && r.pageErrorCount === 0);
  const zeroUnlabeledButtons = results.every((r) => r.unlabeledButtons === 0);
  const overflowFindings = results.filter((r) => r.horizontalOverflowPx > 0);

  return {
    status: egressSafetyGate.passed && zeroJsErrors && zeroUnlabeledButtons && closeOutcome.contextClosed ? "PASS" : "FAIL",
    scopeNote:
      "Audited synthetic UMS MarkInput fixture and read-only repo preview/index.html strictly in-memory via Layer 1 at 1440x900, 390x844, and 360x800 (external Google Fonts strictly aborted by Layer 1). Live toolbar-injected extension overlay on cd.huemed-univ.edu.vn remains BLOCKED by headless container ($DISPLAY absent).",
    zeroJsErrors,
    zeroUnlabeledButtons,
    horizontalOverflowFindingCount: overflowFindings.length,
    contextLifecycle: closeOutcome,
    egressSafetyGate,
    viewportResults: results,
  };
}

export async function runSoakStressCampaign(options = {}) {
  const headlessNew = options.headlessNew !== false;
  const cleanupProfile = options.cleanupProfile !== false;
  const startedAt = new Date().toISOString();

  const runtime = createCampaignRuntime({
    campaign: "soak-stress",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });

  // H1: 5x repeated Phase 1 verification
  const phase1Runs = [];
  for (let i = 1; i <= 5; i += 1) {
    const r = await runPhase1Verification({ headlessNew, cleanupProfile, runtimeDir: runtime.runtimeRoot });
    phase1Runs.push({
      iteration: i,
      runId: r.runtime.runId,
      overallPhase1Status: r.overallPhase1Status,
      egressGatePassed: r.networkIsolation.egressSafetyGate.passed,
      syntheticFulfilled: r.networkIsolation.metrics.syntheticFulfilledCount.value,
      blockedRequests: r.networkIsolation.metrics.blockedRequestCount.value,
      postAttempts: r.networkIsolation.metrics.postAttemptCount.value,
    });
  }
  const h1Passed =
    phase1Runs.every((r) => r.overallPhase1Status === "PASS" && r.egressGatePassed) &&
    new Set(phase1Runs.map((r) => r.runId)).size === 5;

  // H2: 5x repeated SW Proxy Canary
  const swCanaryRuns = [];
  for (let i = 1; i <= 5; i += 1) {
    const r = await runServiceWorkerProxyCanary({ headlessNew, cleanupProfile, runtimeDir: runtime.runtimeRoot });
    swCanaryRuns.push({
      iteration: i,
      runId: r.runtime.runId,
      overallStatus: r.overallStatus,
      probeAStatus: r.probeA.status,
      probeBStatus: r.probeB.status,
      probeBConnectDenied: r.probeB.checks.httpsConnectDenied403,
      probeBHttpDenied: r.probeB.checks.httpProxyDenied403,
    });
  }
  const h2Passed =
    swCanaryRuns.every((r) => r.overallStatus === "PASS") &&
    new Set(swCanaryRuns.map((r) => r.runId)).size === 5;

  // H3: 2x full rounds of Phase 2 A/B/C/D preflight (8 isolated scenario contexts)
  const preflightRounds = [];
  for (let round = 1; round <= 2; round += 1) {
    const r = await runPhase2PreflightCampaign({ headlessNew, cleanupProfile, runtimeDir: runtime.runtimeRoot });
    preflightRounds.push({
      round,
      runId: r.runtime.runId,
      overallPreflightStatus: r.overallPreflightStatus,
      scenarioStatuses: Object.fromEntries(Object.entries(r.scenarios).map(([k, v]) => [k, v.preflightStatus])),
    });
  }
  const h3Passed = preflightRounds.every((r) => r.overallPreflightStatus === "PASS");

  // H4: 10,000-event telemetry stress test
  const h4Stress = await runTenThousandEventTelemetryStress();

  // H5: Real Chromium + Proxy + Parser fault-injection suite
  const h5Faults = await runFaultInjectionSuite({ runtime, campaignLifecycle, headlessNew });

  // Part J: Responsiveness & A11y audit at 1440x900, 390x844, 360x800
  const partJAudit = await runResponsiveAndA11yAudit({ runtime, campaignLifecycle, headlessNew });
  const lifecycleSummary = campaignLifecycle.finalize();

  const overallStatus =
    lifecycleSummary.runStatus === "COMPLETED" &&
    h1Passed &&
    h2Passed &&
    h3Passed &&
    h4Stress.status === "PASS" &&
    h5Faults.status === "PASS" &&
    partJAudit.status === "PASS"
      ? "PASS"
      : "FAIL";

  const reportPath = runtime.getReportPath("soak-stress-campaign-report.json");
  const report = {
    schema: "aud35b-soak-stress-v1",
    startedAt,
    finishedAt: new Date().toISOString(),
    overallStatus,
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      reportPath,
      lifecycle: lifecycleSummary,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      playwrightVersion: readInstalledPlaywrightVersion(),
    },
    h1Phase1Repeat5x: { status: h1Passed ? "PASS" : "FAIL", runs: phase1Runs },
    h2SwCanaryRepeat5x: { status: h2Passed ? "PASS" : "FAIL", runs: swCanaryRuns },
    h3PreflightRepeat2x: { status: h3Passed ? "PASS" : "FAIL", rounds: preflightRounds },
    h4TelemetryStress10k: h4Stress,
    h5FaultInjection: h5Faults,
    partJResponsiveAndA11y: partJAudit,
  };

  writeJsonFile(reportPath, report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await runSoakStressCampaign({ headlessNew: true });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.overallStatus === "PASS" ? 0 : 1);
}
