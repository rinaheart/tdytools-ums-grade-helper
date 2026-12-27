const PRODUCTION_HOST = "cd.huemed-univ.edu.vn";
const PROXY_DENY_HEADER_VALUE = "deny-all";

export const TELEMETRY_SCOPES = {
  playwrightRoute: "Playwright context.route() (page-level BrowserContext interception; counts intercepted route events)",
  playwrightRouteAndEvents:
    "Playwright context.route() + BrowserContext request/response/requestfailed events (deduplicated per POST request object)",
  localDenyAllProxy:
    "Local loopback deny-all proxy (127.0.0.1, blocked outbound attempts at application-layer HTTP/CONNECT; never equated with remote egress; not an OS-level firewall)",
  remoteNonProductionAllResponses:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy correlation (counts ALL non-synthetic, non-proxy-denial remote-origin HTTP(S) response events OUTSIDE exact Production host cd.huemed-univ.edu.vn, any status)",
  remoteProductionAllResponses:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy correlation (counts ALL non-synthetic, non-proxy-denial remote-origin HTTP(S) response events TO exact Production host cd.huemed-univ.edu.vn, any status)",
  remoteNonProduction2xx:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy correlation (counts non-synthetic, non-proxy-denial remote-origin HTTP 2xx [200 <= status < 300] response events OUTSIDE exact Production host cd.huemed-univ.edu.vn)",
  remoteProduction2xx:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy correlation (counts non-synthetic, non-proxy-denial remote-origin HTTP 2xx [200 <= status < 300] response events TO exact Production host cd.huemed-univ.edu.vn)",
};

