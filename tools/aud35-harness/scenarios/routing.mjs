const PRODUCTION_HOST = "cd.huemed-univ.edu.vn";

export const TELEMETRY_SCOPES = {
  playwrightRoute: "Playwright context.route() (page-level BrowserContext interception; counts intercepted route events)",
  playwrightRouteAndEvents:
    "Playwright context.route() + BrowserContext request/response/requestfailed events (deduplicated per POST request object)",
  localDenyAllProxy:
    "Local loopback deny-all proxy (127.0.0.1, application-layer HTTP/CONNECT rejections only; reported separately from successful egress; not an OS-level firewall)",
  combinedNetworkAllResponses:
    "Playwright context.route() + BrowserContext response events (counts ALL non-synthetic HTTP(S) response events across all status codes, NOT unique requests) + local loopback deny-all proxy (application-layer HTTP(S) only; does not observe OS-level raw sockets or non-proxy traffic)",
  combinedNetworkExternal2xx:
    "Playwright context.route() + BrowserContext response events (counts non-synthetic HTTP 2xx response events [200 <= status < 300] OUTSIDE exact Production host, NOT unique requests) + local loopback deny-all proxy",
  combinedNetworkProduction2xx:
    "Playwright context.route() + BrowserContext response events (counts non-synthetic HTTP 2xx response events [200 <= status < 300] TO exact Production host cd.huemed-univ.edu.vn, NOT unique requests) + local loopback deny-all proxy",
};

export const INSTRUMENTATION_BOUNDARIES = {
  playwrightRoute:
    "Intercepts BrowserContext HTTP(S) requests via CDP Fetch before network egress; fulfills explicit GET allowlist from memory and aborts everything else (zero route.continue()).",
  playwrightContextEvents:
    "Observes BrowserContext request, response, and requestfailed events. Counts HTTP response events (not unique requests) and separates all non-synthetic HTTP(S) responses (any status) from non-Production 2xx and Production 2xx responses.",
  serviceWorkerInterception:
    "MV3 extension Service Workers remain enabled (serviceWorkers option is NOT blocked). Playwright context.route() reliably intercepts page-level requests but may NOT intercept MV3 extension background Service Worker requests (marked NOT VERIFIED at Layer 1 alone). Layer 2 local loopback deny-all proxy operates at the Chromium process level as the mandatory backstop for any HTTP/CONNECT traffic bypassing Layer 1.",
  localDenyAllProxy:
    "Loopback-only (127.0.0.1) HTTP(S) proxy rejecting all HTTP requests and CONNECT tunnels with 403 Forbidden (zero upstream forwarding code paths). Proxy denials are counted separately and never equated with successful egress.",
  proxySelfProbe:
    "Independent loopback-only TCP probe verifying HTTP and CONNECT rejection against RFC 2606 .invalid hosts without Internet access.",
  egressSafetyGate:
    "Requires observedExternalHttpResponseCount === 0 (OBSERVED), observedProductionHttpResponseCount === 0 (OBSERVED), postAttemptCount === 0 (OBSERVED), and active Layer 2 proxy runtime observation. Non-2xx responses (3xx/4xx/5xx) and NOT OBSERVED/NOT VERIFIED states fail the gate.",
  limitations:
    "Application-layer instrumentation only. Neither Playwright routing nor the loopback proxy is an OS-level packet firewall, and they cannot prove zero OS-level raw network packets.",
};

export function createMetric(value, status, scope) {
  return { value, status, scope };
}

