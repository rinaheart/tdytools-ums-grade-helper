import assert from "node:assert/strict";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyInitiator,
  classifyNonSyntheticResponses,
  evaluateEgressSafetyGate,
  isProductionHostUrl,
} from "./routing.mjs";

/**
 * Isolated telemetry self-check v3 for AUD-35A harness (0 network traffic, 0 browser launch).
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

function createMockProxy({ httpLog = [], connectLog = [], hasForwardingCodePath = false } = {}) {
  return {
    hasForwardingCodePath,
    getHttpLog: () => httpLog,
    getConnectLog: () => connectLog,
  };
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
    const req = createMockRequest({ url: probeUrl, method: "GET" });
    ctx.emit("request", req);
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        url: probeUrl,
        status: 403,
        headers: { "x-aud35-proxy": "deny-all" },
      })
    );

    const proxy = createMockProxy({
      httpLog: [
        {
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

console.log(
  JSON.stringify(
    {
      schema: "aud35a-telemetry-selfcheck-v3",
      overallStatus: "PASS",
      totalCases: results.length,
      passedCases: results.length,
      cases: results,
    },
    null,
    2
  )
);
