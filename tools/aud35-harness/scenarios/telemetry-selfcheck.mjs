import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDenyAllProxy, PROXY_STATES } from "../proxy/deny-all-proxy.mjs";
import {
  HARNESS_ROOT,
  REPO_ROOT,
  assertPathOutsideRepo,
  cleanExternalRuntimeProfiles,
  createCampaignRuntime,
  resolveRuntimeRoot,
} from "../runtime-paths.mjs";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyInitiator,
  classifyNonSyntheticResponses,
  evaluateEgressSafetyGate,
  inspectProxyRuntimeState,
  isProductionHostUrl,
} from "./routing.mjs";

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

function createMockProxy(opts = {}) {
  const {
    httpLog = [],
    connectLog = [],
    state = PROXY_STATES.STARTED,
    boundLoopback = true,
    omitSnapshot = false,
  } = opts;
  const isActiveOrStopped = state === PROXY_STATES.STARTED || state === PROXY_STATES.STOPPED;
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
      port: boundLoopback ? 43210 : null,
      boundLoopback,
      hasForwardingCodePath,
      startError: state === PROXY_STATES.START_FAILED ? "EADDRINUSE" : null,
      everStarted,
      startCount,
      startedAt,
      stoppedAt,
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

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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

    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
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
    const metrics = buildTelemetryMetrics({ routingController: controller, proxy, browserSessionObserved: true });
    assert.equal(metrics.observedNonProductionHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metrics, { proxyForwardingCodePath: false }).passed, false);
  }
);

// 37. Real deny-all proxy lifecycle state transitions (NOT_STARTED -> STARTED -> STOPPED)
await runCase(
  "case-37-real-proxy-lifecycle-transitions",
  "proxy-lifecycle",
  "Real createDenyAllProxy transitions NOT_STARTED -> STARTED (loopback) -> STOPPED and preserves boundLoopback snapshot after stop",
  async () => {
    const proxy = createDenyAllProxy();
    assert.equal(proxy.getState(), PROXY_STATES.NOT_STARTED);
    assert.equal(inspectProxyRuntimeState(proxy).startupVerified, false);

    const addr = await proxy.start();
    assert.equal(addr.host, "127.0.0.1");
    assert.equal(proxy.getState(), PROXY_STATES.STARTED);
    const startedInfo = inspectProxyRuntimeState(proxy);
    assert.equal(startedInfo.startupVerified, true);
    assert.equal(startedInfo.forwardingStatus, "NO_FORWARDING");

    await proxy.stop();
    assert.equal(proxy.getState(), PROXY_STATES.STOPPED);
    const stoppedInfo = inspectProxyRuntimeState(proxy);
    assert.equal(stoppedInfo.startupVerified, true);
    assert.equal(stoppedInfo.forwardingStatus, "NO_FORWARDING");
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
        assert.throws(() => rt.cleanupProfileDir(forbidden), /Refusing to cleanup directory outside campaign profilesRoot/);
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

      const cleaned = cleanExternalRuntimeProfiles({ runtimeDir: tmpRoot });
      assert.equal(cleaned.removedProfileDirs.length, 1);
      assert.equal(fs.existsSync(pDir), false);
      assert.equal(fs.existsSync(reportFile), true);
      assert.equal(fs.existsSync(fixtureFile), true);
      assert.ok(cleaned.preservedRuns.includes(rt.runId));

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

console.log(
  JSON.stringify(
    {
      schema: "aud36-telemetry-selfcheck-v5",
      overallStatus: "PASS",
      totalCases: results.length,
      passedCases: results.length,
      cases: results,
    },
    null,
    2
  )
);
