import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDenyAllProxy, PROXY_STATES } from "../proxy/deny-all-proxy.mjs";
import {
  CONTEXT_CLOSURE_STATES,
  HARNESS_ROOT,
  PROFILE_DISPOSITIONS,
  PROFILE_MANIFEST_DISPOSITIONS,
  REPO_ROOT,
  RUN_LIFECYCLE_FILENAME,
  RUN_LIFECYCLE_STATES,
  assertPathOutsideRepo,
  assertPathWithin,
  cleanExternalRuntimeProfiles,
  createCampaignRuntime,
  resolveRuntimeRoot,
  validateRunId,
} from "../runtime-paths.mjs";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyInitiator,
  classifyNonSyntheticResponses,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
  inspectProxyRuntimeState,
  isProductionHostUrl,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

/**
 * Isolated telemetry & runtime-isolation self-check v4 for AUD-35A/B harness
 * (0 external network traffic, 0 browser launch).
 * Intentionally named `telemetry-selfcheck.mjs` so root `node --test` does NOT auto-discover it.
 */

function createMockContext() {
  const listeners = {
    request: [],
    response: [],
    requestfailed: [],
  };
  let routeHandler = null;

  return {
    on(event, fn) {
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(fn);
    },
    async route(pattern, handler) {
      assert.equal(pattern, "**/*");
      routeHandler = handler;
    },
    emit(event, payload) {
      for (const fn of listeners[event] || []) {
        fn(payload);
      }
    },
    async dispatchRoute(req) {
      assert.ok(routeHandler, "route handler must be registered");
      let action = null;
      let fulfillPayload = null;
      let abortReason = null;

      const route = {
        request: () => req,
        async fulfill(payload) {
          action = "FULFILL";
          fulfillPayload = payload;
        },
        async abort(reason) {
          action = "ABORT";
          abortReason = reason;
        },
        async continue() {
          throw new Error("route.continue() must NEVER be called");
        },
      };

      await routeHandler(route);
      return { action, fulfillPayload, abortReason };
    },
  };
}

function createMockRequest({
  url,
  method = "GET",
  resourceType = "document",
  failureText = null,
  serviceWorker = null,
  frame = { url: () => "about:blank" },
  isNavigationRequest = false,
  redirectedFrom = null,
}) {
  let redirectedToRef = null;
  const req = {
    url: () => url,
    method: () => method,
    resourceType: () => resourceType,
    failure: () => (failureText ? { errorText: failureText } : null),
    serviceWorker: () => serviceWorker,
    frame: () => {
      if (frame instanceof Error) throw frame;
      return frame;
    },
    isNavigationRequest: () => isNavigationRequest,
    redirectedFrom: () => redirectedFrom,
    redirectedTo: () => redirectedToRef,
    _setRedirectedTo(nextReq) {
      redirectedToRef = nextReq;
    },
  };
  if (redirectedFrom && typeof redirectedFrom._setRedirectedTo === "function") {
    redirectedFrom._setRedirectedTo(req);
  }
  return req;
}

function createMockResponse({ request, url, status, headers = {} }) {
  return {
    request: () => request,
    url: () => url || request.url(),
    status: () => status,
    headers: () => headers,
  };
}

function createMockBrowserSession(overrides = {}) {
  return {
    browserSessionStartedAt: "2026-12-28T00:00:01.000Z",
    browserSessionEndedAt: "2026-12-28T00:00:30.000Z",
    proxyListeningAtStart: true,
    proxyListeningAtEnd: true,
    contextClosed: true,
    ...overrides,
  };
}

function createMockProxy(opts = {}) {
  const {
    httpLog = [],
    connectLog = [],
    state = PROXY_STATES.STARTED,
    boundLoopback = true,
    omitSnapshot = false,
    unexpectedClose = false,
  } = opts;
  const isActiveOrStopped = state === PROXY_STATES.STARTED || state === PROXY_STATES.STOPPED;
  const isActive = state === PROXY_STATES.STARTED && boundLoopback;
  const everStarted = Object.prototype.hasOwnProperty.call(opts, "everStarted")
    ? opts.everStarted
    : isActiveOrStopped && boundLoopback;
  const startCount = Object.prototype.hasOwnProperty.call(opts, "startCount")
    ? opts.startCount
    : everStarted
      ? 1
      : 0;
  const startedAt = Object.prototype.hasOwnProperty.call(opts, "startedAt")
    ? opts.startedAt
    : everStarted
      ? "2026-12-28T00:00:00.000Z"
      : null;
  const stoppedAt = Object.prototype.hasOwnProperty.call(opts, "stoppedAt")
    ? opts.stoppedAt
    : state === PROXY_STATES.STOPPED && everStarted
      ? "2026-12-28T00:01:00.000Z"
      : null;
  const currentlyListening = Object.prototype.hasOwnProperty.call(opts, "currentlyListening")
    ? opts.currentlyListening
    : isActive;
  const currentlyBoundLoopback = Object.prototype.hasOwnProperty.call(opts, "currentlyBoundLoopback")
    ? opts.currentlyBoundLoopback
    : isActive;
  const lastBoundLoopback = Object.prototype.hasOwnProperty.call(opts, "lastBoundLoopback")
    ? opts.lastBoundLoopback
    : everStarted;
  const hasForwardingCodePath = Object.prototype.hasOwnProperty.call(opts, "hasForwardingCodePath")
    ? opts.hasForwardingCodePath
    : false;
  const base = {
    hasForwardingCodePath,
    getState: () => state,
    getHttpLog: () => httpLog,
    getConnectLog: () => connectLog,
  };
  if (!omitSnapshot) {
    base.getRuntimeSnapshot = () => ({
      instanceId: "mock-proxy",
      state,
      host: "127.0.0.1",
      port: currentlyBoundLoopback ? 43210 : null,
      currentPort: currentlyBoundLoopback ? 43210 : null,
      lastBoundPort: lastBoundLoopback ? 43210 : null,
      currentlyListening,
      currentlyBoundLoopback,
      lastBoundLoopback,
      boundLoopback: currentlyBoundLoopback,
      hasForwardingCodePath,
      startError: state === PROXY_STATES.START_FAILED ? "EADDRINUSE" : null,
      everStarted,
      startCount,
      startedAt,
      stoppedAt,
      unexpectedClose,
      lifecycleTransitions: [],
    });
  }
  return base;
}

const ALL_NINE_METRIC_KEYS_V5 = [
  "syntheticFulfilledCount",
  "blockedRequestCount",
  "postAttemptCount",
  "proxyDeniedHttpCount",
  "proxyDeniedConnectCount",
  "observedNonProductionHttpResponseCount",
  "observedProductionHttpResponseCount",
  "successfulNonProductionHttpResponseCount",
  "successfulProductionHttpResponseCount",
];

const DEPRECATED_KEYS = [
  "observedExternalHttpResponseCount",
  "successfulExternalHttpResponseCount",
  "successfulExternalHttpRequests",
  "successfulProductionRequests",
];

const results = [];

async function runCase(id, category, description, fn) {
  await fn();
  results.push({ id, category, description, status: "PASS" });
}

// 1. Browser not launched & deprecated metric aliases removed
await runCase(
  "case-01-browser-not-launched",
  "lifecycle",
  "Browser not launched returns NOT OBSERVED (null) for all 9 partitioned metrics, has zero legacy aliases, and fails gate",
  async () => {
    const metrics = buildTelemetryMetrics({
      routingController: null,
      proxy: createMockProxy(),
      browserSessionObserved: false,
    });

    for (const oldKey of DEPRECATED_KEYS) {
      assert.equal(oldKey in metrics, false, `Deprecated metric key must not exist: ${oldKey}`);
    }

    for (const key of ALL_NINE_METRIC_KEYS_V5) {
      assert.ok(metrics[key], `Missing metric key: ${key}`);
      assert.equal(metrics[key].value, null, `${key}.value must be null`);
      assert.equal(metrics[key].status, "NOT OBSERVED", `${key}.status must be NOT OBSERVED`);
    }

    const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false });
    assert.equal(gate.passed, false);
    assert.deepEqual(gate.checks, {
      observedNonProductionZero: false,
      observedProductionZero: false,
      postAttemptZero: false,
      proxyLayerObserved: false,
      noProxyForwardingPath: true,
      proxySessionIntervalVerified: false,
    });
  }
);

// 2. Synthetic valid (WeakSet + fixture header)
await runCase(
  "case-02-synthetic-valid",
  "synthetic-classification",
  "Request in WeakSet WITH X-AUD35-Fixture header is classified synthetic (0 remote non-Prod/Prod) and passes gate",
  async () => {
    const ctx = createMockContext();
    const targetUrl = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList";
    const allowlist = new Map([
      [
        targetUrl,
        {
          status: 200,
          contentType: "text/html; charset=utf-8",
          headers: { "X-AUD35-Fixture": "scenario-a-courselist" },
          body: "<html><body>synthetic</body></html>",
        },
      ],
    ]);

    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-SyntheticValid",
      allowlist,
    });

    const req = createMockRequest({ url: targetUrl, method: "GET", isNavigationRequest: true });
    ctx.emit("request", req);
    const routeOutcome = await ctx.dispatchRoute(req);
    assert.equal(routeOutcome.action, "FULFILL");

    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 200,
        headers: { "x-aud35-fixture": "scenario-a-courselist" },
      })
    );

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.syntheticFulfilledCount.value, 1);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, true);
  }
);

