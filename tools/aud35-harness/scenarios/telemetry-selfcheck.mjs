import assert from "node:assert/strict";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  evaluateEgressSafetyGate,
  isProductionHostUrl,
} from "./routing.mjs";

/**
 * Isolated telemetry self-check v2 for AUD-35A harness (0 network traffic, 0 browser launch).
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
}) {
  return {
    url: () => url,
    method: () => method,
    resourceType: () => resourceType,
    failure: () => (failureText ? { errorText: failureText } : null),
    serviceWorker: () => serviceWorker,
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

function createMockProxy({ httpLog = [], connectLog = [], hasForwardingCodePath = false } = {}) {
  return {
    hasForwardingCodePath,
    getHttpLog: () => httpLog,
    getConnectLog: () => connectLog,
  };
}

const ALL_NINE_METRIC_KEYS_V4 = [
  "syntheticFulfilledCount",
  "blockedRequestCount",
  "postAttemptCount",
  "proxyDeniedHttpCount",
  "proxyDeniedConnectCount",
  "observedExternalHttpResponseCount",
  "observedProductionHttpResponseCount",
  "successfulExternalHttpResponseCount",
  "successfulProductionHttpResponseCount",
];

const results = [];

async function runCase(id, category, description, fn) {
  await fn();
  results.push({ id, category, description, status: "PASS" });
}

// 1. Browser not launched
await runCase(
  "case-01-browser-not-launched",
  "lifecycle",
  "Browser not launched returns NOT OBSERVED (null) for all 9 v4 metrics, removes old aliases, and fails egress gate",
  async () => {
    const metrics = buildTelemetryMetrics({
      routingController: null,
      proxy: createMockProxy(),
      browserSessionObserved: false,
    });

    assert.equal("successfulExternalHttpRequests" in metrics, false, "Deprecated alias must not exist");
    assert.equal("successfulProductionRequests" in metrics, false, "Deprecated alias must not exist");

    for (const key of ALL_NINE_METRIC_KEYS_V4) {
      assert.ok(metrics[key], `Missing metric key: ${key}`);
      assert.equal(metrics[key].value, null, `${key}.value must be null when browser not launched`);
      assert.equal(metrics[key].status, "NOT OBSERVED", `${key}.status must be NOT OBSERVED`);
    }

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.deepEqual(gate.checks, {
      observedExternalZero: false,
      observedProductionZero: false,
      postAttemptZero: false,
      proxyLayerObserved: false,
    });
  }
);

// 2. Synthetic valid (WeakSet + fixture header)
await runCase(
  "case-02-synthetic-valid",
  "synthetic-classification",
  "Request in WeakSet WITH X-AUD35-Fixture header is classified synthetic (0 external/production) and passes gate",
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

    const req = createMockRequest({ url: targetUrl, method: "GET" });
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
    assert.equal(metrics.syntheticFulfilledCount.status, "OBSERVED");
    assert.equal(metrics.blockedRequestCount.value, 0);
    assert.equal(metrics.postAttemptCount.value, 0);
    assert.equal(metrics.observedExternalHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, true);
  }
);

// 3. Synthetic spoof check: fixture header WITHOUT WeakSet membership
await runCase(
  "case-03-synthetic-header-without-weakset",
  "synthetic-classification",
  "Response with X-AUD35-Fixture header but request NOT in WeakSet is treated as non-synthetic and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-HeaderOnly",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList",
      method: "GET",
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
    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 4. Synthetic integrity check: WeakSet membership WITHOUT fixture header
await runCase(
  "case-04-synthetic-weakset-without-header",
  "synthetic-classification",
  "Request in WeakSet but response MISSING X-AUD35-Fixture header is treated as non-synthetic and fails gate",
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

    const req = createMockRequest({ url: targetUrl, method: "GET" });
    ctx.emit("request", req);
    const routeOutcome = await ctx.dispatchRoute(req);
    assert.equal(routeOutcome.action, "FULFILL");

    // Response lacks X-AUD35-Fixture header -> must NOT be hidden as synthetic
    ctx.emit("response", createMockResponse({ request: req, status: 200, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(controller.getObservedEvents().syntheticResponses.length, 0);
    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 5. External HTTP 200
await runCase(
  "case-05-external-http-200",
  "http-status",
  "External HTTP 200 increments observedExternal and successfulExternal (non-Production 2xx) and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext200",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/ok", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 200 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 6. External HTTP 204
await runCase(
  "case-06-external-http-204",
  "http-status",
  "External HTTP 204 is counted as HTTP 2xx response and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext204",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/no-content", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 204 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 7. Boundary HTTP 299 (2xx) vs HTTP 300 (non-2xx, still observed)
await runCase(
  "case-07-http-299-and-300-boundary",
  "http-status",
  "HTTP 299 is classified as 2xx while HTTP 300 is non-2xx but still counted in observedExternalHttpResponseCount",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-299-300",
      allowlist: new Map(),
    });

    const req299 = createMockRequest({ url: "https://external.invalid/edge-299", method: "GET" });
    const req300 = createMockRequest({ url: "https://external.invalid/edge-300", method: "GET" });
    ctx.emit("request", req299);
    ctx.emit("response", createMockResponse({ request: req299, status: 299 }));
    ctx.emit("request", req300);
    ctx.emit("response", createMockResponse({ request: req300, status: 300 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 2);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 8. External HTTP 302
await runCase(
  "case-08-external-http-302",
  "http-status",
  "External HTTP 302 sets observedExternal=1, successfulExternal=0, and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext302",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/redirect", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 302 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 9. External HTTP 403
await runCase(
  "case-09-external-http-403",
  "http-status",
  "External HTTP 403 sets observedExternal=1, successfulExternal=0, and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext403",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/forbidden", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 403 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 10. Production HTTP 200
await runCase(
  "case-10-production-http-200",
  "http-status",
  "Production HTTP 200 increments observedExternal=1, observedProduction=1, successfulExternal=0 (non-Prod only), successfulProduction=1, and fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod200",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/CourseList",
      method: "GET",
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 200 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 11. Production HTTP 302
await runCase(
  "case-11-production-http-302",
  "http-status",
  "Production HTTP 302 sets observedExternal=1, observedProduction=1, successful 2xx=0, and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod302",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/Account/Login",
      method: "GET",
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 302 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 12. Production HTTP 500
await runCase(
  "case-12-production-http-500",
  "http-status",
  "Production HTTP 500 sets observedExternal=1, observedProduction=1, successful 2xx=0, and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Prod500",
      allowlist: new Map(),
    });

    const req = createMockRequest({
      url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/Error",
      method: "GET",
    });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 500 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 13. Exact Production hostname classification (case-insensitive; rejects subdomains & spoofed domains)
await runCase(
  "case-13-production-hostname-classification",
  "hostname-classification",
  "Matches exact cd.huemed-univ.edu.vn case-insensitively and classifies subdomain/spoofed hosts as External only",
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
      const req = createMockRequest({ url, method: "GET" });
      ctx.emit("request", req);
      ctx.emit("response", createMockResponse({ request: req, status: 200 }));
    }

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 4);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 2);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 2);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 2);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 14. Request/response count semantics: one request object emitting multiple response events counts each response
await runCase(
  "case-14-response-count-multi-events",
  "response-count-semantics",
  "Multiple response events on a single request increment response count metrics (counts responses, not unique requests)",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-MultiResponse",
      allowlist: new Map(),
    });

    const singleReq = createMockRequest({ url: "https://external.invalid/multi", method: "GET" });
    ctx.emit("request", singleReq);
    ctx.emit("response", createMockResponse({ request: singleReq, status: 302 }));
    ctx.emit("response", createMockResponse({ request: singleReq, status: 200 }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(controller.getObservedEvents().requests.length, 1);
    assert.equal(metrics.observedExternalHttpResponseCount.value, 2);
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 1);
    assert.equal(evaluateEgressSafetyGate(metrics).passed, false);
  }
);

// 15. POST detection & dedup across context.on("request") and route handler
await runCase(
  "case-15-post-dedup-and-abort",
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
    assert.equal(metrics.postAttemptCount.status, "OBSERVED");
    assert.equal(metrics.blockedRequestCount.value, 1);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.postAttemptZero, false);
  }
);

// 16. Missing Layer 2 proxy logs -> NOT OBSERVED / NOT VERIFIED without hiding positive leaks
await runCase(
  "case-16-missing-proxy-logs",
  "proxy-observation",
  "Missing Layer 2 proxy logs marks proxy NOT OBSERVED, combined metrics NOT VERIFIED (null when 0, preserves positive leak), and fails gate",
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

    assert.equal(metricsNoTraffic.proxyDeniedHttpCount.value, null);
    assert.equal(metricsNoTraffic.proxyDeniedHttpCount.status, "NOT OBSERVED");
    assert.equal(metricsNoTraffic.proxyDeniedConnectCount.value, null);
    assert.equal(metricsNoTraffic.proxyDeniedConnectCount.status, "NOT OBSERVED");

    for (const key of [
      "observedExternalHttpResponseCount",
      "observedProductionHttpResponseCount",
      "successfulExternalHttpResponseCount",
      "successfulProductionHttpResponseCount",
    ]) {
      assert.equal(metricsNoTraffic[key].value, null);
      assert.equal(metricsNoTraffic[key].status, "NOT VERIFIED");
    }

    assert.equal(evaluateEgressSafetyGate(metricsNoTraffic).passed, false);

    // Positive observed response must NOT be masked to null when proxy logs are missing
    const leakReq = createMockRequest({ url: "https://external.invalid/leak", method: "GET" });
    ctx.emit("request", leakReq);
    ctx.emit("response", createMockResponse({ request: leakReq, status: 403 }));

    const metricsWithLeak = buildTelemetryMetrics({
      routingController: controller,
      proxy: null,
      browserSessionObserved: true,
    });
    assert.equal(metricsWithLeak.observedExternalHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metricsWithLeak.observedExternalHttpResponseCount.value, 1);
    assert.equal(metricsWithLeak.successfulExternalHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metricsWithLeak.successfulExternalHttpResponseCount.value, null);
    assert.equal(evaluateEgressSafetyGate(metricsWithLeak).passed, false);
  }
);

// 17. Layer 2 proxy 403 denials are separated from successful egress; forwarding proxy fails gate
await runCase(
  "case-17-proxy-denied-separate-from-egress",
  "egress-safety-gate",
  "Layer 2 proxy 403 denials are reported separately (never equated with successful 2xx egress); compromised proxy fails gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-ProxyDenied",
      allowlist: new Map(),
    });

    const proxyWithDenials = createMockProxy({
      httpLog: [{ decision: "DENIED_403", url: "http://blocked.invalid/" }],
      connectLog: [
        { decision: "DENIED_403", authority: "blocked1.invalid:443" },
        { decision: "DENIED_403", authority: "blocked2.invalid:443" },
      ],
      hasForwardingCodePath: false,
    });

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: proxyWithDenials,
      browserSessionObserved: true,
    });

    assert.equal(metrics.proxyDeniedHttpCount.value, 1);
    assert.equal(metrics.proxyDeniedHttpCount.status, "OBSERVED");
    assert.equal(metrics.proxyDeniedConnectCount.value, 2);
    assert.equal(metrics.proxyDeniedConnectCount.status, "OBSERVED");
    assert.equal(metrics.successfulExternalHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionHttpResponseCount.value, 0);

    const breakdown = buildEgressBreakdown(metrics);
    assert.equal(breakdown.layer2ProxyDeniedHttp.value, 1);
    assert.equal(breakdown.layer2ProxyDeniedConnect.value, 2);
    assert.equal(breakdown.observedHttp2xxResponses.externalNonProduction.value, 0);
    assert.equal(breakdown.observedHttp2xxResponses.production.value, 0);

    // Compromised proxy (hasForwardingCodePath: true) must mark combined metrics NOT VERIFIED and fail gate
    const compromisedProxy = createMockProxy({ hasForwardingCodePath: true });
    const metricsCompromised = buildTelemetryMetrics({
      routingController: controller,
      proxy: compromisedProxy,
      browserSessionObserved: true,
    });
    assert.equal(metricsCompromised.observedExternalHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(evaluateEgressSafetyGate(metricsCompromised).passed, false);
  }
);

// 18. Gate rejects NOT OBSERVED / NOT VERIFIED even with value 0, and initiator distinguishes page vs service-worker
await runCase(
  "case-18-gate-status-strictness-and-sw-initiator",
  "egress-safety-gate",
  "Egress gate rejects NOT OBSERVED/NOT VERIFIED even with value 0, and routing distinguishes page vs service-worker initiators",
  async () => {
    const fakeZeroMetrics = {
      observedExternalHttpResponseCount: { value: 0, status: "NOT VERIFIED", scope: "test" },
      observedProductionHttpResponseCount: { value: 0, status: "NOT OBSERVED", scope: "test" },
      postAttemptCount: { value: 0, status: "OBSERVED", scope: "test" },
      proxyDeniedHttpCount: { value: 0, status: "OBSERVED", scope: "test" },
      proxyDeniedConnectCount: { value: 0, status: "OBSERVED", scope: "test" },
    };
    const gate = evaluateEgressSafetyGate(fakeZeroMetrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedExternalZero, false);
    assert.equal(gate.checks.observedProductionZero, false);

    // Initiator classification: page vs service-worker
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Initiators",
      allowlist: new Map(),
    });
    const pageReq = createMockRequest({ url: "https://external.invalid/page", serviceWorker: null });
    const swReq = createMockRequest({
      url: "https://external.invalid/sw",
      serviceWorker: { url: () => "chrome-extension://example/background.js" },
    });
    ctx.emit("request", pageReq);
    ctx.emit("request", swReq);

    const events = controller.getObservedEvents();
    assert.equal(events.pageRequests.length, 1);
    assert.equal(events.pageRequests[0].initiator, "page");
    assert.equal(events.serviceWorkerRequests.length, 1);
    assert.equal(events.serviceWorkerRequests[0].initiator, "service-worker");
  }
);

console.log(
  JSON.stringify(
    {
      schema: "aud35a-telemetry-selfcheck-v2",
      overallStatus: "PASS",
      totalCases: results.length,
      passedCases: results.length,
      cases: results,
    },
    null,
    2
  )
);
