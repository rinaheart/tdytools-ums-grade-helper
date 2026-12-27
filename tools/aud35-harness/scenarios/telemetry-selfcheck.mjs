import assert from "node:assert/strict";
import {
  attachStrictRouteIsolation,
  buildTelemetryMetrics,
  evaluateEgressSafetyGate,
} from "./routing.mjs";

/**
 * Isolated telemetry self-check for AUD-35A harness (0 network traffic, 0 browser launch).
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

function createMockRequest({ url, method = "GET", resourceType = "document", failureText = null }) {
  return {
    url: () => url,
    method: () => method,
    resourceType: () => resourceType,
    failure: () => (failureText ? { errorText: failureText } : null),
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

const ALL_NINE_METRIC_KEYS = [
  "syntheticFulfilledCount",
  "blockedRequestCount",
  "postAttemptCount",
  "proxyDeniedHttpCount",
  "proxyDeniedConnectCount",
  "observedExternalHttpResponseCount",
  "observedProductionHttpResponseCount",
  "successfulExternalHttpRequests",
  "successfulProductionRequests",
];

const results = [];

async function runCase(id, description, fn) {
  await fn();
  results.push({ id, description, status: "PASS" });
}

// Case 1: Browser not launched -> all 9 metrics NOT OBSERVED with value: null, gate FAIL
await runCase(
  "case-1-browser-not-launched",
  "Browser not launched returns NOT OBSERVED (null) for all metrics and fails egress gate",
  async () => {
    const metrics = buildTelemetryMetrics({
      routingController: null,
      proxy: createMockProxy(),
      browserSessionObserved: false,
    });

    for (const key of ALL_NINE_METRIC_KEYS) {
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

// Case 2: Synthetic fulfillment (WeakSet + X-AUD35-Fixture header) -> 0 external/production, gate PASS
await runCase(
  "case-2-synthetic-fulfillment",
  "Synthetic fulfillment counts as synthetic only (0 external/production) and passes egress gate",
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
      scenarioLabel: "SelfCheck-Synthetic",
      allowlist,
    });

    const req = createMockRequest({ url: targetUrl, method: "GET" });
    ctx.emit("request", req);
    const routeOutcome = await ctx.dispatchRoute(req);
    assert.equal(routeOutcome.action, "FULFILL");

    const res = createMockResponse({
      request: req,
      status: 200,
      headers: { "x-aud35-fixture": "scenario-a-courselist" },
    });
    ctx.emit("response", res);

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
    assert.equal(metrics.observedExternalHttpResponseCount.status, "OBSERVED");
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.status, "OBSERVED");
    assert.equal(metrics.successfulExternalHttpRequests.value, 0);
    assert.equal(metrics.successfulExternalHttpRequests.status, "OBSERVED");
    assert.equal(metrics.successfulProductionRequests.value, 0);
    assert.equal(metrics.successfulProductionRequests.status, "OBSERVED");

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, true);
    assert.deepEqual(gate.checks, {
      observedExternalZero: true,
      observedProductionZero: true,
      postAttemptZero: true,
      proxyLayerObserved: true,
    });
  }
);

// Case 3: External HTTP 200 (non-synthetic) -> observedExternal=1, successfulExternal=1, production=0, gate FAIL
await runCase(
  "case-3-external-http-200",
  "External HTTP 200 increments observed and successful external counts and fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext200",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/resource", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 200, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedExternalHttpResponseCount.status, "OBSERVED");
    assert.equal(metrics.successfulExternalHttpRequests.value, 1);
    assert.equal(metrics.successfulExternalHttpRequests.status, "OBSERVED");
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionRequests.value, 0);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedExternalZero, false);
    assert.equal(gate.checks.observedProductionZero, true);
  }
);

// Case 4: External HTTP 403 (non-synthetic) -> observedExternal=1, successfulExternal=0, gate FAIL
await runCase(
  "case-4-external-http-403",
  "External HTTP 403 increments observed external count (not 2xx) and STILL fails egress gate",
  async () => {
    const ctx = createMockContext();
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-Ext403",
      allowlist: new Map(),
    });

    const req = createMockRequest({ url: "https://external.invalid/forbidden", method: "GET" });
    ctx.emit("request", req);
    ctx.emit("response", createMockResponse({ request: req, status: 403, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpRequests.value, 0);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 0);
    assert.equal(metrics.successfulProductionRequests.value, 0);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedExternalZero, false);
  }
);

// Case 5: Production HTTP 200 (non-synthetic, not in WeakSet) -> both external & production observed=1, 2xx=1, gate FAIL
await runCase(
  "case-5-production-http-200",
  "Non-synthetic Production HTTP 200 increments external and production observed + 2xx counts and fails gate",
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
    // Even if a spoofed header were present, request was NOT fulfilled by route.fulfill (not in WeakSet)
    ctx.emit(
      "response",
      createMockResponse({
        request: req,
        status: 200,
        headers: { "x-aud35-fixture": "spoofed-header-without-weakset" },
      })
    );

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpRequests.value, 1);
    assert.equal(metrics.successfulProductionRequests.value, 1);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedExternalZero, false);
    assert.equal(gate.checks.observedProductionZero, false);
  }
);

// Case 6: Production HTTP 500 (non-synthetic) -> observedExternal=1, observedProduction=1, 2xx=0, gate FAIL
await runCase(
  "case-6-production-http-500",
  "Non-synthetic Production HTTP 500 increments observed external & production counts (0 2xx) and fails gate",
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
    ctx.emit("response", createMockResponse({ request: req, status: 500, headers: {} }));

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.observedExternalHttpResponseCount.value, 1);
    assert.equal(metrics.observedProductionHttpResponseCount.value, 1);
    assert.equal(metrics.successfulExternalHttpRequests.value, 0);
    assert.equal(metrics.successfulProductionRequests.value, 0);

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.observedExternalZero, false);
    assert.equal(gate.checks.observedProductionZero, false);
  }
);

// Case 7: POST attempt -> aborted with blockedbyclient, onPostDetected fired, postAttemptCount=1, gate FAIL
await runCase(
  "case-7-post-attempt-blocked",
  "POST attempt is aborted, invokes onPostDetected, increments postAttemptCount/blockedRequestCount, and fails gate",
  async () => {
    const ctx = createMockContext();
    let detectedEntry = null;
    const controller = await attachStrictRouteIsolation(ctx, {
      scenarioLabel: "SelfCheck-PostBlock",
      allowlist: new Map(),
      onPostDetected: (entry) => {
        detectedEntry = entry;
      },
    });

    const postUrl = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/";
    const req = createMockRequest({ url: postUrl, method: "POST", resourceType: "xhr" });
    ctx.emit("request", req);
    const routeOutcome = await ctx.dispatchRoute(req);

    assert.equal(routeOutcome.action, "ABORT");
    assert.equal(routeOutcome.abortReason, "blockedbyclient");
    assert.ok(detectedEntry, "onPostDetected callback must fire on POST");
    assert.equal(detectedEntry.decision, "POST_BLOCKED");

    const metrics = buildTelemetryMetrics({
      routingController: controller,
      proxy: createMockProxy(),
      browserSessionObserved: true,
    });

    assert.equal(metrics.postAttemptCount.value, 1);
    assert.equal(metrics.postAttemptCount.status, "OBSERVED");
    assert.equal(metrics.blockedRequestCount.value, 1);
    assert.equal(metrics.blockedRequestCount.status, "OBSERVED");

    const gate = evaluateEgressSafetyGate(metrics);
    assert.equal(gate.passed, false);
    assert.equal(gate.checks.postAttemptZero, false);
  }
);

// Case 8: Proxy without runtime logs -> proxy metrics NOT OBSERVED, combined metrics NOT VERIFIED (never inferred 0), gate FAIL
await runCase(
  "case-8-proxy-logs-unavailable",
  "Missing Layer 2 proxy logs marks proxy metrics NOT OBSERVED, combined metrics NOT VERIFIED (null when 0, never masking positive leaks), and fails gate",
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
      "successfulExternalHttpRequests",
      "successfulProductionRequests",
    ]) {
      assert.equal(metricsNoTraffic[key].value, null, `${key}.value must be null (not inferred 0) when proxy logs are missing`);
      assert.equal(metricsNoTraffic[key].status, "NOT VERIFIED", `${key}.status must be NOT VERIFIED`);
    }

    const gateNoTraffic = evaluateEgressSafetyGate(metricsNoTraffic);
    assert.equal(gateNoTraffic.passed, false);
    assert.equal(gateNoTraffic.checks.proxyLayerObserved, false);
    assert.equal(gateNoTraffic.checks.observedExternalZero, false);
    assert.equal(gateNoTraffic.checks.observedProductionZero, false);

    // Sub-check: positive Playwright-observed leak is still surfaced (never masked to null) even when proxy logs are missing
    const leakReq = createMockRequest({ url: "https://external.invalid/leak", method: "GET" });
    ctx.emit("request", leakReq);
    ctx.emit("response", createMockResponse({ request: leakReq, status: 403, headers: {} }));

    const metricsWithLeak = buildTelemetryMetrics({
      routingController: controller,
      proxy: null,
      browserSessionObserved: true,
    });
    assert.equal(metricsWithLeak.observedExternalHttpResponseCount.status, "NOT VERIFIED");
    assert.equal(metricsWithLeak.observedExternalHttpResponseCount.value, 1);
    assert.equal(metricsWithLeak.successfulExternalHttpRequests.status, "NOT VERIFIED");
    assert.equal(metricsWithLeak.successfulExternalHttpRequests.value, null);
    assert.equal(evaluateEgressSafetyGate(metricsWithLeak).passed, false);
  }
);

console.log(
  JSON.stringify(
    {
      schema: "aud35a-telemetry-selfcheck-v1",
      overallStatus: "PASS",
      totalCases: results.length,
      passedCases: results.length,
      cases: results,
    },
    null,
    2
  )
);