export function createNotObservedMetrics(reason = "Browser/routing instrumentation was not active") {
  const suffix = reason ? ` (${reason})` : "";
  return {
    syntheticFulfilledCount: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.playwrightRoute}${suffix}`),
    blockedRequestCount: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.playwrightRoute}${suffix}`),
    postAttemptCount: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.playwrightRouteAndEvents}${suffix}`),
    proxyDeniedHttpCount: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.localDenyAllProxy}${suffix}`),
    proxyDeniedConnectCount: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.localDenyAllProxy}${suffix}`),
    observedExternalHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.combinedNetworkAllResponses}${suffix}`
    ),
    observedProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.combinedNetworkAllResponses}${suffix}`
    ),
    successfulExternalHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.combinedNetworkExternal2xx}${suffix}`
    ),
    successfulProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.combinedNetworkProduction2xx}${suffix}`
    ),
  };
}

function isHttpOrHttpsUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch (_) {
    return false;
  }
}

export function isProductionHostUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.toLowerCase() === PRODUCTION_HOST;
  } catch (_) {
    return false;
  }
}

function isHttp2xx(status) {
  return typeof status === "number" && status >= 200 && status < 300;
}

function classifyInitiator(req) {
  try {
    if (req && typeof req.serviceWorker === "function" && req.serviceWorker()) {
      return "service-worker";
    }
  } catch (_) {
    // Fall through to page classification if Playwright request does not expose serviceWorker()
  }
  return "page";
}

/**
 * Layer 1 HTTP(S) defense: Playwright context.route("**\/*", handler) with strict allowlist
 * plus empirical BrowserContext request/response/requestfailed telemetry observers.
 *
 * Telemetry v4 response-count contract:
 * - Synthetic fulfillment requires BOTH exact WeakSet Request membership AND non-empty
 *   `X-AUD35-Fixture` response header. Synthetic responses are NEVER counted as external
 *   or Production responses.
 * - observedExternalHttpResponseCount: ALL non-synthetic HTTP(S) response events, any status.
 * - observedProductionHttpResponseCount: ALL non-synthetic HTTP(S) response events to exact
 *   Production hostname `cd.huemed-univ.edu.vn` (case-insensitive), any status.
 * - successfulExternalHttpResponseCount: non-synthetic HTTP 2xx (200 <= status < 300)
 *   response events OUTSIDE exact Production hostname.
 * - successfulProductionHttpResponseCount: non-synthetic HTTP 2xx (200 <= status < 300)
 *   response events TO exact Production hostname.
 * - All four response metrics explicitly count HTTP response events, NOT unique requests.
 */
export async function attachStrictRouteIsolation(context, options) {
  const { scenarioLabel, allowlist, onPostDetected } = options;

  const routeLog = [];
  const postAttempts = [];
  const observedEvents = {
    requests: [],
    pageRequests: [],
    serviceWorkerRequests: [],
    syntheticResponses: [],
    externalResponses: [],
    successfulExternalResponses: [],
    productionResponses: [],
    successfulProductionResponses: [],
    failedRequests: [],
  };

  // Track exact Playwright Request instances fulfilled strictly from in-memory fixtures
  const syntheticFulfilledRequests = new WeakSet();
  const seenPostRequests = new WeakSet();

  context.on("request", (req) => {
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const initiator = classifyInitiator(req);
    const timestamp = new Date().toISOString();
    const reqEntry = {
      timestamp,
      method,
      url,
      initiator,
      resourceType: req.resourceType(),
    };
    observedEvents.requests.push(reqEntry);
    if (initiator === "service-worker") {
      observedEvents.serviceWorkerRequests.push(reqEntry);
    } else {
      observedEvents.pageRequests.push(reqEntry);
    }

    if (method === "POST" && !seenPostRequests.has(req)) {
      seenPostRequests.add(req);
      postAttempts.push({
        timestamp,
        layer: "playwright-event",
        scenario: scenarioLabel,
        method,
        url,
        initiator,
        resourceType: req.resourceType(),
        decision: "POST_OBSERVED_EVENT",
        status: null,
      });
    }
  });

  context.on("response", (res) => {
    const req = res.request();
    const url = res.url();
    const status = res.status();
    const method = (req.method() || "GET").toUpperCase();
    const initiator = classifyInitiator(req);
    const timestamp = new Date().toISOString();

    if (!isHttpOrHttpsUrl(url)) {
      return;
    }

    const rawHeaders = typeof res.headers === "function" ? res.headers() : {};
    const fixtureHeader = rawHeaders["x-aud35-fixture"] || rawHeaders["X-AUD35-Fixture"] || "";
    const isSyntheticFulfill = syntheticFulfilledRequests.has(req) && Boolean(fixtureHeader);

    if (isSyntheticFulfill) {
      observedEvents.syntheticResponses.push({
        timestamp,
        method,
        url,
        status,
        initiator,
        fixtureHeader,
      });
      return;
    }

    // Any non-synthetic HTTP(S) response event is counted in observedExternalHttpResponseCount
    const is2xx = isHttp2xx(status);
    const isProd = isProductionHostUrl(url);
    const entry = {
      timestamp,
      method,
      url,
      status,
      is2xx,
      isProductionHost: isProd,
      initiator,
      resourceType: req.resourceType(),
    };

    observedEvents.externalResponses.push(entry);

    if (isProd) {
      observedEvents.productionResponses.push(entry);
      if (is2xx) {
        observedEvents.successfulProductionResponses.push(entry);
      }
    } else if (is2xx) {
      observedEvents.successfulExternalResponses.push(entry);
    }
  });

  context.on("requestfailed", (req) => {
    observedEvents.failedRequests.push({
      timestamp: new Date().toISOString(),
      method: (req.method() || "GET").toUpperCase(),
      url: req.url(),
      initiator: classifyInitiator(req),
      resourceType: req.resourceType(),
      failureText: req.failure()?.errorText || "unknown",
    });
  });

  await context.route("**/*", async (route) => {
    const req = route.request();
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const resourceType = req.resourceType();
    const initiator = classifyInitiator(req);
    const timestamp = new Date().toISOString();

    // Hard 0-POST policy: never allow POST, halt and flag immediately.
    if (method === "POST") {
      const entry = {
        timestamp,
        layer: "playwright-route",
        scenario: scenarioLabel,
        method,
        url,
        initiator,
        resourceType,
        decision: "POST_BLOCKED",
        status: null,
      };
      routeLog.push(entry);
      if (!seenPostRequests.has(req)) {
        seenPostRequests.add(req);
        postAttempts.push(entry);
      }
      await route.abort("blockedbyclient");
      if (typeof onPostDetected === "function") {
        onPostDetected(entry);
      }
      return;
    }

    // Explicit GET allowlist -> fulfill strictly from memory (never route.continue).
    if (method === "GET" && allowlist.has(url)) {
      const fixture = allowlist.get(url);
      syntheticFulfilledRequests.add(req);
      routeLog.push({
        timestamp,
        layer: "playwright-route",
        scenario: scenarioLabel,
        method,
        url,
        initiator,
        resourceType,
        decision: "FULFILLED",
        status: fixture.status,
      });
      await route.fulfill({
        status: fixture.status,
        contentType: fixture.contentType,
        headers: fixture.headers,
        body: fixture.body,
      });
      return;
    }

    // Everything outside explicit allowlist is aborted.
    routeLog.push({
      timestamp,
      layer: "playwright-route",
      scenario: scenarioLabel,
      method,
      url,
      initiator,
      resourceType,
      decision: "ABORTED",
      status: null,
    });
    await route.abort("blockedbyclient");
  });

  return {
    getRouteLog: () => routeLog.map((e) => ({ ...e })),
    getPostAttempts: () => postAttempts.map((e) => ({ ...e })),
    getObservedEvents: () => ({
      requests: observedEvents.requests.map((e) => ({ ...e })),
      pageRequests: observedEvents.pageRequests.map((e) => ({ ...e })),
      serviceWorkerRequests: observedEvents.serviceWorkerRequests.map((e) => ({ ...e })),
      syntheticResponses: observedEvents.syntheticResponses.map((e) => ({ ...e })),
      externalResponses: observedEvents.externalResponses.map((e) => ({ ...e })),
      successfulExternalResponses: observedEvents.successfulExternalResponses.map((e) => ({ ...e })),
      productionResponses: observedEvents.productionResponses.map((e) => ({ ...e })),
      successfulProductionResponses: observedEvents.successfulProductionResponses.map((e) => ({ ...e })),
      failedRequests: observedEvents.failedRequests.map((e) => ({ ...e })),
    }),
    getRawCounts: () => ({
      totalIntercepted: routeLog.length,
      syntheticFulfilledCount: routeLog.filter((e) => e.decision === "FULFILLED").length,
      blockedRequestCount: routeLog.filter(
        (e) => e.decision === "ABORTED" || e.decision === "POST_BLOCKED"
      ).length,
      postAttemptCount: postAttempts.length,
      pageRequestCount: observedEvents.pageRequests.length,
      serviceWorkerRequestCount: observedEvents.serviceWorkerRequests.length,
      observedExternalResponseCount: observedEvents.externalResponses.length,
      observedProductionResponseCount: observedEvents.productionResponses.length,
      successfulExternalResponseCount: observedEvents.successfulExternalResponses.length,
      successfulProductionResponseCount: observedEvents.successfulProductionResponses.length,
    }),
  };
}

/**
 * Shared telemetry builder used by BOTH Phase 1 (`phase1-probe.mjs`) and Phase 2 (`phase2-runner.mjs`).
 *
 * Guarantees:
 * - Never returns hardcoded 0 when browser/routing instrumentation was not active.
 * - Counts HTTP response events (not unique requests), separating all-status non-synthetic
 *   responses from non-Production 2xx and Production 2xx responses.
 * - Never equates Layer 2 proxy 403 denials with successful egress; reports them separately.
 * - If Layer 2 proxy runtime logs are missing or compromised, marks combined network
 *   metrics as NOT VERIFIED (never infers 0 across the full two-layer scope; still
 *   surfaces any positive Playwright-observed response count so leaks are never hidden).
 */
export function buildTelemetryMetrics({ routingController, proxy, browserSessionObserved }) {
  if (!browserSessionObserved || !routingController) {
    return createNotObservedMetrics("Browser session did not launch or routing controller was not initialized");
  }

  const raw = routingController.getRawCounts();
  const proxyHttpLog = proxy && typeof proxy.getHttpLog === "function" ? proxy.getHttpLog() : null;
  const proxyConnectLog = proxy && typeof proxy.getConnectLog === "function" ? proxy.getConnectLog() : null;

  const proxyObserved = Array.isArray(proxyHttpLog) && Array.isArray(proxyConnectLog);
  const proxyDeniedHttpCount = proxyObserved
    ? proxyHttpLog.filter((e) => e.decision === "DENIED_403").length
    : null;
  const proxyDeniedConnectCount = proxyObserved
    ? proxyConnectLog.filter((e) => e.decision === "DENIED_403").length
    : null;

  const proxyAllowedAny = proxyObserved
    ? proxyHttpLog.some((e) => e.decision !== "DENIED_403") ||
      proxyConnectLog.some((e) => e.decision !== "DENIED_403") ||
      Boolean(proxy.hasForwardingCodePath)
    : false;

  const combinedVerified = proxyObserved && !proxyAllowedAny;
  const unverifiedReason = !proxyObserved
    ? "Layer 2 proxy runtime logs unavailable; cannot infer zero network traffic across full scope"
    : "Layer 2 proxy reported non-DENIED_403 entry or forwarding capability";

  const makeCombinedMetric = (observedCount, baseScope) => {
    if (combinedVerified) {
      return createMetric(observedCount, "OBSERVED", baseScope);
    }
    // Never mask a positive observed leak, and never infer 0 when Layer 2 proxy wasn't observed
    return createMetric(
      observedCount > 0 ? observedCount : null,
      "NOT VERIFIED",
      `${baseScope} (${unverifiedReason})`
    );
  };

  return {
    syntheticFulfilledCount: createMetric(
      raw.syntheticFulfilledCount,
      "OBSERVED",
      TELEMETRY_SCOPES.playwrightRoute
    ),
    blockedRequestCount: createMetric(
      raw.blockedRequestCount,
      "OBSERVED",
      TELEMETRY_SCOPES.playwrightRoute
    ),
    postAttemptCount: createMetric(
      raw.postAttemptCount,
      "OBSERVED",
      TELEMETRY_SCOPES.playwrightRouteAndEvents
    ),
    proxyDeniedHttpCount: createMetric(
      proxyDeniedHttpCount,
      proxyObserved ? "OBSERVED" : "NOT OBSERVED",
      proxyObserved
        ? TELEMETRY_SCOPES.localDenyAllProxy
        : `${TELEMETRY_SCOPES.localDenyAllProxy} (proxy runtime logs unavailable)`
    ),
    proxyDeniedConnectCount: createMetric(
      proxyDeniedConnectCount,
      proxyObserved ? "OBSERVED" : "NOT OBSERVED",
      proxyObserved
        ? TELEMETRY_SCOPES.localDenyAllProxy
        : `${TELEMETRY_SCOPES.localDenyAllProxy} (proxy runtime logs unavailable)`
    ),
    observedExternalHttpResponseCount: makeCombinedMetric(
      raw.observedExternalResponseCount,
      TELEMETRY_SCOPES.combinedNetworkAllResponses
    ),
    observedProductionHttpResponseCount: makeCombinedMetric(
      raw.observedProductionResponseCount,
      TELEMETRY_SCOPES.combinedNetworkAllResponses
    ),
    successfulExternalHttpResponseCount: makeCombinedMetric(
      raw.successfulExternalResponseCount,
      TELEMETRY_SCOPES.combinedNetworkExternal2xx
    ),
    successfulProductionHttpResponseCount: makeCombinedMetric(
      raw.successfulProductionResponseCount,
      TELEMETRY_SCOPES.combinedNetworkProduction2xx
    ),
  };
}

/**
 * Structured breakdown explicitly separating Layer 1 aborts, Layer 1 synthetic fulfillments,
 * Layer 2 proxy denials, observed non-synthetic responses (all statuses), and observed HTTP 2xx responses.
 */
export function buildEgressBreakdown(metrics) {
  return {
    layer1AbortedRequests: metrics?.blockedRequestCount || null,
    layer1SyntheticFulfilledRequests: metrics?.syntheticFulfilledCount || null,
    layer2ProxyDeniedHttp: metrics?.proxyDeniedHttpCount || null,
    layer2ProxyDeniedConnect: metrics?.proxyDeniedConnectCount || null,
    observedNonSyntheticResponses: {
      allExternal: metrics?.observedExternalHttpResponseCount || null,
      production: metrics?.observedProductionHttpResponseCount || null,
    },
    observedHttp2xxResponses: {
      externalNonProduction: metrics?.successfulExternalHttpResponseCount || null,
      production: metrics?.successfulProductionHttpResponseCount || null,
    },
  };
}

/**
 * Egress safety gate: requires zero OBSERVED non-synthetic HTTP(S) responses (any status),
 * zero OBSERVED Production responses (any status), zero POST attempts, and active Layer 2
 * proxy observation. Any 3xx/4xx/5xx non-synthetic response or NOT OBSERVED/NOT VERIFIED
 * metric fails this gate. Proxy-denied requests are tracked separately and do not imply
 * successful egress.
 */
export function evaluateEgressSafetyGate(metrics) {
  if (!metrics) {
    return {
      passed: false,
      checks: {
        observedExternalZero: false,
        observedProductionZero: false,
        postAttemptZero: false,
        proxyLayerObserved: false,
      },
    };
  }

  const extObs = metrics.observedExternalHttpResponseCount;
  const prodObs = metrics.observedProductionHttpResponseCount;
  const post = metrics.postAttemptCount;
  const proxyHttp = metrics.proxyDeniedHttpCount;
  const proxyConnect = metrics.proxyDeniedConnectCount;

  const checks = {
    observedExternalZero: extObs?.status === "OBSERVED" && extObs.value === 0,
    observedProductionZero: prodObs?.status === "OBSERVED" && prodObs.value === 0,
    postAttemptZero: post?.status === "OBSERVED" && post.value === 0,
    proxyLayerObserved:
      proxyHttp?.status === "OBSERVED" &&
      typeof proxyHttp.value === "number" &&
      proxyConnect?.status === "OBSERVED" &&
      typeof proxyConnect.value === "number",
  };

  return {
    passed: Object.values(checks).every(Boolean),
    checks,
  };
}