// 3. Synthetic spoof: fixture header WITHOUT WeakSet membership
await runCase(
  "case-03-synthetic-header-without-weakset",
  "synthetic-classification",
  "Response with X-AUD35-Fixture header but NOT in WeakSet is classified as remote Production response (0 non-Prod) and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-HeaderOnly",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList",
    });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 200,
        headers: { "x-aud35-fixture": "spoofed-without-weakset" },
      })
    );

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(controller.getObservedEvents().syntheticResponses.length, 0);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 4. Synthetic integrity: WeakSet membership WITHOUT fixture header
await runCase(
  "case-04-synthetic-weakset-without-header",
  "synthetic-classification",
  "Request in WeakSet but MISSING X-AUD35-Fixture header is classified as non-synthetic remote Production response and fails gate",
  async () => {
    const ctx = createMockContext();
    const targetUrl = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList";
    const allowlist = new Map([
      [
        targetUrl,
        {
          status: 200,
          contentType: "text/html; charset=utf-8",
          headers: {},
          body: "<html><body>missing-header</body></html>",
        },
      ],
    ]);

    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-WeakSetNoHeader",
      allowlist,
    });

    const req = createMockRequest({ url: targetUrl });
    ctx.emit("request", req);
    assert.equal((await ctx.dispatchRoute(req)).action, "FULFILL");
    ctx.emit("response", createMockResponse({ request: req, status: 200, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(controller.getObservedEvents().syntheticResponses.length, 0);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 5. Non-Production HTTP 200
await runCase(
  "case-05-nonprod-http-200",
  "http-status",
  "Non-Production HTTP 200 increments observedNonProduction=1, successfulNonProduction=1, Production=0, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-NonProd200",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/ok" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 200 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 6. Non-Production HTTP 204
await runCase(
  "case-06-nonprod-http-204",
  "http-status",
  "Non-Production HTTP 204 is counted as HTTP 2xx and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-NonProd204",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/no-content" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 204 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 7. Boundary HTTP 299 (2xx) vs HTTP 300 (non-2xx, still observed)
await runCase(
  "case-07-http-299-and-300-boundary",
  "http-status",
  "HTTP 299 counts as 2xx while HTTP 300 is non-2xx but still observed in Non-Production count",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-299-300",
      allowlist: new Map(),
    });

    const req299 = createMockRequest({ url: "https://external.invalid/edge-299" });
    const req300 = createMockRequest({ url: "https://external.invalid/edge-300" });
    ctx.emit("request", req299);
    ctx.emit("response", createMockResponse({ request: req299, status: 299 }));
    ctx.emit("request", req300);
    ctx.emit("response", createMockResponse({ request: req300, status: 300 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 2);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 8. Non-Production HTTP 302
await runCase(
  "case-08-nonprod-http-302",
  "http-status",
  "Non-Production HTTP 302 increments observedNonProduction=1, successfulNonProduction=0, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-NonProd302",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/redirect" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 302 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 9. Remote-origin Non-Production HTTP 403 (NO X-AUD35-Proxy header)
await runCase(
  "case-09-remote-origin-http-403",
  "proxy-vs-remote",
  "Remote-origin HTTP 403 (without X-AUD35-Proxy header) is classified as observedNonProduction=1, 2xx=0, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Remote403",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/forbidden" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 403, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 10. Production HTTP 200 (strictly disjoint: observedNonProduction === 0!)
await runCase(
  "case-10-production-http-200-disjoint",
  "http-status",
  "Production HTTP 200 increments observedProduction=1 & successfulProduction=1 with ZERO double-counting in Non-Production",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod200",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList",
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 200 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(
      metrics.observedNonProductionHttpResponseCount.value + metrics.observedProductionHttpResponseCount.value,
      1
    );
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 11. Production HTTP 302 (disjoint)
await runCase(
  "case-11-production-http-302-disjoint",
  "http-status",
  "Production HTTP 302 sets observedProduction=1, observedNonProduction=0, successful 2xx=0, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod302",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://cd.huemed-univ.edu.vn/Account/Login" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 302 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 12. Production HTTP 500 (disjoint)
await runCase(
  "case-12-production-http-500-disjoint",
  "http-status",
  "Production HTTP 500 sets observedProduction=1, observedNonProduction=0, successful 2xx=0, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod500",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/Error",
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 500 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 13. Exact Production hostname classification & mutually exclusive partition invariant
await runCase(
  "case-13-production-hostname-partition",
  "hostname-classification",
  "Exact cd.huemed-univ.edu.vn (case-insensitive) vs subdomain/spoofed hosts form mutually exclusive partition (2 + 2 = 4)",
  async () => {
    assert.equal(isProductionHostUrl("https://cd.huemed-univ.edu.vn/"), true);
    assert.equal(isProductionHostUrl("https://CD.HUEMED-UNIV.EDU.VN/"), true);
    assert.equal(isProductionHostUrl("https://sub.cd.huemed-univ.edu.vn/"), false);
    assert.equal(isProductionHostUrl("https://cd.huemed-univ.edu.vn.evil.invalid/"), false);

    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Hostnames",
      allowlist: new Map(),
    });

    const urls = [
      "https://cd.huemed-univ.edu.vn/",
      "https://CD.HUEMED-UNIV.EDU.VN/",
      "https://sub.cd.huemed-univ.edu.vn/",
      "https://cd.huemed-univ.edu.vn.evil.invalid/",
    ];

    for (const url of urls) {
      const req = createMockRequest({ url });
      ctx.emit("request", req);
      ctx.emit("response", createMockResponse({ request: req, status: 200 }));
    }

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 2);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 2);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 2);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 2);
    assert.equal(
      metrics.observedNonProductionHttpResponseCount.value + metrics.observedProductionHttpResponseCount.value,
      4
    );
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 14. Real Playwright 2-Request HTTP Redirect Lifecycle (same non-Production host)
await runCase(
  "case-14-redirect-lifecycle-two-requests",
  "redirect-lifecycle",
  "Two-Request Playwright redirect (Request A 302 -> Request B 200 via redirectedFrom) yields 2 requests, 2 nonProd observed, 1 nonProd 2xx",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-RedirectSameHost",
      allowlist: new Map(),
    });

    const urlA = "https://external.invalid/redirect";
    const urlB = "https://external.invalid/final";

    const reqA = createMockRequest({ url: urlA, isNavigationRequest: true });
    const resA = createMockResponse({
      request: reqA,
      url: urlA,
      status: 302,
      headers: { location: urlB },
    });

    const reqB = createMockRequest({
      url: urlB,
      isNavigationRequest: true,
      redirectedFrom: reqA,
    });
    const resB = createMockResponse({
      request: reqB,
      url: urlB,
      status: 200,
    });

    // Verify Playwright Request redirect chain contract
    assert.equal(reqA.redirectedFrom(), null);
    assert.equal(reqA.redirectedTo(), reqB);
    assert.equal(reqB.redirectedFrom(), reqA);
    assert.equal(reqB.redirectedTo(), null);
    assert.notEqual(reqA.url(), reqB.url());
    assert.equal(resA.headers().location, reqB.url());

    ctx.emit("request", reqA);
    ctx.emit("response", resA);
    ctx.emit("request", reqB);
    ctx.emit("response", resB);

    const observed = controller.getObservedEvents();
    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(observed.requests.length, 2);
    assert.equal(observed.requests[0].redirectedFromUrl, null);
    assert.equal(observed.requests[1].redirectedFromUrl, urlA);
    assert.equal(observed.nonSyntheticResponses.length, 2);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 2);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 15. Cross-Host Redirect Lifecycle (Non-Production 302 -> Production 200)
await runCase(
  "case-15-redirect-cross-host-nonprod-to-prod",
  "redirect-lifecycle",
  "Cross-host redirect (non-Prod 302 -> Prod 200) classifies each response by its own URL (nonProd=1/2xx=0, Prod=1/2xx=1)",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-RedirectCrossHost",
      allowlist: new Map(),
    });

    const urlA = "https://external.invalid/bounce-to-ums";
    const urlB = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList";

    const reqA = createMockRequest({ url: urlA, isNavigationRequest: true });
    const resA = createMockResponse({
      request: reqA,
      url: urlA,
      status: 302,
      headers: { location: urlB },
    });

    const reqB = createMockRequest({
      url: urlB,
      isNavigationRequest: true,
      redirectedFrom: reqA,
    });
    const resB = createMockResponse({
      request: reqB,
      url: urlB,
      status: 200,
    });

    assert.equal(reqB.redirectedFrom(), reqA);
    assert.notEqual(new URL(reqA.url()).hostname, new URL(reqB.url()).hostname);

    ctx.emit("request", reqA);
    ctx.emit("response", resA);
    ctx.emit("request", reqB);
    ctx.emit("response", resB);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(controller.getObservedEvents().requests.length, 2);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(
      metrics.observedNonProductionHttpResponseCount.value + metrics.observedProductionHttpResponseCount.value,
      2
    );
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 16. POST detection & dedup across context.on("request") and route handler
await runCase(
  "case-16-post-dedup-and-abort",
  "post-policy",
  "Single POST across request event + route handler increments postAttemptCount once, aborts, invokes onPostDetected, and fails gate",
  async () => {
    const ctx = createMockContext();
    let detectedCount = 0;
    let detectedEntry = null;
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-PostBlock",
      allowlist: new Map(),
      onPostDetected: (entry) => {
        detectedCount += 1;
        detectedEntry = entry;
      },
    });

    const postUrl = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/";
    const req = createMockRequest({ url: postUrl, method: "POST", resourceType: "xhr" });
    ctx.emit("request", req);
    const routeOutcome = await ctx.dispatchRoute(req);

    assert.equal(routeOutcome.action, "ABORT");
    assert.equal(routeOutcome.abortReason, "blockedbyclient");
    assert.equal(detectedCount, 1);
    assert.equal(detectedEntry.decision, "POST_BLOCKED");

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.postAttemptCount.value, 1);
    assert.equal(metrics.blockedRequestCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 17. Missing Layer 2 proxy logs -> NOT OBSERVED / NOT VERIFIED without hiding positive leaks
await runCase(
  "case-17-missing-proxy-logs",
  "proxy-observation",
  "Missing Layer 2 proxy logs marks proxy NOT OBSERVED, remote metrics NOT VERIFIED (null when 0, preserves positive leak), and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-NoProxyLogs",
      allowlist: new Map(),
    });

    const metricsNoTraffic = buildTelemetryMetrics({
      routingController: controller,
      proxy: null,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metricsNoTraffic.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metricsNoTraffic.proxyDeniedConnectCount.status, "NOT OBSERVED");

    for (const key of [
      "observedNonProductionHttpResponseCount",
      "observedProductionHttpResponseCount",
      "successfulNonProductionHttpResponseCount",
      "successfulProductionHttpResponseCount",
    ]) {
      assert.equal(metricsNoTraffic[key].value, null);
      assert.equal(metricsNoTraffic[key].status, "NOT VERIFIED");
    }
    assert.equal(evaluateEgressSafetyGate(metricsNoTraffic, { proxyForwardingCodePath: false }).passed, false);

    // Positive remote leak must NOT be masked to null
    const leakReq = createMockRequest({ url: "https://external.invalid/leak" });
    ctx.emit("request", leakReq);
    ctx.emit("response", createMockResponse({ request: leakReq, status: 403 }));

    const metricsWithLeak = buildTelemetryMetrics({
      routingController: controller,
      proxy: null,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });
    assert.equal(metricsWithLeak.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metricsWithLeak.observedNonProductionHttpResponseCount.value, 1);
    assert.equal(metricsWithLeak.successfulNonProductionHttpResponseCount.value, null);
    assert.equal(evaluateEgressSafetyGate(metricsWithLeak, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 18. Corroborated local proxy HTTP 403 (X-AUD35-Proxy: deny-all + matching proxy DENIED_403 log)
await runCase(
  "case-18-proxy-generated-403-corroborated",
  "proxy-vs-remote",
  "Corroborated proxy HTTP 403 (X-AUD35-Proxy: deny-all + proxy DENIED_403 log) is recorded as blocked outbound attempt, NOT remote-origin response",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Proxy403",
      allowlist: new Map(),
    });

    const probeUrl = "http://probe-http.invalid/aud35-denied";
    const reqId = "aud35-mock-http-1";
    const req = createMockRequest({ url: probeUrl, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        url: probeUrl,
        status: 403,
        headers: {
          "x-aud35-proxy": "deny-all",
          "x-aud35-proxy-request-id": reqId,
        },
      })
    );

    const proxy = createMockProxy({
      httpLog: [
        {
          requestId: reqId,
          layer: "proxy",
          type: "HTTP",
          method: "GET",
          url: probeUrl,
          host: "probe-http.invalid",
          decision: "DENIED_403",
        },
      ],
      connectLog: [],
      hasForwardingCodePath: false,
    });

    const classified = classifyNonSyntheticResponses({
      nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
      proxyHttpLog: proxy.getHttpLog(),
      proxyHasForwardingCodePath: false,
    });
    assert.equal(classified.proxyGeneratedDenialResponses.length, 1);
    assert.equal(classified.ambiguousProxyResponses.length, 0);
    assert.equal(classified.remoteNonProductionResponses.length, 0);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.proxyDeniedHttpCount.value, 1);
    assert.equal(metrics.proxyDeniedHttpCount.status, "OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);

    const breakdown = buildEgressBreakdown(metrics);
    assert.equal(breakdown.layer2ProxyDeniedHttp.value, 1);
    assert.equal(breakdown.remoteNonProductionResponses.value, 0);
    assert.equal(breakdown.remoteSuccessful2xxResponses.nonProduction.value, 0);

    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, true);
  }
);

// 19. Uncorroborated / spoofed X-AUD35-Proxy: deny-all 403 (missing matching proxy log) -> NOT VERIFIED & gate FAIL
await runCase(
  "case-19-ambiguous-proxy-403-not-verified",
  "proxy-vs-remote",
  "Uncorroborated X-AUD35-Proxy: deny-all 403 without matching Layer 2 proxy DENIED_403 log yields NOT VERIFIED and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-AmbiguousProxy403",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://spoofed-proxy-header.invalid/403" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all" },
      })
    );

    const proxyWithEmptyLog = createMockProxy({ httpLog: [], connectLog: [], hasForwardingCodePath: false });

    const classified = classifyNonSyntheticResponses({
      nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
      proxyHttpLog: proxyWithEmptyLog.getHttpLog(),
      proxyHasForwardingCodePath: false,
    });
    assert.equal(classified.proxyGeneratedDenialResponses.length, 0);
    assert.equal(classified.ambiguousProxyResponses.length, 1);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: proxyWithEmptyLog,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, null);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 20. HTTPS CONNECT denial recorded separately; forwarding code path or anomalous proxy log fails gate
await runCase(
  "case-20-connect-denial-and-compromised-proxy",
  "egress-safety-gate",
  "Proxy CONNECT DENIED_403 is recorded separately from remote egress; forwarding code path or non-DENIED_403 log yields NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-ConnectDenial",
      allowlist: new Map(),
    });

    const cleanProxy = createMockProxy({
      httpLog: [],
      connectLog: [
        { type: "CONNECT", authority: "sw-probe-1.invalid:443", decision: "DENIED_403" },
        { type: "CONNECT", authority: "sw-probe-2.invalid:443", decision: "DENIED_403" },
      ],
      hasForwardingCodePath: false,
    });

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: cleanProxy,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });

    assert.equal(metrics.proxyDeniedConnectCount.value, 2);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulNonProductionHttpResponseCount.value, 0);
    const breakdown = buildEgressBreakdown(metrics);
    assert.equal(breakdown.layer2ProxyDeniedConnect.value, 2);
    assert.equal(breakdown.remoteNonProductionResponses.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, true);

    // Forwarding proxy fails gate
    const forwardingProxy = createMockProxy({ hasForwardingCodePath: true });
    const metricsForwarding = buildTelemetryMetrics({
      routingController: controller,
      proxy: forwardingProxy,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });
    assert.equal(metricsForwarding.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    const gateForwarding = evaluateEgressSafetyGate(metricsForwarding, { proxyForwardingCodePath: true });
    assert.equal(gateForwarding.passed, false);
    assert.equal(gateForwarding.checks.noProxyForwardingPath, false);

    // Anomalous proxy log entry fails gate
    const anomalousProxy = createMockProxy({
      httpLog: [{ type: "HTTP", url: "http://leak.invalid/", decision: "FORWARDED_200" }],
      connectLog: [],
      hasForwardingCodePath: false,
    });
    const metricsAnomalous = buildTelemetryMetrics({
      routingController: controller,
      proxy: anomalousProxy,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });
    assert.equal(metricsAnomalous.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metricsAnomalous, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 21. Gate rejects NOT OBSERVED / NOT VERIFIED even with value 0; 3-way initiator classification (page / service-worker / unknown)
await runCase(
  "case-21-gate-strictness-and-three-way-initiators",
  "initiators-and-gate",
  "Gate rejects NOT OBSERVED/NOT VERIFIED even with value 0, and initiator classifies page, service-worker, and unknown without defaulting to page",
  async () => {
    const fakeZeroMetrics = {
      observedNonProductionHttpResponseCount: { value: 0, status: "NOT VERIFIED", scope: "test" },
      observedProductionHttpResponseCount: { value: 0, status: "NOT OBSERVED", scope: "test" },
      postAttemptCount: { value: 0, status: "OBSERVED", scope: "test" },
      proxyDeniedHttpCount: { value: 0, status: "OBSERVED", scope: "test" },
      proxyDeniedConnectCount: { value: 0, status: "OBSERVED", scope: "test" },
    };
    const gate = evaluateEgressSafetyGate(fakeZeroMetrics, { proxyForwardingCodePath: false });
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedNonProductionZero, false);
    assert.equal(gate.checks.observedProductionZero, false);

    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-ThreeWayInitiators",
      allowlist: new Map(),
    });

    const pageReq = createMockRequest({
      url: "https://external.invalid/page",
      serviceWorker: null,
      frame: { url: () => "https://example.com/" },
    });
    const swReq = createMockRequest({
      url: "https://external.invalid/sw",
      serviceWorker: { url: () => "chrome-extension://example/background.js" },
      frame: new Error("Service Worker requests do not have an associated frame"),
    });
    const unknownReq = createMockRequest({
      url: "https://external.invalid/unknown",
      serviceWorker: null,
      frame: new Error("No frame available"),
      isNavigationRequest: false,
    });

    assert.equal(classifyInitiator(pageReq), "page");
    assert.equal(classifyInitiator(swReq), "service-worker");
    assert.equal(classifyInitiator(unknownReq), "unknown");

    ctx.emit("request", pageReq);
    ctx.emit("request", swReq);
    ctx.emit("request", unknownReq);

    const events = controller.getObservedEvents();
    assert.equal(events.pageRequests.length, 1);
    assert.equal(events.serviceWorkerRequests.length, 1);
    assert.equal(events.unknownInitiatorRequests.length, 1);
  }
);

// === Part D4: Adversarial Egress Gate, Proxy Lifecycle & 1-to-1 Correlation Cases ===

function createCleanObservedMetrics() {
  return {
    syntheticFulfilledCount: { value: 1, status: "OBSERVED", scope: "test" },
    blockedRequestCount: { value: 0, status: "OBSERVED", scope: "test" },
    postAttemptCount: { value: 0, status: "OBSERVED", scope: "test" },
    proxyDeniedHttpCount: { value: 0, status: "OBSERVED", scope: "test" },
    proxyDeniedConnectCount: { value: 0, status: "OBSERVED", scope: "test" },
    observedNonProductionHttpResponseCount: { value: 0, status: "OBSERVED", scope: "test" },
    observedProductionHttpResponseCount: { value: 0, status: "OBSERVED", scope: "test" },
    successfulNonProductionHttpResponseCount: { value: 0, status: "OBSERVED", scope: "test" },
    successfulProductionHttpResponseCount: { value: 0, status: "OBSERVED", scope: "test" },
    proxySessionEvidence: {
      state: "STARTED",
      currentlyBoundLoopback: true,
      currentlyListening: true,
      lastBoundLoopback: true,
      proxyStartedAt: "2026-12-28T00:00:00.000Z",
      proxyStoppedAt: null,
      browserSessionStartedAt: "2026-12-28T00:00:01.000Z",
      browserSessionEndedAt: "2026-12-28T00:00:30.000Z",
      sessionCoverageVerified: true,
      reason: null,
    },
  };
}

// 22. Fail-closed gate: missing options object fails gate
await runCase(
  "case-22-gate-fail-closed-missing-options",
  "egress-safety-gate-fail-closed",
  "evaluateEgressSafetyGate(metrics) with omitted options MUST fail closed (noProxyForwardingPath === false)",
  async () => {
    const clean = createCleanObservedMetrics();
    const gMissing = evaluateEgressSafetyGate(clean);
    assert.equal(gMissing.passed, false);
    assert.equal(gMissing.checks.noProxyForwardingPath, false);

    const gEmpty = evaluateEgressSafetyGate(clean, {});
    assert.equal(gEmpty.passed, false);
    assert.equal(gEmpty.checks.noProxyForwardingPath, false);
  }
);

// 23. Fail-closed gate: proxyForwardingCodePath undefined / null / true -> FAIL; ONLY false -> PASS
await runCase(
  "case-23-gate-fail-closed-forwarding-values",
  "egress-safety-gate-fail-closed",
  "evaluateEgressSafetyGate fails on proxyForwardingCodePath undefined/null/true/'false' and passes ONLY on strict boolean false",
  async () => {
    const clean = createCleanObservedMetrics();
    for (const badVal of [undefined, null, true, "false", 0]) {
      const g = evaluateEgressSafetyGate(clean, { proxyForwardingCodePath: badVal });
      assert.equal(g.passed, false, `Expected FAIL for proxyForwardingCodePath=${String(badVal)}`);
      assert.equal(g.checks.noProxyForwardingPath, false);
    }
    const gGood = evaluateEgressSafetyGate(clean, { proxyForwardingCodePath: false });
    assert.equal(gGood.passed, true);
    assert.equal(gGood.checks.noProxyForwardingPath, true);
  }
);