export const INSTRUMENTATION_BOUNDARIES = {
  playwrightRoute:
    "Intercepts BrowserContext HTTP(S) requests via CDP Fetch before network egress; fulfills explicit GET allowlist from memory and aborts everything else (zero route.continue()).",
  playwrightContextEvents:
    "Observes BrowserContext request, response, and requestfailed events. Counts HTTP response events partitioned into mutually exclusive Non-Production vs Production sets (total remote responses = observedNonProduction + observedProduction; zero double-counting).",
  proxyDenialCorrelation:
    "Distinguishes local deny-all proxy HTTP 403 responses (X-AUD35-Proxy: deny-all correlated with Layer 2 proxy DENIED_403 log and zero forwarding code path) from remote-origin HTTP 403 responses. Uncorroborated or ambiguous proxy-marked responses mark remote metrics NOT VERIFIED and fail the gate.",
  serviceWorkerInterception:
    "MV3 extension Service Workers remain enabled (serviceWorkers option is NOT blocked). Initiators are classified as page, service-worker, or unknown (never defaulted blindly to page). Playwright context.route() covers page requests; MV3 extension Service Worker fetch interception must be verified empirically and Layer 2 local deny-all proxy serves as the mandatory Chromium-process backstop.",
  localDenyAllProxy:
    "Loopback-only (127.0.0.1) HTTP(S) proxy rejecting all HTTP requests and CONNECT tunnels with 403 Forbidden (zero upstream forwarding code paths). Proxy DENIED_403 events are recorded as blocked outbound attempts, separate from remote egress.",
  proxySelfProbe:
    "Independent loopback-only TCP probe verifying HTTP and CONNECT rejection against RFC 2606 .invalid hosts without Internet access.",
  egressSafetyGate:
    "Requires observedNonProductionHttpResponseCount === 0 (OBSERVED), observedProductionHttpResponseCount === 0 (OBSERVED), postAttemptCount === 0 (OBSERVED), active Layer 2 proxy runtime observation, and zero proxy forwarding code path. Any remote 2xx/3xx/4xx/5xx response or NOT OBSERVED/NOT VERIFIED state fails the gate.",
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
    observedNonProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.remoteNonProductionAllResponses}${suffix}`
    ),
    observedProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.remoteProductionAllResponses}${suffix}`
    ),
    successfulNonProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.remoteNonProduction2xx}${suffix}`
    ),
    successfulProductionHttpResponseCount: createMetric(
      null,
      "NOT OBSERVED",
      `${TELEMETRY_SCOPES.remoteProduction2xx}${suffix}`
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

function readHeaderCaseInsensitive(rawHeaders, targetLowerName) {
  if (!rawHeaders || typeof rawHeaders !== "object") return "";
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (k.toLowerCase() === targetLowerName) {
      return typeof v === "string" ? v : String(v ?? "");
    }
  }
  return "";
}

/**
 * Classifies request initiator strictly per Playwright 1.66.1 Request API:
 * - request.serviceWorker() truthy -> "service-worker"
 * - request.isNavigationRequest() === true OR request.frame() truthy -> "page"
 * - otherwise -> "unknown" (never defaulted blindly to "page")
 */
export function classifyInitiator(req) {
  if (!req || typeof req !== "object") return "unknown";
  try {
    if (typeof req.serviceWorker === "function" && req.serviceWorker()) {
      return "service-worker";
    }
  } catch (_) {
    // ignore
  }
  try {
    if (typeof req.isNavigationRequest === "function" && req.isNavigationRequest()) {
      return "page";
    }
  } catch (_) {
    // ignore
  }
  try {
    if (typeof req.frame === "function" && req.frame()) {
      return "page";
    }
  } catch (_) {
    // Playwright throws when request has no frame
  }
  return "unknown";
}

function correlateResponseWithProxyHttpLog(responseEntry, proxyHttpLog) {
  if (!Array.isArray(proxyHttpLog) || proxyHttpLog.length === 0) return false;
  let parsedResUrl = null;
  try {
    parsedResUrl = new URL(responseEntry.url);
  } catch (_) {
    return false;
  }

  return proxyHttpLog.some((logEntry) => {
    if (!logEntry || logEntry.decision !== "DENIED_403" || logEntry.type !== "HTTP") {
      return false;
    }
    const methodMatch =
      !logEntry.method || logEntry.method.toUpperCase() === (responseEntry.method || "GET").toUpperCase();
    if (!methodMatch) return false;

    if (logEntry.url === responseEntry.url) {
      return true;
    }

    // Also match normalized host + pathname/search if proxy logged host + relative path
    const logHost = (logEntry.host || "").toLowerCase();
    const resHost = parsedResUrl.host.toLowerCase();
    const resHostname = parsedResUrl.hostname.toLowerCase();
    const hostMatch = logHost === resHost || logHost === resHostname;
    if (hostMatch && typeof logEntry.url === "string") {
      if (logEntry.url === `${parsedResUrl.pathname}${parsedResUrl.search}`) {
        return true;
      }
      try {
        const parsedLogUrl = new URL(logEntry.url);
        return (
          parsedLogUrl.hostname.toLowerCase() === resHostname &&
          parsedLogUrl.pathname === parsedResUrl.pathname &&
          parsedLogUrl.search === parsedResUrl.search
        );
      } catch (_) {
        return false;
      }
    }
    return false;
  });
}

/**
 * Layer 1 HTTP(S) defense: Playwright context.route("**\/*", handler) with strict allowlist
 * plus empirical BrowserContext request/response/requestfailed telemetry observers.
 *
 * Telemetry v5 mutually-exclusive partition:
 * - Synthetic fulfillment requires BOTH WeakSet Request membership AND X-AUD35-Fixture header.
 * - Local deny-all proxy 403 responses (X-AUD35-Proxy: deny-all correlated with Layer 2 proxy
 *   DENIED_403 log and zero forwarding path) are separated from remote-origin responses.
 * - Remote-origin non-synthetic responses are partitioned into two disjoint sets:
 *     1) Non-Production (hostname !== cd.huemed-univ.edu.vn)
 *     2) Production (exact hostname === cd.huemed-univ.edu.vn, case-insensitive)
 *   Total remote observed = observedNonProductionHttpResponseCount + observedProductionHttpResponseCount.
 */
export async function attachStrictRouteIsolation(context, options) {
  const { scenarioLabel, allowlist, onPostDetected } = options;

  const routeLog = [];
  const postAttempts = [];
  const observedEvents = {
    requests: [],
    pageRequests: [],
    serviceWorkerRequests: [],
    unknownInitiatorRequests: [],
    syntheticResponses: [],
    nonSyntheticResponses: [],
    failedRequests: [],
  };

  const syntheticFulfilledRequests = new WeakSet();
  const seenPostRequests = new WeakSet();

  context.on("request", (req) => {
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const initiator = classifyInitiator(req);
    const redirectedFromUrl =
      typeof req.redirectedFrom === "function" && req.redirectedFrom() ? req.redirectedFrom().url() : null;
    const timestamp = new Date().toISOString();

    const reqEntry = {
      timestamp,
      method,
      url,
      initiator,
      redirectedFromUrl,
      resourceType: req.resourceType(),
    };
    observedEvents.requests.push(reqEntry);
    if (initiator === "service-worker") {
      observedEvents.serviceWorkerRequests.push(reqEntry);
    } else if (initiator === "page") {
      observedEvents.pageRequests.push(reqEntry);
    } else {
      observedEvents.unknownInitiatorRequests.push(reqEntry);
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
    const redirectedFromUrl =
      typeof req.redirectedFrom === "function" && req.redirectedFrom() ? req.redirectedFrom().url() : null;
    const timestamp = new Date().toISOString();

    if (!isHttpOrHttpsUrl(url)) {
      return;
    }

    const rawHeaders = typeof res.headers === "function" ? res.headers() : {};
    const fixtureHeader = readHeaderCaseInsensitive(rawHeaders, "x-aud35-fixture");
    const proxyHeader = readHeaderCaseInsensitive(rawHeaders, "x-aud35-proxy").trim().toLowerCase();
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

    const is2xx = isHttp2xx(status);
    const isProd = isProductionHostUrl(url);
    observedEvents.nonSyntheticResponses.push({
      timestamp,
      method,
      url,
      status,
      is2xx,
      isProductionHost: isProd,
      hasProxyDenyHeader: proxyHeader === PROXY_DENY_HEADER_VALUE,
      proxyHeaderRaw: proxyHeader || null,
      initiator,
      redirectedFromUrl,
      resourceType: req.resourceType(),
    });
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
      unknownInitiatorRequests: observedEvents.unknownInitiatorRequests.map((e) => ({ ...e })),
      syntheticResponses: observedEvents.syntheticResponses.map((e) => ({ ...e })),
      nonSyntheticResponses: observedEvents.nonSyntheticResponses.map((e) => ({ ...e })),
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
      unknownInitiatorRequestCount: observedEvents.unknownInitiatorRequests.length,
    }),
  };
}

/**
 * Classifies non-synthetic BrowserContext responses using Layer 2 proxy correlation:
 * - Corroborated local proxy HTTP 403 denials (status 403 + X-AUD35-Proxy: deny-all +
 *   matching proxy DENIED_403 HTTP log + zero forwarding path) -> proxyGeneratedDenialResponses
 * - Uncorroborated or mismatched X-AUD35-Proxy responses -> ambiguousProxyResponses (triggers NOT VERIFIED)
 * - All other non-synthetic responses -> remoteNonProductionResponses or remoteProductionResponses (disjoint!)
 */
export function classifyNonSyntheticResponses({ nonSyntheticResponses, proxyHttpLog, proxyHasForwardingCodePath }) {
  const proxyGeneratedDenialResponses = [];
  const ambiguousProxyResponses = [];
  const remoteNonProductionResponses = [];
  const remoteProductionResponses = [];
  const remoteSuccessfulNonProduction2xx = [];
  const remoteSuccessfulProduction2xx = [];

  for (const entry of nonSyntheticResponses || []) {
    if (entry.hasProxyDenyHeader) {
      const canVerifyProxy =
        entry.status === 403 &&
        !proxyHasForwardingCodePath &&
        correlateResponseWithProxyHttpLog(entry, proxyHttpLog);

      if (canVerifyProxy) {
        proxyGeneratedDenialResponses.push(entry);
      } else {
        ambiguousProxyResponses.push(entry);
      }
      continue;
    }

    if (entry.isProductionHost) {
      remoteProductionResponses.push(entry);
      if (entry.is2xx) {
        remoteSuccessfulProduction2xx.push(entry);
      }
    } else {
      remoteNonProductionResponses.push(entry);
      if (entry.is2xx) {
        remoteSuccessfulNonProduction2xx.push(entry);
      }
    }
  }

  return {
    proxyGeneratedDenialResponses,
    ambiguousProxyResponses,
    remoteNonProductionResponses,
    remoteProductionResponses,
    remoteSuccessfulNonProduction2xx,
    remoteSuccessfulProduction2xx,
  };
}

/**
 * Shared telemetry builder used by BOTH Phase 1 (`phase1-probe.mjs`) and Phase 2 (`phase2-runner.mjs`).
 */
export function buildTelemetryMetrics({ routingController, proxy, browserSessionObserved }) {
  if (!browserSessionObserved || !routingController) {
    return createNotObservedMetrics("Browser session did not launch or routing controller was not initialized");
  }

  const raw = routingController.getRawCounts();
  const observed = routingController.getObservedEvents();
  const proxyHttpLog = proxy && typeof proxy.getHttpLog === "function" ? proxy.getHttpLog() : null;
  const proxyConnectLog = proxy && typeof proxy.getConnectLog === "function" ? proxy.getConnectLog() : null;

  const proxyObserved = Array.isArray(proxyHttpLog) && Array.isArray(proxyConnectLog);
  const proxyHasForwardingCodePath = Boolean(proxy?.hasForwardingCodePath);
  const proxyDeniedHttpCount = proxyObserved
    ? proxyHttpLog.filter((e) => e.decision === "DENIED_403").length
    : null;
  const proxyDeniedConnectCount = proxyObserved
    ? proxyConnectLog.filter((e) => e.decision === "DENIED_403").length
    : null;

  const proxyAllowedAny = proxyObserved
    ? proxyHttpLog.some((e) => e.decision !== "DENIED_403") ||
      proxyConnectLog.some((e) => e.decision !== "DENIED_403") ||
      proxyHasForwardingCodePath
    : false;

  const classified = classifyNonSyntheticResponses({
    nonSyntheticResponses: observed.nonSyntheticResponses,
    proxyHttpLog,
    proxyHasForwardingCodePath,
  });

  const hasAmbiguousProxyResponses = classified.ambiguousProxyResponses.length > 0;
  const combinedVerified = proxyObserved && !proxyAllowedAny && !hasAmbiguousProxyResponses;

  let unverifiedReason = "";
  if (!proxyObserved) {
    unverifiedReason = "Layer 2 proxy runtime logs unavailable; cannot infer zero remote egress";
  } else if (proxyAllowedAny) {
    unverifiedReason = "Layer 2 proxy reported non-DENIED_403 entry or forwarding capability";
  } else if (hasAmbiguousProxyResponses) {
    unverifiedReason =
      "Uncorroborated X-AUD35-Proxy response could not be reliably attributed to local proxy vs remote origin";
  }

  const makeRemoteMetric = (observedCount, baseScope) => {
    if (combinedVerified) {
      return createMetric(observedCount, "OBSERVED", baseScope);
    }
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
    observedNonProductionHttpResponseCount: makeRemoteMetric(
      classified.remoteNonProductionResponses.length,
      TELEMETRY_SCOPES.remoteNonProductionAllResponses
    ),
    observedProductionHttpResponseCount: makeRemoteMetric(
      classified.remoteProductionResponses.length,
      TELEMETRY_SCOPES.remoteProductionAllResponses
    ),
    successfulNonProductionHttpResponseCount: makeRemoteMetric(
      classified.remoteSuccessfulNonProduction2xx.length,
      TELEMETRY_SCOPES.remoteNonProduction2xx
    ),
    successfulProductionHttpResponseCount: makeRemoteMetric(
      classified.remoteSuccessfulProduction2xx.length,
      TELEMETRY_SCOPES.remoteProduction2xx
    ),
  };
}

/**
 * Standardized non-double-counting egress breakdown separating:
 * - Layer 1 synthetic fulfillments
 * - Layer 1 request aborts
 * - Layer 2 proxy HTTP & CONNECT denials (blocked outbound attempts)
 * - Remote-origin Non-Production & Production responses (disjoint sets)
 * - Remote-origin HTTP 2xx responses (Non-Production & Production)
 */
export function buildEgressBreakdown(metrics) {
  return {
    layer1SyntheticFulfilled: metrics?.syntheticFulfilledCount || null,
    layer1Aborted: metrics?.blockedRequestCount || null,
    layer2ProxyDeniedHttp: metrics?.proxyDeniedHttpCount || null,
    layer2ProxyDeniedConnect: metrics?.proxyDeniedConnectCount || null,
    remoteNonProductionResponses: metrics?.observedNonProductionHttpResponseCount || null,
    remoteProductionResponses: metrics?.observedProductionHttpResponseCount || null,
    remoteSuccessful2xxResponses: {
      nonProduction: metrics?.successfulNonProductionHttpResponseCount || null,
      production: metrics?.successfulProductionHttpResponseCount || null,
    },
  };
}

/**
 * Egress safety gate: requires
 * 1. observedNonProductionHttpResponseCount === 0 (OBSERVED)
 * 2. observedProductionHttpResponseCount === 0 (OBSERVED)
 * 3. postAttemptCount === 0 (OBSERVED)
 * 4. Valid Layer 2 proxy runtime observation
 * 5. Zero proxy forwarding code path (explicitly checked via options.proxyForwardingCodePath === false when provided)
 *
 * Remote 2xx/3xx/4xx/5xx responses, ambiguous proxy 403s, NOT OBSERVED, NOT VERIFIED,
 * and value: null all fail the gate.
 */
export function evaluateEgressSafetyGate(metrics, options = {}) {
  const noProxyForwardingPath = options.proxyForwardingCodePath === true ? false : true;

  if (!metrics) {
    return {
      passed: false,
      checks: {
        observedNonProductionZero: false,
        observedProductionZero: false,
        postAttemptZero: false,
        proxyLayerObserved: false,
        noProxyForwardingPath,
      },
    };
  }

  const nonProdObs = metrics.observedNonProductionHttpResponseCount;
  const prodObs = metrics.observedProductionHttpResponseCount;
  const post = metrics.postAttemptCount;
  const proxyHttp = metrics.proxyDeniedHttpCount;
  const proxyConnect = metrics.proxyDeniedConnectCount;

  const checks = {
    observedNonProductionZero: nonProdObs?.status === "OBSERVED" && nonProdObs.value === 0,
    observedProductionZero: prodObs?.status === "OBSERVED" && prodObs.value === 0,
    postAttemptZero: post?.status === "OBSERVED" && post.value === 0,
    proxyLayerObserved:
      proxyHttp?.status === "OBSERVED" &&
      typeof proxyHttp.value === "number" &&
      proxyConnect?.status === "OBSERVED" &&
      typeof proxyConnect.value === "number",
    noProxyForwardingPath,
  };

  return {
    passed: Object.values(checks).every(Boolean),
    checks,
  };
}