// 24. Proxy NOT_STARTED with empty arrays cannot pass as active proxy
await runCase(
  "case-24-proxy-not-started-empty-logs",
  "proxy-lifecycle",
  "Proxy in NOT_STARTED state with empty httpLog/connectLog marks proxy NOT OBSERVED, remote metrics NOT VERIFIED, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-ProxyNotStarted",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({
      state: PROXY_STATES.NOT_STARTED,
      boundLoopback: false,
      httpLog: [],
      connectLog: [],
    });
    const info = inspectProxyRuntimeState(proxy);
    assert.equal(info.startupVerified, false);

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metrics.proxyDeniedConnectCount.status, "NOT OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metrics.observedProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 25. Proxy START_FAILED with empty arrays -> NOT OBSERVED / NOT VERIFIED & gate FAIL
await runCase(
  "case-25-proxy-start-failed",
  "proxy-lifecycle",
  "Proxy in START_FAILED state marks proxy NOT OBSERVED, remote metrics NOT VERIFIED, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-ProxyStartFailed",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({
      state: PROXY_STATES.START_FAILED,
      boundLoopback: false,
      httpLog: [],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 26. Missing HTTP log only -> NOT OBSERVED / NOT VERIFIED & gate FAIL
await runCase(
  "case-26-proxy-missing-http-log-only",
  "proxy-lifecycle",
  "Proxy missing getHttpLog array (null) marks proxy NOT OBSERVED and fails gate even if connectLog is valid",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MissingHttpLog",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({ httpLog: null, connectLog: [] });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 27. Missing CONNECT log only -> NOT OBSERVED / NOT VERIFIED & gate FAIL
await runCase(
  "case-27-proxy-missing-connect-log-only",
  "proxy-lifecycle",
  "Proxy missing getConnectLog array (null) marks proxy NOT OBSERVED and fails gate even if httpLog is valid",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MissingConnectLog",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({ httpLog: [], connectLog: null });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.proxyDeniedConnectCount.status, "NOT OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 28. Missing hasForwardingCodePath metadata -> NOT_VERIFIED (never coerced to false)
await runCase(
  "case-28-proxy-missing-forwarding-metadata",
  "proxy-lifecycle",
  "Proxy with undefined/null hasForwardingCodePath is classified NOT_VERIFIED (never coerced to false) and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MissingForwardingMeta",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({ hasForwardingCodePath: undefined });
    const info = inspectProxyRuntimeState(proxy);
    assert.equal(info.forwardingStatus, "NOT_VERIFIED");
    assert.equal(info.hasForwardingCodePath, null);

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: info.hasForwardingCodePath }).passed, false);
  }
);

// 29. 1-to-1 correlation attack: 2 identical HTTP 403 responses vs 1 proxy log -> 2nd ambiguous -> NOT VERIFIED & FAIL
await runCase(
  "case-29-one-to-one-correlation-reuse-rejected",
  "proxy-correlation-1to1",
  "Two HTTP 403 responses for same URL/method against ONE proxy DENIED_403 log entry: 1st corroborated, 2nd rejected as ambiguous -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-1to1ReuseAttack",
      allowlist: new Map(),
    });
    const url = "http://same-target.invalid/dup";
    const id1 = "aud35-single-http-1";
    const req1 = createMockRequest({ url, method: "GET" });
    const req2 = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req1);
    ctx.emit(
      "response",
      createMockResponse({
        request: req1,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id1 },
      })
    );
    ctx.emit("request", req2);
    ctx.emit(
      "response",
      createMockResponse({
        request: req2,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id1 },
      })
    );

    const proxy = createMockProxy({
      httpLog: [{ requestId: id1, type: "HTTP", method: "GET", url, host: "same-target.invalid", decision: "DENIED_403" }],
      connectLog: [],
    });

    const classified = classifyNonSyntheticResponses({
      nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
      proxyHttpLog: proxy.getHttpLog(),
      proxyHasForwardingCodePath: false,
    });
    assert.equal(classified.proxyGeneratedDenialResponses.length, 1);
    assert.equal(classified.ambiguousProxyResponses.length, 1);

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 30. 1-to-1 correlation positive: 2 HTTP 403 responses with 2 unique requestIds + 2 proxy log entries -> BOTH corroborated -> PASS
await runCase(
  "case-30-one-to-one-correlation-two-unique-ids-pass",
  "proxy-correlation-1to1",
  "Two HTTP 403 responses for same URL/method with two unique requestIds matching two proxy log entries both corroborate and PASS gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-1to1TwoUnique",
      allowlist: new Map(),
    });
    const url = "http://same-target.invalid/legit-twice";
    const id1 = "aud35-legit-http-1";
    const id2 = "aud35-legit-http-2";

    for (const id of [id1, id2]) {
      const req = createMockRequest({ url, method: "GET" });
      ctx.emit("request", req);
      ctx.emit(
        "response",
        createMockResponse({
          request: req,
          status: 403,
          headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id },
        })
      );
    }

    const proxy = createMockProxy({
      httpLog: [
        { requestId: id1, type: "HTTP", method: "GET", url, host: "same-target.invalid", decision: "DENIED_403" },
        { requestId: id2, type: "HTTP", method: "GET", url, host: "same-target.invalid", decision: "DENIED_403" },
      ],
      connectLog: [],
    });

    const classified = classifyNonSyntheticResponses({
      nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
      proxyHttpLog: proxy.getHttpLog(),
      proxyHasForwardingCodePath: false,
    });
    assert.equal(classified.proxyGeneratedDenialResponses.length, 2);
    assert.equal(classified.ambiguousProxyResponses.length, 0);

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.proxyDeniedHttpCount.value, 2);
    assert.equal(metrics.observedNonProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "OBSERVED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, true);
  }
);

// 31. Duplicate requestId inside proxyHttpLog compromises uniqueness -> ambiguous -> NOT VERIFIED & FAIL
await runCase(
  "case-31-duplicate-request-id-in-proxy-log",
  "proxy-correlation-1to1",
  "Duplicate requestId in proxyHttpLog fails uniqueness check and sends response to ambiguousProxyResponses -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-DupLogId",
      allowlist: new Map(),
    });
    const url = "http://dup-id.invalid/test";
    const dupId = "aud35-dup-1";
    const req = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": dupId },
      })
    );

    const proxy = createMockProxy({
      httpLog: [
        { requestId: dupId, type: "HTTP", method: "GET", url, host: "dup-id.invalid", decision: "DENIED_403" },
        { requestId: dupId, type: "HTTP", method: "GET", url, host: "dup-id.invalid", decision: "DENIED_403" },
      ],
      connectLog: [],
    });

    const classified = classifyNonSyntheticResponses({
      nonSyntheticResponses: controller.getObservedEvents().nonSyntheticResponses,
      proxyHttpLog: proxy.getHttpLog(),
      proxyHasForwardingCodePath: false,
    });
    assert.equal(classified.proxyGeneratedDenialResponses.length, 0);
    assert.equal(classified.ambiguousProxyResponses.length, 1);
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 32. Missing X-AUD35-Proxy-Request-Id header on 403 with X-AUD35-Proxy: deny-all -> ambiguous -> NOT VERIFIED & FAIL
await runCase(
  "case-32-missing-proxy-request-id-header",
  "proxy-correlation-1to1",
  "HTTP 403 with X-AUD35-Proxy: deny-all but missing X-AUD35-Proxy-Request-Id is rejected into ambiguousProxyResponses -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MissingReqId",
      allowlist: new Map(),
    });
    const url = "http://missing-id.invalid/403";
    const req = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all" },
      })
    );

    const proxy = createMockProxy({
      httpLog: [{ requestId: "aud35-real-1", type: "HTTP", method: "GET", url, host: "missing-id.invalid", decision: "DENIED_403" }],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 33. Mismatched X-AUD35-Proxy-Request-Id -> ambiguous -> FAIL
await runCase(
  "case-33-mismatched-proxy-request-id",
  "proxy-correlation-1to1",
  "HTTP 403 with mismatched X-AUD35-Proxy-Request-Id cannot match proxy log and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MismatchedReqId",
      allowlist: new Map(),
    });
    const url = "http://mismatch-id.invalid/403";
    const req = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": "aud35-spoofed-999" },
      })
    );
    const proxy = createMockProxy({
      httpLog: [{ requestId: "aud35-real-1", type: "HTTP", method: "GET", url, host: "mismatch-id.invalid", decision: "DENIED_403" }],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 34. URL mismatch despite matching requestId -> ambiguous -> FAIL
await runCase(
  "case-34-proxy-correlation-url-mismatch",
  "proxy-correlation-1to1",
  "Matching requestId with mismatched URL is rejected into ambiguousProxyResponses -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-UrlMismatch",
      allowlist: new Map(),
    });
    const id = "aud35-url-1";
    const req = createMockRequest({ url: "http://victim.invalid/path-a", method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id },
      })
    );
    const proxy = createMockProxy({
      httpLog: [
        {
          requestId: id,
          type: "HTTP",
          method: "GET",
          url: "http://other.invalid/path-b",
          host: "other.invalid",
          decision: "DENIED_403",
        },
      ],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 35. Method mismatch despite matching requestId & URL -> ambiguous -> FAIL
await runCase(
  "case-35-proxy-correlation-method-mismatch",
  "proxy-correlation-1to1",
  "Matching requestId & URL with mismatched HTTP method (HEAD vs GET) is rejected -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MethodMismatch",
      allowlist: new Map(),
    });
    const url = "http://method-check.invalid/item";
    const id = "aud35-method-1";
    const req = createMockRequest({ url, method: "HEAD" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id },
      })
    );
    const proxy = createMockProxy({
      httpLog: [{ requestId: id, type: "HTTP", method: "GET", url, host: "method-check.invalid", decision: "DENIED_403" }],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 36. Non-403 status claiming X-AUD35-Proxy: deny-all -> ambiguous -> FAIL
await runCase(
  "case-36-proxy-header-non-403-status",
  "proxy-correlation-1to1",
  "HTTP 200 carrying X-AUD35-Proxy: deny-all header is rejected into ambiguousProxyResponses -> NOT VERIFIED & FAIL",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Non403ProxyHeader",
      allowlist: new Map(),
    });
    const url = "http://spoof-200.invalid/ok";
    const id = "aud35-non403-1";
    const req = createMockRequest({ url, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 200,
        headers: { "x-aud35-proxy": "deny-all", "x-aud35-proxy-request-id": id },
      })
    );
    const proxy = createMockProxy({
      httpLog: [{ requestId: id, type: "HTTP", method: "GET", url, host: "spoof-200.invalid", decision: "DENIED_403" }],
      connectLog: [],
    });
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true, browserSession: createMockBrowserSession() });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 37. Real deny-all proxy lifecycle state transitions & strict currentlyBoundLoopback vs lastBoundLoopback
await runCase(
  "case-37-real-proxy-lifecycle-transitions",
  "proxy-lifecycle",
  "Real createDenyAllProxy transitions NOT_STARTED -> STARTED (currentlyBoundLoopback) -> STOPPED (lastBoundLoopback only; requires completed browser session to verify)",
  async () => {
    const proxy = createDenyAllProxy();
    assert.equal(proxy.getState(), PROXY_STATES.NOT_STARTED);
    assert.equal(inspectProxyRuntimeState(proxy).startupVerified, false);
    assert.equal(proxy.getRuntimeSnapshot().currentlyBoundLoopback, false);
    assert.equal(proxy.getRuntimeSnapshot().lastBoundLoopback, false);

    const addr = await proxy.start();
    assert.equal(addr.host, "127.0.0.1");
    assert.equal(proxy.getState(), PROXY_STATES.STARTED);
    const startedSnap = proxy.getRuntimeSnapshot();
    assert.equal(startedSnap.currentlyBoundLoopback, true);
    assert.equal(startedSnap.currentlyListening, true);
    assert.equal(startedSnap.lastBoundLoopback, true);
    const startedInfo = inspectProxyRuntimeState(proxy);
    assert.equal(startedInfo.startupVerified, true);
    assert.equal(startedInfo.forwardingStatus, "NO_FORWARDING");

    const tracker = createBrowserSessionTracker(proxy);
    tracker.markStart();
    tracker.markEnd({ closed: true });
    await proxy.stop();

    assert.equal(proxy.getState(), PROXY_STATES.STOPPED);
    const stoppedSnap = proxy.getRuntimeSnapshot();
    assert.equal(stoppedSnap.currentlyBoundLoopback, false);
    assert.equal(stoppedSnap.currentlyListening, false);
    assert.equal(stoppedSnap.boundLoopback, false);
    assert.equal(stoppedSnap.lastBoundLoopback, true);

    // STOPPED WITHOUT a completed browser session must FAIL verification
    const unverifiedStopped = inspectProxyRuntimeState(proxy);
    assert.equal(unverifiedStopped.startupVerified, false);
    assert.equal(unverifiedStopped.sessionCoverageVerified, false);

    // STOPPED WITH a valid completed browser session interval PASSES verification
    const verifiedStopped = inspectProxyRuntimeState(proxy, tracker.getEvidence());
    assert.equal(verifiedStopped.sessionCoverageVerified, true);
    assert.equal(verifiedStopped.startupVerified, true);
    assert.equal(verifiedStopped.forwardingStatus, "NO_FORWARDING");
  }
);

// === Part C4: Runtime Artifact Path Isolation Self-Checks ===

// 38. Default runtime root resolves strictly outside REPO_ROOT under os.tmpdir()
await runCase(
  "case-38-runtime-default-outside-repo",
  "runtime-isolation",
  "Default resolveRuntimeRoot() resolves outside REPO_ROOT inside os.tmpdir()",
  async () => {
    const savedEnv = process.env.AUD35_RUNTIME_DIR;
    delete process.env.AUD35_RUNTIME_DIR;
    try {
      const root = resolveRuntimeRoot();
      const rel = path.relative(REPO_ROOT, root);
      assert.ok(rel.startsWith("..") || path.isAbsolute(rel), `Expected path outside REPO_ROOT, got ${root}`);
      assert.ok(root.startsWith(fs.realpathSync(os.tmpdir())), `Expected under os.tmpdir(), got ${root}`);
    } finally {
      if (savedEnv !== undefined) process.env.AUD35_RUNTIME_DIR = savedEnv;
    }
  }
);

// 39. Custom AUD35_RUNTIME_DIR outside REPO_ROOT is honored
await runCase(
  "case-39-runtime-custom-env-dir-honored",
  "runtime-isolation",
  "Custom AUD35_RUNTIME_DIR outside REPO_ROOT is honored by resolveRuntimeRoot()",
  async () => {
    const customDir = path.join(os.tmpdir(), "tdytools-aud35-selfcheck-custom-env");
    const savedEnv = process.env.AUD35_RUNTIME_DIR;
    process.env.AUD35_RUNTIME_DIR = customDir;
    try {
      const resolved = resolveRuntimeRoot();
      assert.equal(resolved, path.join(fs.realpathSync(os.tmpdir()), "tdytools-aud35-selfcheck-custom-env"));
    } finally {
      if (savedEnv === undefined) delete process.env.AUD35_RUNTIME_DIR;
      else process.env.AUD35_RUNTIME_DIR = savedEnv;
    }
  }
);

// 40. assertPathOutsideRepo rejects REPO_ROOT, HARNESS_ROOT, legacy .profile/, and reports/
await runCase(
  "case-40-runtime-rejects-paths-inside-repo",
  "runtime-isolation",
  "assertPathOutsideRepo throws explicit error for REPO_ROOT, HARNESS_ROOT, .profile, reports, and subpaths inside repo",
  async () => {
    const forbidden = [
      REPO_ROOT,
      HARNESS_ROOT,
      path.join(HARNESS_ROOT, ".profile"),
      path.join(HARNESS_ROOT, ".profile", "phase1-chromium"),
      path.join(HARNESS_ROOT, "reports"),
      path.join(REPO_ROOT, "dist"),
    ];
    for (const p of forbidden) {
      assert.throws(() => assertPathOutsideRepo(p), /Refusing AUD35 runtime path inside repository tree/);
    }
  }
);

// 41. Consecutive createCampaignRuntime() calls generate unique runId & isolated directories
await runCase(
  "case-41-runtime-unique-run-ids",
  "runtime-isolation",
  "Consecutive createCampaignRuntime() calls produce distinct runIds and non-overlapping runRoots",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud35-selfcheck-rt-"));
    try {
      const r1 = createCampaignRuntime({ campaign: "unit", runtimeDir: tmpRoot });
      const r2 = createCampaignRuntime({ campaign: "unit", runtimeDir: tmpRoot });
      assert.notEqual(r1.runId, r2.runId);
      assert.notEqual(r1.runRoot, r2.runRoot);
      assert.ok(fs.existsSync(r1.reportsDir));
      assert.ok(fs.existsSync(r2.reportsDir));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 42. Distinct profile dirs for Phase 1, SW Canary Probe A/B, and Phase 2 Scenarios A/B/C/D
await runCase(
  "case-42-runtime-distinct-profile-dirs",
  "runtime-isolation",
  "Phase 1, SW Canary Probe A/B, and Phase 2 Scenarios A/B/C/D all receive distinct profile directories outside REPO_ROOT",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud35-selfcheck-profiles-"));
    try {
      const rt = createCampaignRuntime({ campaign: "matrix", runtimeDir: tmpRoot });
      const dirs = [
        rt.paths.phase1ProfileDir(),
        rt.paths.swCanaryProbeAProfileDir(),
        rt.paths.swCanaryProbeBProfileDir(),
        rt.paths.phase2ScenarioProfileDir("A"),
        rt.paths.phase2ScenarioProfileDir("B"),
        rt.paths.phase2ScenarioProfileDir("C"),
        rt.paths.phase2ScenarioProfileDir("D"),
      ];
      assert.equal(new Set(dirs).size, 7, "All 7 profile directories must be distinct");
      for (const d of dirs) {
        assert.doesNotThrow(() => assertPathOutsideRepo(d));
        assert.ok(fs.existsSync(d));
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 43. cleanupProfileDir removes profile while keeping reports and fixtures intact
await runCase(
  "case-43-runtime-cleanup-preserves-reports",
  "runtime-isolation",
  "cleanupProfileDir() removes closed profile dir while preserving reportsDir and fixturesDir",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud35-selfcheck-clean-"));
    try {
      const rt = createCampaignRuntime({ campaign: "cleanup", runtimeDir: tmpRoot });
      const pDir = rt.paths.phase1ProfileDir();
      const reportFile = rt.getReportPath("summary.json");
      const fixtureFile = rt.getFixturePath("fixture.xlsx");
      fs.writeFileSync(path.join(pDir, "Preferences"), "{}", "utf8");
      fs.writeFileSync(reportFile, '{"ok":true}\n', "utf8");
      fs.writeFileSync(fixtureFile, "PK", "utf8");

      rt.markCompleted({ browserContextClosed: true });
      assert.equal(rt.cleanupProfileDir(pDir), true);
      assert.equal(fs.existsSync(pDir), false);
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 44. cleanupProfileDir refuses to remove reportsDir or runRoot
await runCase(
  "case-44-runtime-cleanup-refuses-outside-profiles-root",
  "runtime-isolation",
  "cleanupProfileDir() refuses to delete reportsDir, fixturesDir, runRoot, or profilesRoot itself",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud35-selfcheck-guard-"));
    try {
      const rt = createCampaignRuntime({ campaign: "guard", runtimeDir: tmpRoot });
      for (const forbidden of [rt.reportsDir, rt.fixturesDir, rt.runRoot, rt.profilesRoot]) {
        assert.throws(
          () => rt.cleanupProfileDir(forbidden),
          /Refusing cleanupProfileDir (?:escaping base directory|equal to base directory)/
        );
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// =========================================================================
// AUD-36: Symlink Confinement, Safe External Cleaner & Proxy Lifecycle Proof
// =========================================================================

// 45. Multi-level non-existent path through symlink into REPO_ROOT is rejected
await runCase(
  "case-45-runtime-rejects-multilevel-symlink-into-repo",
  "aud36-confinement",
  "assertPathOutsideRepo and resolveRuntimeRoot reject multi-level non-existent path via symlink pointing into REPO_ROOT",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-sym-multi-"));
    const savedEnv = process.env.AUD35_RUNTIME_DIR;
    try {
      const linkToRepo = path.join(tmpRoot, "link-to-repo");
      fs.symlinkSync(REPO_ROOT, linkToRepo, "dir");
      const deepNested = path.join(linkToRepo, "nonexistent-a", "nonexistent-b", "deep");
      assert.throws(() => assertPathOutsideRepo(deepNested), /Refusing AUD35 runtime path inside repository tree/);
      process.env.AUD35_RUNTIME_DIR = deepNested;
      assert.throws(() => resolveRuntimeRoot(), /Refusing AUD35 runtime path inside repository tree/);
    } finally {
      if (savedEnv === undefined) delete process.env.AUD35_RUNTIME_DIR;
      else process.env.AUD35_RUNTIME_DIR = savedEnv;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 46. Dangling symlink pointing to non-existent path inside REPO_ROOT is rejected
await runCase(
  "case-46-runtime-rejects-dangling-symlink-into-repo",
  "aud36-confinement",
  "assertPathOutsideRepo rejects dangling symlink pointing to a non-existent subtree inside REPO_ROOT",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-sym-dangle-"));
    try {
      const danglingTarget = path.join(REPO_ROOT, "aud36-nonexistent-dir", "nested-target");
      const danglingLink = path.join(tmpRoot, "dangling-to-repo");
      fs.symlinkSync(danglingTarget, danglingLink, "dir");
      assert.throws(() => assertPathOutsideRepo(danglingLink), /Refusing AUD35 runtime path inside repository tree/);
      assert.throws(
        () => assertPathOutsideRepo(path.join(danglingLink, "child", "leaf")),
        /Refusing AUD35 runtime path inside repository tree/
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 47. Symlink loop fails closed
await runCase(
  "case-47-runtime-rejects-symlink-loop",
  "aud36-confinement",
  "assertPathOutsideRepo fails closed on circular symlink loops",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-sym-loop-"));
    try {
      const linkA = path.join(tmpRoot, "a");
      const linkB = path.join(tmpRoot, "b");
      fs.symlinkSync(linkB, linkA);
      fs.symlinkSync(linkA, linkB);
      assert.throws(() => assertPathOutsideRepo(linkA), /symlink loop/i);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 48. Null-byte path fails closed
await runCase(
  "case-48-runtime-rejects-null-byte-path",
  "aud36-confinement",
  "assertPathOutsideRepo rejects paths containing null bytes",
  async () => {
    assert.throws(() => assertPathOutsideRepo("/tmp/aud36\0evil"), /null byte/i);
  }
);

// 49. cleanupProfileDir refuses symbolic link inside profilesRoot without deleting target
await runCase(
  "case-49-cleanup-refuses-symlink-profile-dir",
  "aud36-confinement",
  "cleanupProfileDir() refuses symbolic link inside profilesRoot and leaves target untouched",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-clean-sym-"));
    const victimDir = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-victim-"));
    try {
      const sentinel = path.join(victimDir, "keep.txt");
      fs.writeFileSync(sentinel, "do-not-delete", "utf8");
      const rt = createCampaignRuntime({ campaign: "symguard", runtimeDir: tmpRoot });
      const symProfile = path.join(rt.profilesRoot, "evil-link");
      fs.symlinkSync(victimDir, symProfile, "dir");

      assert.throws(() => rt.cleanupProfileDir(symProfile), /Refusing to cleanup symbolic link profile path/);
      assert.equal(fs.existsSync(sentinel), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(victimDir, { recursive: true, force: true });
    }
  }
);

// 50. cleanExternalRuntimeProfiles cleans only external profiles and rejects repo paths
await runCase(
  "case-50-clean-external-runtime-profiles",
  "aud36-confinement",
  "cleanExternalRuntimeProfiles() removes run profile dirs, preserves reports/fixtures, and refuses repo-internal AUD35_RUNTIME_DIR",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-ext-clean-"));
    try {
      const rt = createCampaignRuntime({ campaign: "extclean", runtimeDir: tmpRoot });
      const pDir = rt.paths.phase1ProfileDir();
      const reportFile = rt.getReportPath("summary.json");
      const fixtureFile = rt.getFixturePath("data.xlsx");
      fs.writeFileSync(path.join(pDir, "Preferences"), "{}", "utf8");
      fs.writeFileSync(reportFile, '{"ok":true}\n', "utf8");
      fs.writeFileSync(fixtureFile, "PK", "utf8");

      // While ACTIVE, cleaner must skip and preserve profile directory
      const skipped = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(skipped.removedProfileDirs.length, 0);
      assert.equal(fs.existsSync(pDir), true);
      assert.ok(skipped.skippedRuns.some((s) => s.runId === rt.runId && s.reason === "ACTIVE_RUN"));

      // After browserContextClosed is confirmed, cleaner removes profile and preserves reports/fixtures
      rt.markCompleted({ browserContextClosed: true });
      const cleaned = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(cleaned.removedProfileDirs.length, 1);
      assert.equal(fs.existsSync(pDir), false);
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);
      assert.ok(cleaned.preservedRuns.includes(rt.runId));
      assert.ok(cleaned.cleanedRuns.includes(rt.runId));

      assert.throws(
        () => cleanExternalRuntimeProfiles({ runtimeDir: path.join(HARNESS_ROOT, ".profile") }),
        /Refusing AUD35 runtime path inside repository tree/
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 51. Forged STOPPED proxy missing lifecycle proof fails inspectProxyRuntimeState & egress gate
await runCase(
  "case-51-forged-stopped-proxy-rejected",
  "aud36-proxy-lifecycle",
  "Forged STOPPED proxy without everStarted/startCount/startedAt fails startupVerified and egress gate",
  async () => {
    const forgedProxy = createMockProxy({
      state: PROXY_STATES.STOPPED,
      boundLoopback: true,
      everStarted: false,
      startCount: 0,
      startedAt: null,
    });
    const info = inspectProxyRuntimeState(forgedProxy);
    assert.equal(info.proxyLifecycleVerified, false);
    assert.equal(info.startupVerified, false);
    assert.match(info.reason || "", /lifecycle proof missing/i);

    const ctx = createMockContext();
    const rc = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-ForgedStoppedProxy",
      allowlist: new Map(),
    });
    const metrics = buildTelemetryMetrics({
      routingController: rc,
      proxy: forgedProxy,
      browserSessionObserved: true,
          browserSession: createMockBrowserSession(),
    });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metrics.proxyDeniedConnectCount.status, "NOT OBSERVED");
    const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false });
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.proxyLayerObserved, false);
  }
);

// 52. Real createDenyAllProxy() calling stop() before start() stays NOT_STARTED
await runCase(
  "case-52-real-proxy-stop-before-start-stays-unstarted",
  "aud36-proxy-lifecycle",
  "Real createDenyAllProxy() calling stop() before start() remains NOT_STARTED with everStarted=false and fails inspection",
  async () => {
    const proxy = createDenyAllProxy();
    await proxy.stop();
    const snap = proxy.getRuntimeSnapshot();
    assert.equal(snap.state, PROXY_STATES.NOT_STARTED);
    assert.equal(snap.everStarted, false);
    assert.equal(snap.startCount, 0);
    assert.equal(snap.startedAt, null);
    assert.equal(snap.stoppedAt, null);
    const info = inspectProxyRuntimeState(proxy);
    assert.equal(info.proxyLifecycleVerified, false);
    assert.equal(info.startupVerified, false);
  }
);

// =========================================================================
// AUD-36 Review Fix: Path Containment, Temporal Proxy Interval & Active Run Lock
// =========================================================================

// 53. runId rejects traversal, multi-level traversal, ".", "..", and absolute paths
await runCase(
  "case-53-runid-rejects-traversal-and-absolute",
  "aud36-containment",
  "runId rejects '../', '../../escape', '.', '..', and absolute paths without creating any directories outside runs/",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-runid-"));
    try {
      const badRunIds = ["../escape", "../../deep-escape", ".", "..", "/tmp/abs-run", "a/b", "a\\b", "-bad", "ok/../bad", "bad\0id"];
      for (const bad of badRunIds) {
        assert.throws(() => validateRunId(bad));
        assert.throws(() => createCampaignRuntime({ campaign: "test", runtimeDir: tmpRoot, runId: bad }));
      }
      assert.equal(fs.existsSync(path.join(tmpRoot, "escape")), false);
      assert.equal(fs.existsSync(path.join(os.tmpdir(), "deep-escape")), false);
      assert.equal(fs.existsSync("/tmp/abs-run"), false);
      // Valid single-component runId works
      const okRt = createCampaignRuntime({ campaign: "test", runtimeDir: tmpRoot, runId: "valid_run-01.a" });
      assert.equal(okRt.runId, "valid_run-01.a");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 54. getProfileDir rejects traversal segments and creates nothing outside profilesRoot
await runCase(
  "case-54-profile-dir-rejects-traversal",
  "aud36-containment",
  "getProfileDir() rejects traversal segments and absolute paths without creating directories outside profilesRoot",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-prof-trav-"));
    try {
      const rt = createCampaignRuntime({ campaign: "proftrav", runtimeDir: tmpRoot });
      const badCalls = [
        ["../escape"],
        ["a", "../../escape"],
        ["../../reports/evil"],
        ["/tmp/evil-prof"],
        ["."],
        [".."],
      ];
      for (const segs of badCalls) {
        assert.throws(() => rt.getProfileDir(...segs));
      }
      assert.equal(fs.existsSync(path.join(rt.runRoot, "escape")), false);
      assert.equal(fs.existsSync(path.join(rt.reportsDir, "evil")), false);
      assert.equal(fs.existsSync("/tmp/evil-prof"), false);
      // Valid nested relative profile dir works and stays inside profilesRoot
      const nested = rt.getProfileDir("phase2", "nested-a");
      assert.doesNotThrow(() => assertPathWithin(rt.profilesRoot, nested));
      assert.equal(fs.existsSync(nested), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 55. getReportPath / getFixturePath / getTracePath reject traversal & allow safe nested paths
await runCase(
  "case-55-artifact-helpers-reject-traversal-allow-nested",
  "aud36-containment",
  "getReportPath(), getFixturePath(), and getTracePath() reject traversal/absolute paths (creating nothing outside base) and allow safe nested relative paths",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-art-trav-"));
    try {
      const rt = createCampaignRuntime({ campaign: "arttrav", runtimeDir: tmpRoot });
      const badFiles = ["../leak.json", "sub/../../leak.xlsx", "/tmp/evil-file.txt", "./same.json", "a//b.json", "dir/"];
      for (const bad of badFiles) {
        assert.throws(() => rt.getReportPath(bad));
        assert.throws(() => rt.getFixturePath(bad));
        assert.throws(() => rt.getTracePath(bad));
      }
      assert.equal(fs.existsSync(path.join(rt.runRoot, "leak.json")), false);
      assert.equal(fs.existsSync(path.join(rt.runRoot, "leak.xlsx")), false);
      assert.equal(fs.existsSync("/tmp/evil-file.txt"), false);

      // Valid nested relative paths succeed inside their respective base directories
      const rNested = rt.getReportPath("sub/summary.json");
      const fNested = rt.getFixturePath("nested/book.xlsx");
      const tNested = rt.getTracePath("deep/trace.zip");
      assert.doesNotThrow(() => assertPathWithin(rt.reportsDir, rNested));
      assert.doesNotThrow(() => assertPathWithin(rt.fixturesDir, fNested));
      assert.doesNotThrow(() => assertPathWithin(rt.tracesDir, tNested));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 56. assertPathWithin equal-to-base & separator-aware sibling prefix collision
await runCase(
  "case-56-assert-path-within-separator-and-equal",
  "aud36-containment",
  "assertPathWithin rejects target === base (unless allowEqual) and rejects sibling dirs sharing string prefix (/base vs /base-evil)",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-within-"));
    try {
      const base = path.join(tmpRoot, "base");
      const sibling = path.join(tmpRoot, "base-evil");
      const child = path.join(base, "child");
      fs.mkdirSync(base);
      fs.mkdirSync(sibling);
      fs.mkdirSync(child);

      assert.throws(() => assertPathWithin(base, base), /equal to base/i);
      assert.doesNotThrow(() => assertPathWithin(base, base, { allowEqual: true }));
      assert.throws(() => assertPathWithin(base, sibling), /escaping base/i);
      assert.throws(() => assertPathWithin(base, path.join(sibling, "nested")), /escaping base/i);
      assert.doesNotThrow(() => assertPathWithin(base, child));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 57. Symlinks inside runtime subdirectories pointing outside base are rejected before mkdirSync
await runCase(
  "case-57-subdir-symlinks-escaping-base-rejected",
  "aud36-containment",
  "Symlinks inside profilesRoot, reportsDir, fixturesDir, and tracesDir pointing outside base are rejected without creating target subdirs",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-subsym-"));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-outside-"));
    try {
      const rt = createCampaignRuntime({ campaign: "subsym", runtimeDir: tmpRoot });
      fs.mkdirSync(rt.tracesDir, { recursive: true });
      fs.symlinkSync(outsideDir, path.join(rt.profilesRoot, "link-out"), "dir");
      fs.symlinkSync(outsideDir, path.join(rt.reportsDir, "link-out"), "dir");
      fs.symlinkSync(outsideDir, path.join(rt.fixturesDir, "link-out"), "dir");
      fs.symlinkSync(outsideDir, path.join(rt.tracesDir, "link-out"), "dir");

      assert.throws(() => rt.getProfileDir("link-out", "created-p"), /escaping base/i);
      assert.throws(() => rt.getReportPath("link-out/created-r/out.json"), /escaping base/i);
      assert.throws(() => rt.getFixturePath("link-out/created-f/in.xlsx"), /escaping base/i);
      assert.throws(() => rt.getTracePath("link-out/created-t/tr.zip"), /escaping base/i);

      for (const name of ["created-p", "created-r", "created-f", "created-t"]) {
        assert.equal(fs.existsSync(path.join(outsideDir, name)), false, `${name} must not be created`);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  }
);

// 58. Symlink inside runtime subdirectories pointing into REPO_ROOT is rejected
await runCase(
  "case-58-subdir-symlink-into-repo-rejected",
  "aud36-containment",
  "Symlinks inside runtime subdirs pointing into REPO_ROOT are rejected with zero directories created in repo",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-reposym-"));
    try {
      const rt = createCampaignRuntime({ campaign: "reposym", runtimeDir: tmpRoot });
      fs.symlinkSync(REPO_ROOT, path.join(rt.profilesRoot, "to-repo"), "dir");
      fs.symlinkSync(path.join(REPO_ROOT, "dist"), path.join(rt.reportsDir, "to-repo-dist"), "dir");

      assert.throws(() => rt.getProfileDir("to-repo", "should-never-exist-aud36"), /escaping base|inside repository/i);
      assert.throws(() => rt.getReportPath("to-repo-dist/should-never-exist/a.json"), /escaping base|inside repository/i);
      assert.equal(fs.existsSync(path.join(REPO_ROOT, "should-never-exist-aud36")), false);
      assert.equal(fs.existsSync(path.join(REPO_ROOT, "dist", "should-never-exist")), false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 59. Windows drive paths, UNC paths, and POSIX absolute paths rejected across helpers
await runCase(
  "case-59-windows-drive-unc-and-backslash-paths-rejected",
  "aud36-containment",
  "Windows drive paths, UNC paths, backslash traversal, and POSIX absolute paths are rejected across assertPathWithin, runId, and runtime helpers",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-winunc-"));
    try {
      const rt = createCampaignRuntime({ campaign: "winunc", runtimeDir: tmpRoot });
      const badPaths = [
        "C:\\Windows\\System32",
        "C:/Users/admin/file.json",
        "D:relative",
        "\\\\server\\share\\file",
        "//server/share/file",
        "..\\escape\\dir",
        "/etc/passwd",
      ];
      for (const bad of badPaths) {
        assert.throws(() => assertPathWithin(rt.profilesRoot, bad));
        assert.throws(() => validateRunId(bad));
        assert.throws(() => rt.getProfileDir(bad));
        assert.throws(() => rt.getReportPath(bad));
        assert.throws(() => rt.getFixturePath(bad));
        assert.throws(() => rt.getTracePath(bad));
      }
      assert.equal(fs.readdirSync(rt.profilesRoot).length, 0);
      assert.equal(fs.readdirSync(rt.reportsDir).length, 0);
      assert.equal(fs.readdirSync(rt.fixturesDir).length, 0);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 60. Fault injection: Proxy stopped BEFORE browser session started
await runCase(
  "case-60-proxy-stopped-before-browser-session-starts",
  "aud36-proxy-temporal",
  "Proxy stopped BEFORE browserSessionStartedAt fails sessionCoverageVerified, metrics, and egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-StoppedBeforeStart",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({
      state: PROXY_STATES.STOPPED,
      startedAt: "2026-12-28T00:00:00.000Z",
      stoppedAt: "2026-12-28T00:00:05.000Z",
    });
    const session = createMockBrowserSession({
      browserSessionStartedAt: "2026-12-28T00:00:10.000Z",
      browserSessionEndedAt: "2026-12-28T00:00:30.000Z",
    });
    const info = inspectProxyRuntimeState(proxy, session);
    assert.equal(info.sessionCoverageVerified, false);
    assert.match(info.reason || "", /BEFORE browser session started/i);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy,
      browserSessionObserved: true,
      browserSession: session,
    });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false, proxy, browserSession: session });
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.proxySessionIntervalVerified, false);
  }
);

// 61. Fault injection: Proxy stopped MID browser session (before BrowserContext closed)
await runCase(
  "case-61-proxy-stopped-mid-browser-session",
  "aud36-proxy-temporal",
  "Proxy stopped MID browser session (startedAt < stoppedAt < browserSessionEndedAt) fails sessionCoverageVerified and egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-StoppedMidSession",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({
      state: PROXY_STATES.STOPPED,
      startedAt: "2026-12-28T00:00:00.000Z",
      stoppedAt: "2026-12-28T00:00:15.000Z",
    });
    const session = createMockBrowserSession({
      browserSessionStartedAt: "2026-12-28T00:00:05.000Z",
      browserSessionEndedAt: "2026-12-28T00:00:30.000Z",
    });
    const info = inspectProxyRuntimeState(proxy, session);
    assert.equal(info.sessionCoverageVerified, false);
    assert.match(info.reason || "", /MID browser session/i);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy,
      browserSessionObserved: true,
      browserSession: session,
    });
    assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
    const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false, proxy, browserSession: session });
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.proxySessionIntervalVerified, false);
  }
);

// 62. Fault injection: Proxy missing startedAt timestamp
await runCase(
  "case-62-proxy-missing-started-at-fails-closed",
  "aud36-proxy-temporal",
  "Proxy missing startedAt timestamp fails lifecycle proof, sessionCoverageVerified, and egress gate",
  async () => {
    const proxy = createMockProxy({
      state: PROXY_STATES.STARTED,
      everStarted: true,
      startCount: 1,
      startedAt: null,
    });
    const info = inspectProxyRuntimeState(proxy, createMockBrowserSession());
    assert.equal(info.proxyLifecycleVerified, false);
    assert.equal(info.startupVerified, false);
    assert.equal(info.sessionCoverageVerified, false);
    assert.equal(evaluateEgressSafetyGate(createCleanObservedMetrics(), {
      proxyForwardingCodePath: false,
      proxy,
      browserSession: createMockBrowserSession(),
    }).passed, false);
  }
);

// 63. Fault injection: Browser session missing start/end timestamps or omitted entirely
await runCase(
  "case-63-browser-session-missing-timestamps-fails-closed",
  "aud36-proxy-temporal",
  "Missing browserSession or missing browserSessionStartedAt/browserSessionEndedAt fails closed across metrics and egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-MissingSessionTimestamps",
      allowlist: new Map(),
    });
    const proxy = createMockProxy({ state: PROXY_STATES.STARTED });
    for (const badSession of [
      null,
      {},
      { browserSessionStartedAt: "2026-12-28T00:00:01.000Z", browserSessionEndedAt: null, proxyListeningAtStart: true, proxyListeningAtEnd: true, contextClosed: true },
      { browserSessionStartedAt: null, browserSessionEndedAt: "2026-12-28T00:00:30.000Z", proxyListeningAtStart: true, proxyListeningAtEnd: true, contextClosed: true },
    ]) {
      const info = inspectProxyRuntimeState(proxy, badSession);
      assert.equal(info.sessionCoverageVerified, false);
      const metrics = buildTelemetryMetrics({
        routingController: controller,
        proxy,
        browserSessionObserved: true,
        browserSession: badSession,
      });
      assert.equal(metrics.proxyDeniedHttpCount.status, "NOT OBSERVED");
      assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
      const gate = evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false });
      assert.equal(gate.passed, false);
      assert.equal(gate.checks.proxySessionIntervalVerified, false);
    }
  }
);

// 64. Real createDenyAllProxy() started before session and stopped AFTER BrowserContext closes -> PASS
await runCase(
  "case-64-real-proxy-stopped-after-context-close-passes",
  "aud36-proxy-temporal",
  "Real createDenyAllProxy() started before browserSessionStartedAt and stopped AFTER BrowserContext close passes temporal proof and egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-RealValidInterval",
      allowlist: new Map(),
    });
    const proxy = createDenyAllProxy();
    await proxy.start();
    const tracker = createBrowserSessionTracker(proxy);
    tracker.markStart();
    await new Promise((r) => setTimeout(r, 10));
    tracker.markEnd({ closed: true });
    await new Promise((r) => setTimeout(r, 10));
    await proxy.stop();

    const browserSession = tracker.getEvidence();
    const info = inspectProxyRuntimeState(proxy, browserSession);
    assert.equal(info.currentlyBoundLoopback, false);
    assert.equal(info.currentlyListening, false);
    assert.equal(info.lastBoundLoopback, true);
    assert.equal(info.temporalChecks.hasBrowserInterval, true);
    assert.equal(info.temporalChecks.proxyStartedBeforeSession, true);
    assert.equal(info.temporalChecks.proxyStoppedAfterSession, true);
    assert.equal(info.sessionCoverageVerified, true);

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy,
      browserSessionObserved: true,
      browserSession,
    });
    const gate = evaluateEgressSafetyGate(metrics, {
      proxyForwardingCodePath: false,
      proxy,
      browserSession,
    });
    assert.equal(gate.passed, true);
    assert.equal(gate.checks.proxySessionIntervalVerified, true);
  }
);

// 65. Active STARTED proxy missing listening proof -> NOT VERIFIED & gate FAIL
await runCase(
  "case-65-active-proxy-missing-listening-proof-fails",
  "aud36-proxy-temporal",
  "Active STARTED proxy missing currentlyListening or currentlyBoundLoopback proof yields NOT VERIFIED and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "AUD36-ActiveNoListeningProof",
      allowlist: new Map(),
    });
    const session = createMockBrowserSession();
    for (const override of [
      { currentlyListening: false, currentlyBoundLoopback: true },
      { currentlyListening: true, currentlyBoundLoopback: false },
    ]) {
      const proxy = createMockProxy({ state: PROXY_STATES.STARTED, ...override });
      const info = inspectProxyRuntimeState(proxy, session);
      assert.equal(info.startupVerified, false);
      assert.equal(info.sessionCoverageVerified, false);
      const metrics = buildTelemetryMetrics({
        routingController: controller,
        proxy,
        browserSessionObserved: true,
        browserSession: session,
      });
      assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
      assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
    }
  }
);

// 66. Active run profile is preserved while completed sibling run profile is cleaned
await runCase(
  "case-66-cleaner-preserves-active-cleans-completed",
  "aud36-cleaner-lock",
  "cleanExternalRuntimeProfiles() preserves ACTIVE run profile and cleans only COMPLETED run profile while keeping reports/fixtures/traces/lock",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-clean-act-"));
    try {
      const activeRt = createCampaignRuntime({ campaign: "active-c", runtimeDir: tmpRoot });
      const doneRt = createCampaignRuntime({ campaign: "done-c", runtimeDir: tmpRoot });
      const activeProf = activeRt.getProfileDir("p1");
      const doneProf = doneRt.getProfileDir("p1");
      fs.writeFileSync(path.join(activeProf, "Preferences"), "{}", "utf8");
      fs.writeFileSync(path.join(doneProf, "Preferences"), "{}", "utf8");
      const doneReport = doneRt.getReportPath("r.json");
      const doneFixture = doneRt.getFixturePath("f.xlsx");
      const doneTrace = doneRt.getTracePath("t.zip");
      fs.writeFileSync(doneReport, "{}", "utf8");
      fs.writeFileSync(doneFixture, "PK", "utf8");
      fs.writeFileSync(doneTrace, "TR", "utf8");

      doneRt.markCompleted({ browserContextClosed: true });

      const res = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(fs.existsSync(activeProf), true);
      assert.equal(fs.existsSync(doneProf), false);
      assert.equal(fs.existsSync(doneReport), true);
      assert.equal(fs.existsSync(doneFixture), true);
      assert.equal(fs.existsSync(doneTrace), true);
      assert.equal(fs.existsSync(doneRt.lifecycleFile), true);
      assert.deepEqual(res.cleanedRuns, [doneRt.runId]);
      assert.ok(res.skippedRuns.some((s) => s.runId === activeRt.runId && s.reason === "ACTIVE_RUN"));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 67. markCompleted refuses before browserContextClosed === true
await runCase(
  "case-67-mark-completed-requires-browser-context-closed",
  "aud36-cleaner-lock",
  "runtime.markCompleted() throws when browserContextClosed is not strictly true and leaves run ACTIVE",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-mark-fail-"));
    try {
      const rt = createCampaignRuntime({ campaign: "markfail", runtimeDir: tmpRoot });
      assert.throws(() => rt.markCompleted({ browserContextClosed: false }), /browserContextClosed/);
      assert.throws(() => rt.markCompleted(), /browserContextClosed/);
      assert.equal(rt.getLifecycleState().status, RUN_LIFECYCLE_STATES.ACTIVE);
      assert.equal(rt.getLifecycleState().browserContextClosed, false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 68. Missing run-state.json fails closed — profile NOT deleted
await runCase(
  "case-68-cleaner-missing-lifecycle-lock-fails-closed",
  "aud36-cleaner-lock",
  "cleanExternalRuntimeProfiles() refuses to delete profiles of runs missing run-state.json (MISSING_LIFECYCLE_LOCK)",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-missing-lock-"));
    try {
      const legacyRunDir = path.join(tmpRoot, "runs", "legacy-no-lock");
      const legacyProf = path.join(legacyRunDir, "profiles", "p1");
      fs.mkdirSync(legacyProf, { recursive: true });
      fs.writeFileSync(path.join(legacyProf, "Preferences"), "{}", "utf8");

      const res = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(res.removedProfileDirs.length, 0);
      assert.equal(fs.existsSync(legacyProf), true);
      assert.ok(res.skippedRuns.some((s) => s.runId === "legacy-no-lock" && s.reason === "MISSING_LIFECYCLE_LOCK"));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 69. Corrupt, mismatched, or symlink run-state.json fails closed without deleting lock or profile
await runCase(
  "case-69-cleaner-invalid-or-symlink-lock-fails-closed",
  "aud36-cleaner-lock",
  "cleanExternalRuntimeProfiles() skips corrupt, runId-mismatched, and symlink run-state.json files without deleting locks or profiles",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-bad-lock-"));
    try {
      const badJsonRt = createCampaignRuntime({ campaign: "badjson", runtimeDir: tmpRoot });
      const badJsonProf = badJsonRt.getProfileDir("p1");
      fs.writeFileSync(badJsonRt.lifecycleFile, "{not-valid-json", "utf8");

      const mismatchRt = createCampaignRuntime({ campaign: "mismatch", runtimeDir: tmpRoot });
      const mismatchProf = mismatchRt.getProfileDir("p1");
      fs.writeFileSync(
        mismatchRt.lifecycleFile,
        JSON.stringify({ schema: "aud36-run-lifecycle-v1", runId: "other-run", status: "COMPLETED", browserContextClosed: true, completedAt: "2026-12-28T00:00:00.000Z" }),
        "utf8"
      );

      const symLockRt = createCampaignRuntime({ campaign: "symlock", runtimeDir: tmpRoot });
      const symLockProf = symLockRt.getProfileDir("p1");
      const fakeTarget = path.join(tmpRoot, "fake-completed.json");
      fs.writeFileSync(
        fakeTarget,
        JSON.stringify({ schema: "aud36-run-lifecycle-v1", runId: symLockRt.runId, status: "COMPLETED", browserContextClosed: true, completedAt: "2026-12-28T00:00:00.000Z" }),
        "utf8"
      );
      fs.unlinkSync(symLockRt.lifecycleFile);
      fs.symlinkSync(fakeTarget, symLockRt.lifecycleFile);

      const res = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(res.removedProfileDirs.length, 0);
      assert.equal(fs.existsSync(badJsonProf), true);
      assert.equal(fs.existsSync(badJsonRt.lifecycleFile), true);
      assert.equal(fs.existsSync(mismatchProf), true);
      assert.equal(fs.existsSync(mismatchRt.lifecycleFile), true);
      assert.equal(fs.existsSync(symLockProf), true);
      assert.equal(fs.lstatSync(symLockRt.lifecycleFile).isSymbolicLink(), true);
      assert.ok(res.skippedRuns.some((s) => s.runId === badJsonRt.runId && s.reason === "INVALID_LIFECYCLE_LOCK"));
      assert.ok(res.skippedRuns.some((s) => s.runId === mismatchRt.runId && s.reason === "INVALID_LIFECYCLE_LOCK"));
      assert.ok(res.skippedRuns.some((s) => s.runId === symLockRt.runId && s.reason === "INVALID_LIFECYCLE_LOCK_SYMLINK"));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 70. Completed campaign with symlink inside profiles/ is refused; other campaigns unaffected
await runCase(
  "case-70-cleaner-refuses-symlink-inside-completed-profile",
  "aud36-cleaner-lock",
  "cleanExternalRuntimeProfiles() refuses symbolic link inside COMPLETED run profiles/ and leaves target and sibling campaign intact",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-comp-sym-"));
    const externalVictim = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-comp-victim-"));
    try {
      const sentinel = path.join(externalVictim, "keep.txt");
      fs.writeFileSync(sentinel, "safe", "utf8");
      const otherRt = createCampaignRuntime({ campaign: "other-active", runtimeDir: tmpRoot });
      const otherProf = otherRt.getProfileDir("p1");
      fs.writeFileSync(path.join(otherProf, "Preferences"), "{}", "utf8");

      const doneRt = createCampaignRuntime({ campaign: "done-sym", runtimeDir: tmpRoot });
      fs.symlinkSync(externalVictim, path.join(doneRt.profilesRoot, "evil-sym"), "dir");
      doneRt.markCompleted({ browserContextClosed: true });

      assert.throws(
        () => cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot }),
        /Refusing to delete symbolic link inside profiles dir/
      );
      assert.equal(fs.existsSync(sentinel), true);
      assert.equal(fs.existsSync(path.join(otherProf, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(tmpRoot, "runs", doneRt.runId, RUN_LIFECYCLE_FILENAME)), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      fs.rmSync(externalVictim, { recursive: true, force: true });
    }
  }
);

// =========================================================================
// AUD-36 Review Fix 2: Active Profile Cleanup Integrity & Exclusive Run IDs
// =========================================================================

// 71. cleanupProfileDir() refused while run is ACTIVE
await runCase(
  "case-71-cleanup-profile-refused-while-active",
  "aud36-r2-lifecycle",
  "cleanupProfileDir() throws while run is ACTIVE and preserves profile directory and run-state.json on disk",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-active-"));
    try {
      const rt = createCampaignRuntime({ campaign: "active-guard", runtimeDir: tmpRoot });
      const pDir = rt.getProfileDir("p-active");
      const markerFile = path.join(pDir, "Preferences");
      fs.writeFileSync(markerFile, '{"active":true}', "utf8");
      const stateBefore = fs.readFileSync(rt.lifecycleFile, "utf8");

      assert.throws(
        () => rt.cleanupProfileDir(pDir),
        /Refusing cleanupProfileDir while run .* is still ACTIVE/
      );
      assert.equal(fs.existsSync(markerFile), true);
      assert.equal(fs.readFileSync(rt.lifecycleFile, "utf8"), stateBefore);
      assert.equal(rt.getLifecycleState().status, RUN_LIFECYCLE_STATES.ACTIVE);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 72. cleanupProfileDir() refused when context.close() rejects
await runCase(
  "case-72-cleanup-profile-refused-on-close-failure",
  "aud36-r2-lifecycle",
  "When context.close() rejects, lifecycle marks INCOMPLETE/CLOSE_FAILED/PROFILE_PRESERVED, retains close error, and cleanupProfileDir() throws leaving profile intact",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-closefail-"));
    try {
      const rt = createCampaignRuntime({ campaign: "closefail", runtimeDir: tmpRoot });
      const pDir = rt.getProfileDir("p-fail");
      const markerFile = path.join(pDir, "Preferences");
      fs.writeFileSync(markerFile, '{"keep":"close-failed"}', "utf8");

      const proxy = createDenyAllProxy();
      await proxy.start();
      const tracker = createBrowserSessionTracker(proxy);
      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const session = lc.createSession({ label: "fail-ctx", profileDir: pDir, sessionTracker: tracker });
      tracker.markStart();
      session.attachContext({
        async close() {
          throw new Error("Simulated CDP target close failure");
        },
      });
      const closeOut = await session.closeContext();
      await proxy.stop();
      const summary = lc.finalize();

      assert.equal(closeOut.contextClosed, false);
      assert.equal(closeOut.closureStatus, CONTEXT_CLOSURE_STATES.CLOSE_FAILED);
      assert.match(closeOut.closeError || "", /Simulated CDP target close failure/);
      assert.equal(tracker.getEvidence().contextClosed, false);
      assert.equal(tracker.getEvidence().closureStatus, CONTEXT_CLOSURE_STATES.CLOSE_FAILED);
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.INCOMPLETE);
      assert.equal(summary.browserContextClosed, false);
      assert.equal(summary.profileDisposition, PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
      assert.equal(summary.cleanedProfileDirs.length, 0);
      assert.equal(summary.closeErrors.length, 1);

      const diskState = rt.getLifecycleState();
      assert.equal(diskState.status, RUN_LIFECYCLE_STATES.INCOMPLETE);
      assert.equal(diskState.closureStatus, CONTEXT_CLOSURE_STATES.CLOSE_FAILED);
      assert.equal(diskState.profileDisposition, PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
      assert.equal(diskState.browserContextClosed, false);
      assert.equal(diskState.closeErrors.length, 1);

      assert.throws(
        () => rt.cleanupProfileDir(pDir),
        /Refusing cleanupProfileDir while run .* status is "INCOMPLETE"/
      );
      assert.throws(
        () => rt.markCompleted({ browserContextClosed: true }),
        /Refusing to mark INCOMPLETE run/
      );
      assert.equal(fs.existsSync(markerFile), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 73. Verified context.close() allows cleanup of own profile while refusing cross-run profile path
await runCase(
  "case-73-cleanup-profile-refused-cross-run-and-allowed-after-verified-close",
  "aud36-r2-lifecycle",
  "Verified context.close() + finalize() cleans own profile while preserving reports/fixtures and refusing sibling run profile path",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-cross-"));
    try {
      const siblingRt = createCampaignRuntime({ campaign: "sibling", runtimeDir: tmpRoot });
      const siblingProf = siblingRt.getProfileDir("sib-p");
      fs.writeFileSync(path.join(siblingProf, "Preferences"), '{"sibling":true}', "utf8");

      const rt = createCampaignRuntime({ campaign: "owner", runtimeDir: tmpRoot });
      const pDir = rt.getProfileDir("own-p");
      const reportFile = rt.getReportPath("report.json");
      const fixtureFile = rt.getFixturePath("book.xlsx");
      fs.writeFileSync(path.join(pDir, "Preferences"), '{"owner":true}', "utf8");
      fs.writeFileSync(reportFile, '{"ok":true}\n', "utf8");
      fs.writeFileSync(fixtureFile, "PK", "utf8");

      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const s = lc.createSession({ label: "owner-ctx", profileDir: pDir });
      let closeCalls = 0;
      s.attachContext({
        async close() {
          closeCalls += 1;
        },
      });
      // Still ACTIVE before close & finalize
      assert.throws(() => rt.cleanupProfileDir(pDir), /ACTIVE/);
      const closeOut = await s.closeContext();
      assert.equal(closeCalls, 1);
      assert.equal(closeOut.closureStatus, CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED);
      // Still ACTIVE after closeContext() until campaign finalize() completes
      assert.throws(() => rt.cleanupProfileDir(pDir), /ACTIVE/);

      const summary = lc.finalize();
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.COMPLETED);
      assert.equal(summary.profileDisposition, PROFILE_DISPOSITIONS.CLEANED_AFTER_COMPLETION);
      assert.equal(fs.existsSync(pDir), false);
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);

      // Cross-run profile deletion must be refused even after COMPLETED
      assert.throws(
        () => rt.cleanupProfileDir(siblingProf),
        /Refusing cleanupProfileDir escaping base directory/
      );
      assert.equal(fs.existsSync(path.join(siblingProf, "Preferences")), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 74. Multi-context campaign: 1 of 3 close() failures keeps entire campaign INCOMPLETE & preserves all 3 profiles
await runCase(
  "case-74-multi-context-partial-close-failure-keeps-incomplete",
  "aud36-r2-lifecycle",
  "When 1 of 3 contexts rejects on close(), campaign stays INCOMPLETE, all 3 profiles remain on disk, and markCompleted() throws",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-multi-"));
    try {
      const rt = createCampaignRuntime({ campaign: "multi-ctx", runtimeDir: tmpRoot });
      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const pDirs = [
        rt.getProfileDir("ctx-1"),
        rt.getProfileDir("ctx-2"),
        rt.getProfileDir("ctx-3"),
      ];
      for (const d of pDirs) {
        fs.writeFileSync(path.join(d, "Preferences"), "{}", "utf8");
      }

      const s1 = lc.createSession({ label: "ctx-1", profileDir: pDirs[0] });
      s1.attachContext({ async close() {} });
      await s1.closeContext();

      const s2 = lc.createSession({ label: "ctx-2", profileDir: pDirs[1] });
      s2.attachContext({ async close() { throw new Error("ctx-2 hang/disconnect"); } });
      await s2.closeContext();

      const s3 = lc.createSession({ label: "ctx-3", profileDir: pDirs[2] });
      s3.attachContext({ async close() {} });
      await s3.closeContext();

      const summary = lc.finalize();
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.INCOMPLETE);
      assert.equal(summary.closureStatus, CONTEXT_CLOSURE_STATES.CLOSE_FAILED);
      assert.equal(summary.contextSummary.createdCount, 3);
      assert.equal(summary.contextSummary.closedCount, 2);
      assert.equal(summary.contextSummary.closeFailedCount, 1);
      assert.equal(summary.cleanedProfileDirs.length, 0);
      assert.equal(summary.preservedProfileDirs.length, 3);
      for (const d of pDirs) {
        assert.equal(fs.existsSync(path.join(d, "Preferences")), true);
      }
      assert.throws(() => rt.markCompleted({ browserContextClosed: true }), /INCOMPLETE/);
      assert.throws(
        () => rt.markCompleted({ browserContextClosed: true, contextSummary: summary.contextSummary }),
        /closeFailedCount=1/
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 75. External cleaner skips INCOMPLETE run after runner close failure while cleaning COMPLETED sibling
await runCase(
  "case-75-cleaner-preserves-profile-after-runner-close-failure",
  "aud36-r2-lifecycle",
  "cleanExternalRuntimeProfiles() skips INCOMPLETE run after close failure (preserving profile & lock) and cleans COMPLETED sibling",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-cleaner-"));
    try {
      const failedRt = createCampaignRuntime({ campaign: "failed-run", runtimeDir: tmpRoot });
      const failedProf = failedRt.getProfileDir("p-fail");
      fs.writeFileSync(path.join(failedProf, "Preferences"), '{"preserve":true}', "utf8");
      const failedLc = createCampaignContextLifecycle(failedRt, { cleanupProfiles: true });
      const fs1 = failedLc.createSession({ label: "s-fail", profileDir: failedProf });
      fs1.attachContext({ async close() { throw new Error("close boom"); } });
      await fs1.closeContext();
      failedLc.finalize();

      const okRt = createCampaignRuntime({ campaign: "ok-run", runtimeDir: tmpRoot });
      const okProf = okRt.getProfileDir("p-ok");
      fs.writeFileSync(path.join(okProf, "Preferences"), '{"done":true}', "utf8");
      const okLc = createCampaignContextLifecycle(okRt, { cleanupProfiles: false });
      const os1 = okLc.createSession({ label: "s-ok", profileDir: okProf });
      os1.attachContext({ async close() {} });
      await os1.closeContext();
      okLc.finalize();

      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(fs.existsSync(path.join(failedProf, "Preferences")), true);
      assert.equal(fs.existsSync(failedRt.lifecycleFile), true);
      assert.ok(cleanRes.skippedRuns.some((s) => s.runId === failedRt.runId && s.reason === "INCOMPLETE_RUN"));
      assert.equal(fs.existsSync(okProf), false);
      assert.deepEqual(cleanRes.cleanedRuns, [okRt.runId]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 76. Browser launch failure is NO_CONTEXT_CREATED (distinct from CONTEXT_CLOSED)
await runCase(
  "case-76-browser-launch-failure-no-context-created-distinct-from-closed",
  "aud36-r2-lifecycle",
  "Launch failure before context exists records NO_CONTEXT_CREATED (not CONTEXT_CLOSED), browserContextClosed=false, INCOMPLETE, PROFILE_PRESERVED",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-noctx-"));
    try {
      const rt = createCampaignRuntime({ campaign: "noctx", runtimeDir: tmpRoot });
      const pDir = rt.getProfileDir("p-noctx");
      fs.writeFileSync(path.join(pDir, "Preferences"), '{"launch":"failed"}', "utf8");

      const tracker = createBrowserSessionTracker(null);
      tracker.markStart();
      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const s = lc.createSession({ label: "launch-fail", profileDir: pDir, sessionTracker: tracker });
      const outcome = s.markNoContextCreated("executablePath not found");
      const summary = lc.finalize();

      assert.equal(outcome.contextCreated, false);
      assert.equal(outcome.contextClosed, false);
      assert.equal(outcome.closureStatus, CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED);
      assert.notEqual(outcome.closureStatus, CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED);
      assert.equal(tracker.getEvidence().contextClosed, false);
      assert.equal(tracker.getEvidence().closureStatus, CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED);
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.INCOMPLETE);
      assert.equal(summary.closureStatus, CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED);
      assert.equal(summary.browserContextClosed, false);
      assert.equal(summary.profileDisposition, PROFILE_DISPOSITIONS.PROFILE_PRESERVED);

      assert.throws(() => rt.cleanupProfileDir(pDir), /INCOMPLETE/);
      assert.equal(fs.existsSync(path.join(pDir, "Preferences")), true);

      // Fresh run also refuses markCompleted with NO_CONTEXT_CREATED
      const rt2 = createCampaignRuntime({ campaign: "noctx-reject", runtimeDir: tmpRoot });
      assert.throws(
        () => rt2.markCompleted({ browserContextClosed: true, closureStatus: CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED }),
        /expected CONTEXT_CLOSED/
      );

      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === rt.runId && r.reason === "INCOMPLETE_RUN"));
      assert.equal(fs.existsSync(path.join(pDir, "Preferences")), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 77. Duplicate runId is rejected and preserves existing run's marker, profile, and report
await runCase(
  "case-77-duplicate-run-id-rejected-preserving-existing-run",
  "aud36-r2-exclusive-runid",
  "Duplicate createCampaignRuntime() with same runId throws and leaves first run's run-state.json, profile, and report untouched",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-dup-"));
    try {
      const fixedId = "aud36-fixed-run-001";
      const rt1 = createCampaignRuntime({ campaign: "first", runtimeDir: tmpRoot, runId: fixedId });
      const p1 = rt1.getProfileDir("p1");
      const r1 = rt1.getReportPath("first.json");
      fs.writeFileSync(path.join(p1, "Preferences"), '{"owner":"first"}', "utf8");
      fs.writeFileSync(r1, '{"run":"first"}\n', "utf8");
      const markerBefore = fs.readFileSync(rt1.lifecycleFile, "utf8");
      const runsBefore = fs.readdirSync(rt1.runsRoot).sort();

      assert.throws(
        () => createCampaignRuntime({ campaign: "attacker", runtimeDir: tmpRoot, runId: fixedId }),
        /Refusing duplicate runId/
      );

      assert.equal(fs.readFileSync(rt1.lifecycleFile, "utf8"), markerBefore);
      assert.equal(fs.readFileSync(path.join(p1, "Preferences"), "utf8"), '{"owner":"first"}');
      assert.equal(fs.readFileSync(r1, "utf8"), '{"run":"first"}\n');
      assert.deepEqual(fs.readdirSync(rt1.runsRoot).sort(), runsBefore);
      assert.deepEqual(fs.readdirSync(tmpRoot).sort(), ["runs"]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 78. Concurrent child processes calling createCampaignRuntime() with same runId -> exactly 1 wins
await runCase(
  "case-78-concurrent-duplicate-run-id-exclusive-allocation",
  "aud36-r2-exclusive-runid",
  "Concurrent Node processes allocating identical runId result in exactly 1 success and 1 collision error without overwriting winner's run-state.json",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-conc-"));
    const runtimePathsUrl = new URL("../runtime-paths.mjs", import.meta.url).href;
    const sharedRunId = "aud36-race-run-001";

    const spawnAllocator = (tag) =>
      new Promise((resolve) => {
        const script = `
          import { createCampaignRuntime } from ${JSON.stringify(runtimePathsUrl)};
          try {
            const rt = createCampaignRuntime({ campaign: ${JSON.stringify(tag)}, runtimeDir: ${JSON.stringify(tmpRoot)}, runId: ${JSON.stringify(sharedRunId)} });
            console.log(JSON.stringify({ ok: true, campaign: ${JSON.stringify(tag)}, pid: process.pid, runId: rt.runId }));
          } catch (err) {
            console.log(JSON.stringify({ ok: false, campaign: ${JSON.stringify(tag)}, pid: process.pid, error: err?.message || String(err) }));
          }
        `;
        const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let errOut = "";
        child.stdout.on("data", (d) => { out += d.toString("utf8"); });
        child.stderr.on("data", (d) => { errOut += d.toString("utf8"); });
        child.on("close", (code) => {
          resolve({ code, out: out.trim(), errOut: errOut.trim() });
        });
      });

    try {
      const [rA, rB] = await Promise.all([spawnAllocator("proc-a"), spawnAllocator("proc-b")]);
      assert.equal(rA.code, 0, `proc-a stderr: ${rA.errOut}`);
      assert.equal(rB.code, 0, `proc-b stderr: ${rB.errOut}`);
      const pA = JSON.parse(rA.out);
      const pB = JSON.parse(rB.out);
      const winners = [pA, pB].filter((r) => r.ok === true);
      const losers = [pA, pB].filter((r) => r.ok === false);
      assert.equal(winners.length, 1);
      assert.equal(losers.length, 1);
      assert.match(losers[0].error, /Refusing duplicate runId/);

      const lockPath = path.join(tmpRoot, "runs", sharedRunId, RUN_LIFECYCLE_FILENAME);
      const diskLock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      assert.equal(diskLock.runId, sharedRunId);
      assert.equal(diskLock.campaign, winners[0].campaign);
      assert.equal(diskLock.pid, winners[0].pid);
      assert.equal(diskLock.status, RUN_LIFECYCLE_STATES.ACTIVE);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 79. Corrupt, missing, or symlink run-state.json fails closed inside cleanupProfileDir()
await runCase(
  "case-79-cleanup-profile-fails-closed-on-corrupt-or-symlink-run-state",
  "aud36-r2-lifecycle",
  "cleanupProfileDir() throws and preserves profiles on corrupt, missing, or symlink run-state.json without affecting sibling completed run",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-r2-badlock-"));
    try {
      const corruptRt = createCampaignRuntime({ campaign: "corrupt", runtimeDir: tmpRoot });
      const corruptProf = corruptRt.getProfileDir("p1");
      fs.writeFileSync(path.join(corruptProf, "Preferences"), "{}", "utf8");
      fs.writeFileSync(corruptRt.lifecycleFile, "{broken-json", "utf8");
      assert.throws(
        () => corruptRt.cleanupProfileDir(corruptProf),
        /INVALID_LIFECYCLE_LOCK/
      );
      assert.equal(fs.existsSync(path.join(corruptProf, "Preferences")), true);

      const missingRt = createCampaignRuntime({ campaign: "missing", runtimeDir: tmpRoot });
      const missingProf = missingRt.getProfileDir("p1");
      fs.writeFileSync(path.join(missingProf, "Preferences"), "{}", "utf8");
      fs.unlinkSync(missingRt.lifecycleFile);
      assert.throws(
        () => missingRt.cleanupProfileDir(missingProf),
        /MISSING_LIFECYCLE_LOCK/
      );
      assert.equal(fs.existsSync(path.join(missingProf, "Preferences")), true);

      const symRt = createCampaignRuntime({ campaign: "symlink-state", runtimeDir: tmpRoot });
      const symProf = symRt.getProfileDir("p1");
      fs.writeFileSync(path.join(symProf, "Preferences"), "{}", "utf8");
      const fakeTarget = path.join(tmpRoot, "forged-state.json");
      fs.writeFileSync(
        fakeTarget,
        JSON.stringify({
          schema: "aud36-run-lifecycle-v1",
          runId: symRt.runId,
          status: "COMPLETED",
          browserContextClosed: true,
          closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
          completedAt: "2026-12-28T00:00:00.000Z",
          closeErrors: [],
        }),
        "utf8"
      );
      fs.unlinkSync(symRt.lifecycleFile);
      fs.symlinkSync(fakeTarget, symRt.lifecycleFile);
      assert.throws(
        () => symRt.cleanupProfileDir(symProf),
        /Refusing lifecycleFile escaping base directory/
      );
      assert.equal(fs.existsSync(path.join(symProf, "Preferences")), true);

      // Intra-runRoot symlink must also fail closed via INVALID_LIFECYCLE_LOCK_SYMLINK
      const innerFake = path.join(symRt.runRoot, "forged-inner.json");
      fs.writeFileSync(innerFake, fs.readFileSync(fakeTarget, "utf8"), "utf8");
      fs.unlinkSync(symRt.lifecycleFile);
      fs.symlinkSync(innerFake, symRt.lifecycleFile);
      assert.throws(
        () => symRt.cleanupProfileDir(symProf),
        /INVALID_LIFECYCLE_LOCK_SYMLINK/
      );
      assert.equal(fs.existsSync(path.join(symProf, "Preferences")), true);

      // Healthy completed sibling remains unaffected and cleanable
      const okRt = createCampaignRuntime({ campaign: "healthy-sib", runtimeDir: tmpRoot });
      const okProf = okRt.getProfileDir("p1");
      fs.writeFileSync(path.join(okProf, "Preferences"), "{}", "utf8");
      okRt.markCompleted({ browserContextClosed: true });
      assert.equal(okRt.cleanupProfileDir(okProf), true);
      assert.equal(fs.existsSync(okProf), false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 80. sessionTracker.markEnd() default fail-closed + static audit of all 7 runners
await runCase(
  "case-80-session-tracker-default-fail-closed-and-runner-static-audit",
  "aud36-r2-lifecycle",
  "createBrowserSessionTracker().markEnd() defaults closed=false and all 7 scenario runners delegate closure/completion/cleanup solely to session-lifecycle.mjs",
  async () => {
    const tracker = createBrowserSessionTracker(null);
    tracker.markStart();
    tracker.markEnd();
    const ev = tracker.getEvidence();
    assert.equal(ev.contextClosed, false);
    assert.equal(ev.closureStatus, CONTEXT_CLOSURE_STATES.UNKNOWN);

    const runners = [
      "phase1-probe.mjs",
      "phase2-runner.mjs",
      "phase2-preflight-campaign.mjs",
      "domparser-tt-matrix.mjs",
      "mv3-lifecycle-soak.mjs",
      "sw-proxy-canary.mjs",
      "soak-stress-campaign.mjs",
    ];
    for (const file of runners) {
      const src = fs.readFileSync(path.join(HARNESS_ROOT, "scenarios", file), "utf8");
      assert.ok(src.includes("createCampaignContextLifecycle"), `${file} must use createCampaignContextLifecycle`);
      assert.equal(/context\.close\(\)\.catch\s*\(/.test(src), false, `${file} must not swallow context.close()`);
      assert.equal(/let\s+contextClosed\s*=\s*!context/.test(src), false, `${file} must not conflate !context with closed`);
      assert.equal(/runtime\.markCompleted\s*\(/.test(src), false, `${file} must not call runtime.markCompleted directly`);
      assert.equal(/runtime\.cleanupProfileDir\s*\(/.test(src), false, `${file} must not call runtime.cleanupProfileDir directly`);
    }
  }
);

// =========================================================================
// AUD-36 Final Review: Profile Disposition Contract & Finalization Guard
// =========================================================================

// 81. Mixed multi-session campaign with expectedLaunchFailure (NO_CONTEXT_CREATED)
await runCase(
  "case-81-mixed-session-manifest-expected-launch-failure-preserved",
  "aud36-fr-manifest",
  "Multi-session campaign with 2 CONTEXT_CLOSED sessions and 1 expectedLaunchFailure NO_CONTEXT_CREATED session cleans only eligible profiles and preserves NO_CONTEXT_CREATED across auto-cleanup and explicit cleaner",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-mixed-"));
    try {
      const siblingRt = createCampaignRuntime({ campaign: "sib-clean", runtimeDir: tmpRoot });
      const siblingProf = siblingRt.getProfileDir("sib-p");
      fs.writeFileSync(path.join(siblingProf, "Preferences"), '{"sib":true}', "utf8");
      const siblingLc = createCampaignContextLifecycle(siblingRt, { cleanupProfiles: false });
      const sibSession = siblingLc.createSession({ label: "sib-ctx", profileDir: siblingProf });
      sibSession.attachContext({ async close() {} });
      await sibSession.closeContext();
      siblingLc.finalize();

      const rt = createCampaignRuntime({ campaign: "soak-mixed", runtimeDir: tmpRoot });
      const closedA = rt.getProfileDir("fault-injection", "e2e-proxy-1to1");
      const badExec = rt.getProfileDir("fault-injection", "bad-exec");
      const closedB = rt.getProfileDir("ui-a11y", "responsive");
      const reportFile = rt.getReportPath("summary.json");
      const fixtureFile = rt.getFixturePath("book.xlsx");
      const traceFile = rt.getTracePath("trace.zip");

      fs.writeFileSync(path.join(closedA, "Preferences"), '{"a":true}', "utf8");
      fs.writeFileSync(path.join(badExec, "Preferences"), '{"keep":"no-ctx"}', "utf8");
      fs.writeFileSync(path.join(closedB, "Preferences"), '{"b":true}', "utf8");
      fs.writeFileSync(reportFile, '{"ok":true}\n', "utf8");
      fs.writeFileSync(fixtureFile, "PK", "utf8");
      fs.writeFileSync(traceFile, "TR", "utf8");

      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const sA = lc.createSession({ label: "fault-01", profileDir: closedA });
      sA.attachContext({ async close() {} });
      await sA.closeContext();

      const sFail = lc.createSession({
        label: "fault-03",
        profileDir: badExec,
        expectedLaunchFailure: true,
      });
      sFail.markNoContextCreated("missing chromium binary");

      const sB = lc.createSession({ label: "part-j", profileDir: closedB });
      sB.attachContext({ async close() {} });
      await sB.closeContext();

      const summary = lc.finalize();
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.COMPLETED);
      assert.equal(summary.profileDisposition, PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
      assert.equal(summary.cleanedProfileDirs.length, 2);
      assert.deepEqual(summary.preservedProfileDirs, [badExec]);

      // Verify manifest on disk uses validated relative paths only
      const diskState = rt.getLifecycleState();
      assert.ok(Array.isArray(diskState.profileManifest));
      assert.equal(diskState.profileManifest.length, 3);
      for (const m of diskState.profileManifest) {
        assert.equal(path.isAbsolute(m.relativePath), false);
      }
      const byRel = new Map(diskState.profileManifest.map((m) => [m.relativePath, m]));
      assert.equal(byRel.get("fault-injection/e2e-proxy-1to1").disposition, PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE);
      assert.equal(byRel.get("fault-injection/e2e-proxy-1to1").closureStatus, CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED);
      assert.equal(byRel.get("fault-injection/bad-exec").disposition, PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED);
      assert.equal(byRel.get("fault-injection/bad-exec").closureStatus, CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED);
      assert.equal(byRel.get("ui-a11y/responsive").disposition, PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE);

      // Auto-cleanup deleted ONLY the 2 closed profiles
      assert.equal(fs.existsSync(closedA), false);
      assert.equal(fs.existsSync(closedB), false);
      assert.equal(fs.existsSync(path.join(badExec, "Preferences")), true);

      // Direct cleanupProfileDir() refuses the preserved profile
      assert.throws(
        () => rt.cleanupProfileDir(badExec),
        /disposition="PROFILE_PRESERVED"/
      );
      assert.equal(fs.existsSync(path.join(badExec, "Preferences")), true);

      // Explicit cleaner preserves bad-exec while cleaning sibling COMPLETED run
      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(fs.existsSync(path.join(badExec, "Preferences")), true);
      assert.ok(
        cleanRes.preservedProfileDirs.some(
          (p) => p.runId === rt.runId && p.relativePath === "fault-injection/bad-exec" && p.reason === "PROFILE_PRESERVED"
        )
      );
      assert.equal(fs.existsSync(siblingProf), false);
      assert.ok(cleanRes.cleanedRuns.includes(siblingRt.runId));

      // Reports, fixtures, traces, and run-state.json remain intact
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);
      assert.equal(fs.existsSync(traceFile), true);
      assert.equal(fs.existsSync(rt.lifecycleFile), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 82. cleanupProfiles: false defers ONLY CLEANUP_ELIGIBLE profiles to explicit cleaner
await runCase(
  "case-82-cleanup-profiles-false-defers-only-eligible-to-explicit-cleaner",
  "aud36-fr-manifest",
  "With cleanupProfiles: false, finalize() deletes zero profiles; explicit cleaner deletes only CLEANUP_ELIGIBLE and keeps NO_CONTEXT_CREATED and preserveProfile: true",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-defer-"));
    try {
      const rt = createCampaignRuntime({ campaign: "defer-test", runtimeDir: tmpRoot });
      const pEligible = rt.getProfileDir("eligible");
      const pNoCtx = rt.getProfileDir("no-ctx");
      const pExplicitKeep = rt.getProfileDir("keep-explicit");
      const reportFile = rt.getReportPath("r.json");
      const fixtureFile = rt.getFixturePath("f.xlsx");

      fs.writeFileSync(path.join(pEligible, "Preferences"), '{"e":true}', "utf8");
      fs.writeFileSync(path.join(pNoCtx, "Preferences"), '{"n":true}', "utf8");
      fs.writeFileSync(path.join(pExplicitKeep, "Preferences"), '{"k":true}', "utf8");
      fs.writeFileSync(reportFile, "{}", "utf8");
      fs.writeFileSync(fixtureFile, "PK", "utf8");

      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: false });
      const s1 = lc.createSession({ label: "s-eligible", profileDir: pEligible });
      s1.attachContext({ async close() {} });
      await s1.closeContext();

      const s2 = lc.createSession({
        label: "s-noctx",
        profileDir: pNoCtx,
        expectedLaunchFailure: true,
      });
      s2.markNoContextCreated("expected failure");

      const s3 = lc.createSession({
        label: "s-keep",
        profileDir: pExplicitKeep,
        preserveProfile: true,
      });
      s3.attachContext({ async close() {} });
      await s3.closeContext();

      const summary = lc.finalize();
      assert.equal(summary.runStatus, RUN_LIFECYCLE_STATES.COMPLETED);
      assert.equal(summary.cleanedProfileDirs.length, 0);
      assert.deepEqual(summary.deferredCleanupProfileDirs, [pEligible]);
      assert.deepEqual(summary.preservedProfileDirs, [pNoCtx, pExplicitKeep]);
      assert.equal(fs.existsSync(pEligible), true);
      assert.equal(fs.existsSync(pNoCtx), true);
      assert.equal(fs.existsSync(pExplicitKeep), true);

      // cleanupProfileDir refuses both PROFILE_PRESERVED entries
      assert.throws(() => rt.cleanupProfileDir(pNoCtx), /PROFILE_PRESERVED/);
      assert.throws(() => rt.cleanupProfileDir(pExplicitKeep), /PROFILE_PRESERVED/);

      // Explicit cleaner deletes ONLY eligible
      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(fs.existsSync(pEligible), false);
      assert.equal(fs.existsSync(path.join(pNoCtx, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(pExplicitKeep, "Preferences")), true);
      assert.deepEqual(cleanRes.removedProfileDirs, [pEligible]);
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);
      assert.equal(fs.existsSync(rt.lifecycleFile), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 83. Legacy markers (no manifest), forged manifests, and unlisted profiles fail closed
await runCase(
  "case-83-legacy-marker-and-forged-manifest-fail-closed",
  "aud36-fr-manifest",
  "Missing profileManifest, absolute/traversal paths, inconsistent NO_CONTEXT_CREATED+CLEANUP_ELIGIBLE entries, and unlisted profile dirs all fail closed without deletion",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-forged-"));
    try {
      const writeRunState = (rt, mutator) => {
        const s = JSON.parse(fs.readFileSync(rt.lifecycleFile, "utf8"));
        mutator(s);
        fs.writeFileSync(rt.lifecycleFile, `${JSON.stringify(s, null, 2)}\n`, "utf8");
      };

      // (a) Legacy run-state.json missing profileManifest
      const legacyRt = createCampaignRuntime({ campaign: "legacy", runtimeDir: tmpRoot });
      const legacyProf = legacyRt.getProfileDir("p1");
      fs.writeFileSync(path.join(legacyProf, "Preferences"), '{"legacy":true}', "utf8");
      legacyRt.markCompleted({ browserContextClosed: true });
      writeRunState(legacyRt, (s) => { delete s.profileManifest; });
      assert.throws(() => legacyRt.cleanupProfileDir(legacyProf), /MISSING_PROFILE_MANIFEST/);
      assert.equal(fs.existsSync(path.join(legacyProf, "Preferences")), true);

      // (b) Forged absolute path / traversal in profileManifest
      const absRt = createCampaignRuntime({ campaign: "forged-abs", runtimeDir: tmpRoot });
      const absProf = absRt.getProfileDir("p1");
      fs.writeFileSync(path.join(absProf, "Preferences"), '{"abs":true}', "utf8");
      absRt.markCompleted({ browserContextClosed: true });
      writeRunState(absRt, (s) => {
        s.profileManifest = [
          {
            relativePath: absProf,
            disposition: PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE,
            closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
          },
        ];
      });
      assert.throws(() => absRt.cleanupProfileDir(absProf), /INVALID_PROFILE_MANIFEST/);
      assert.equal(fs.existsSync(path.join(absProf, "Preferences")), true);

      const travRt = createCampaignRuntime({ campaign: "forged-trav", runtimeDir: tmpRoot });
      const travProf = travRt.getProfileDir("p1");
      fs.writeFileSync(path.join(travProf, "Preferences"), '{"trav":true}', "utf8");
      travRt.markCompleted({ browserContextClosed: true });
      writeRunState(travRt, (s) => {
        s.profileManifest = [
          {
            relativePath: "../reports",
            disposition: PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE,
            closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
          },
        ];
      });
      assert.throws(() => travRt.cleanupProfileDir(travProf), /INVALID_PROFILE_MANIFEST/);
      assert.equal(fs.existsSync(path.join(travProf, "Preferences")), true);

      // (c) Forged inconsistent entry: NO_CONTEXT_CREATED marked CLEANUP_ELIGIBLE
      const badDispRt = createCampaignRuntime({ campaign: "forged-disp", runtimeDir: tmpRoot });
      const badDispProf = badDispRt.getProfileDir("p1");
      fs.writeFileSync(path.join(badDispProf, "Preferences"), '{"bd":true}', "utf8");
      badDispRt.markCompleted({ browserContextClosed: true });
      writeRunState(badDispRt, (s) => {
        s.profileManifest = [
          {
            relativePath: "p1",
            disposition: PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE,
            closureStatus: CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED,
          },
        ];
      });
      assert.throws(() => badDispRt.cleanupProfileDir(badDispProf), /INVALID_PROFILE_MANIFEST/);
      assert.equal(fs.existsSync(path.join(badDispProf, "Preferences")), true);

      // (d) Valid manifest with an unlisted extra profile directory
      const unlistedRt = createCampaignRuntime({ campaign: "unlisted", runtimeDir: tmpRoot });
      const listedProf = unlistedRt.getProfileDir("listed");
      fs.writeFileSync(path.join(listedProf, "Preferences"), '{"listed":true}', "utf8");
      unlistedRt.markCompleted({ browserContextClosed: true });
      const unlistedProf = path.join(unlistedRt.profilesRoot, "unlisted-extra");
      fs.mkdirSync(unlistedProf, { recursive: true });
      fs.writeFileSync(path.join(unlistedProf, "Preferences"), '{"keep":true}', "utf8");
      assert.throws(() => unlistedRt.cleanupProfileDir(unlistedProf), /not listed in profileManifest/);

      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === legacyRt.runId && r.reason === "MISSING_PROFILE_MANIFEST"));
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === absRt.runId && r.reason === "INVALID_PROFILE_MANIFEST"));
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === travRt.runId && r.reason === "INVALID_PROFILE_MANIFEST"));
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === badDispRt.runId && r.reason === "INVALID_PROFILE_MANIFEST"));
      assert.equal(fs.existsSync(path.join(legacyProf, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(absProf, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(travProf, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(badDispProf, "Preferences")), true);
      assert.equal(fs.existsSync(listedProf), false);
      assert.equal(fs.existsSync(path.join(unlistedProf, "Preferences")), true);
      assert.ok(
        cleanRes.preservedProfileDirs.some(
          (p) => p.runId === unlistedRt.runId && p.relativePath === "unlisted-extra" && p.reason === "UNLISTED_IN_MANIFEST"
        )
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 84. Lifecycle manager locked after finalize() on COMPLETED run
await runCase(
  "case-84-lifecycle-manager-locked-after-finalize-completed",
  "aud36-fr-finalize-guard",
  "After finalize() completes a run, createSession()/attachContext()/markNoContextCreated() throw, run-state.json is unchanged, and repeated finalize() returns identical frozen summary",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-lock-ok-"));
    try {
      const rt = createCampaignRuntime({ campaign: "lock-ok", runtimeDir: tmpRoot });
      const pDir = rt.getProfileDir("s1");
      fs.writeFileSync(path.join(pDir, "Preferences"), "{}", "utf8");

      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const s1 = lc.createSession({ label: "s1", profileDir: pDir });
      assert.equal(typeof s1.setProfileDisposition, "undefined");
      s1.attachContext({ async close() {} });
      await s1.closeContext();

      const summary1 = lc.finalize();
      assert.equal(lc.isFinalized(), true);
      assert.equal(summary1.runStatus, RUN_LIFECYCLE_STATES.COMPLETED);
      assert.equal(Object.isFrozen(summary1), true);
      assert.equal(Object.isFrozen(summary1.sessions), true);
      assert.equal(Object.isFrozen(summary1.profileManifest), true);

      const markerBytesAfterFirstFinalize = fs.readFileSync(rt.lifecycleFile, "utf8");
      const profilesAfterFirstFinalize = fs.readdirSync(rt.profilesRoot).sort();

      assert.throws(() => lc.createSession({ label: "late-session" }), /already finalized/);
      assert.throws(() => s1.attachContext({ async close() {} }), /already finalized/);
      assert.throws(() => s1.markNoContextCreated("late"), /already finalized/);
      assert.throws(() => rt.markCompleted({ browserContextClosed: true }), /Refusing to overwrite finalized COMPLETED run/);
      assert.throws(() => rt.markIncomplete({ closureStatus: CONTEXT_CLOSURE_STATES.UNKNOWN }), /Refusing to overwrite finalized COMPLETED run/);

      const summary2 = lc.finalize();
      assert.strictEqual(summary2, summary1);
      assert.deepEqual(lc.getSessions().map((s) => s.label), ["s1"]);
      assert.deepEqual(fs.readdirSync(rt.profilesRoot).sort(), profilesAfterFirstFinalize);
      assert.equal(fs.readFileSync(rt.lifecycleFile, "utf8"), markerBytesAfterFirstFinalize);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 85. Lifecycle manager locked after finalize() on INCOMPLETE run
await runCase(
  "case-85-lifecycle-manager-locked-after-finalize-incomplete",
  "aud36-fr-finalize-guard",
  "After finalize() marks a run INCOMPLETE, createSession() and unattempted closeContext() throw, run-state.json stays immutable, and repeated finalize() is identical",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-lock-inc-"));
    try {
      const rt = createCampaignRuntime({ campaign: "lock-inc", runtimeDir: tmpRoot });
      const pFail = rt.getProfileDir("s-fail");
      const pUnclosed = rt.getProfileDir("s-unclosed");
      fs.writeFileSync(path.join(pFail, "Preferences"), '{"f":true}', "utf8");
      fs.writeFileSync(path.join(pUnclosed, "Preferences"), '{"u":true}', "utf8");

      const lc = createCampaignContextLifecycle(rt, { cleanupProfiles: true });
      const sFail = lc.createSession({ label: "s-fail", profileDir: pFail });
      sFail.attachContext({ async close() { throw new Error("close reject"); } });
      await sFail.closeContext();
      const sUnclosed = lc.createSession({ label: "s-unclosed", profileDir: pUnclosed });
      sUnclosed.attachContext({ async close() {} });

      const summary1 = lc.finalize();
      assert.equal(summary1.runStatus, RUN_LIFECYCLE_STATES.INCOMPLETE);
      const markerBytes = fs.readFileSync(rt.lifecycleFile, "utf8");

      assert.throws(() => lc.createSession({ label: "late-2" }), /already finalized/);
      await assert.rejects(() => sUnclosed.closeContext(), /already finalized/);
      assert.throws(() => rt.markCompleted({ browserContextClosed: true }), /INCOMPLETE/);
      assert.throws(
        () => rt.markIncomplete({ closureStatus: CONTEXT_CLOSURE_STATES.CLOSE_FAILED }),
        /Refusing to overwrite finalized INCOMPLETE run/
      );

      const summary2 = lc.finalize();
      assert.strictEqual(summary2, summary1);
      assert.equal(fs.readFileSync(rt.lifecycleFile, "utf8"), markerBytes);
      assert.equal(fs.existsSync(path.join(pFail, "Preferences")), true);
      assert.equal(fs.existsSync(path.join(pUnclosed, "Preferences")), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

// 86. Overlapping ancestor/descendant profileManifest entries rejected fail-closed
await runCase(
  "case-86-profile-manifest-ancestor-conflict-rejected",
  "aud36-fr-manifest",
  "Forged profileManifest with overlapping ancestor (CLEANUP_ELIGIBLE) and descendant (PROFILE_PRESERVED) fails closed in both cleanupProfileDir() and cleanExternalRuntimeProfiles()",
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aud36-fr-overlap-"));
    try {
      const rt = createCampaignRuntime({ campaign: "overlap", runtimeDir: tmpRoot });
      const parentDir = path.join(rt.profilesRoot, "group");
      const childPreserved = rt.getProfileDir("group", "preserved");
      fs.writeFileSync(path.join(childPreserved, "Preferences"), '{"keep":"child"}', "utf8");
      rt.markCompleted({ browserContextClosed: true });

      const disk = JSON.parse(fs.readFileSync(rt.lifecycleFile, "utf8"));
      disk.profileManifest = [
        {
          relativePath: "group",
          disposition: PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE,
          closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
        },
        {
          relativePath: "group/preserved",
          disposition: PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED,
          closureStatus: CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED,
        },
      ];
      fs.writeFileSync(rt.lifecycleFile, `${JSON.stringify(disk, null, 2)}\n`, "utf8");

      assert.throws(() => rt.cleanupProfileDir(parentDir), /INVALID_PROFILE_MANIFEST/);
      const cleanRes = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.ok(cleanRes.skippedRuns.some((r) => r.runId === rt.runId && r.reason === "INVALID_PROFILE_MANIFEST"));
      assert.equal(fs.existsSync(path.join(childPreserved, "Preferences")), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

console.log(
  JSON.stringify(
    {
      schema: "aud36-telemetry-selfcheck-v8",
      overallStatus: "PASS",
      totalCases: results.length,
      passedCases: results.length,
      cases: results,
    },
    null,
    2
  )
);
