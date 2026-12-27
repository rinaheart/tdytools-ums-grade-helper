const PRODUCTION_HOST = "cd.huemed-univ.edu.vn";

export const TELEMETRY_SCOPES = {
  playwrightRoute: "Playwright context.route()",
  playwrightRouteAndEvents: "Playwright context.route() + context request/response/requestfailed events",
  localDenyAllProxy: "Local loopback deny-all proxy (127.0.0.1, application-layer HTTP/CONNECT only; not an OS-level firewall)",
  combinedNetwork:
    "Playwright context.route() + context response events + local loopback deny-all proxy (application-layer HTTP(S) only; does not observe OS-level raw sockets or non-proxy traffic)",
};

export const INSTRUMENTATION_BOUNDARIES = {
  playwrightRoute:
    "Intercepts browser-context HTTP(S) requests via CDP Fetch before network egress; fulfills explicit GET allowlist from memory and aborts everything else (no route.continue()).",
  playwrightContextEvents:
    "Observes BrowserContext request, response, and requestfailed events to verify empirically whether any non-synthetic HTTP(S) response succeeded.",
  localDenyAllProxy:
    "Loopback-only (127.0.0.1) HTTP(S) proxy rejecting all HTTP requests and CONNECT tunnels with 403 Forbidden (zero upstream forwarding code paths).",
  proxySelfProbe:
    "Independent loopback-only TCP probe verifying HTTP and CONNECT rejection against RFC 2606 .invalid hosts without Internet access.",
  limitations:
    "Application-layer instrumentation only. Neither Playwright routing nor the loopback proxy is an OS-level packet firewall, and they cannot prove zero OS-level non-HTTP/non-proxy packets.",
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
    successfulExternalHttpRequests: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.combinedNetwork}${suffix}`),
    successfulProductionRequests: createMetric(null, "NOT OBSERVED", `${TELEMETRY_SCOPES.combinedNetwork}${suffix}`),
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

function isProductionHostUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.toLowerCase() === PRODUCTION_HOST;
  } catch (_) {
    return false;
  }
}

/**
 * Layer 1 HTTP(S) defense: Playwright context.route("**\/*", handler) with strict allowlist
 * plus empirical BrowserContext request/response/requestfailed telemetry observers.
 *
 * Rules:
 * - Registered on BrowserContext BEFORE any page creation or navigation.
 * - Explicit GET URL allowlist fulfilled strictly from in-memory fixtures.
 * - ZERO route.continue() branch anywhere.
 * - Any POST attempt is immediately aborted, recorded, and triggers onPostDetected().
 * - Every non-allowlisted URL (including https://blocked.invalid/ and any subresource)
 *   is immediately aborted via route.abort("blockedbyclient").
 * - Never hardcodes 0 for external/production egress; computes counts from observed
 *   response events and proxy logs within declared instrumentation scope.
 */
export async function attachStrictRouteIsolation(context, options) {
  const { scenarioLabel, allowlist, onPostDetected } = options;

  const routeLog = [];
  const postAttempts = [];
  const observedEvents = {
    requests: [],
    syntheticResponses: [],
    externalResponses: [],
    productionResponses: [],
    failedRequests: [],
  };

  // Track exact Playwright Request instances fulfilled strictly from in-memory fixtures
  const syntheticFulfilledRequests = new WeakSet();
  const seenPostRequests = new WeakSet();

  context.on("request", (req) => {
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const timestamp = new Date().toISOString();
    observedEvents.requests.push({
      timestamp,
      method,
      url,
      resourceType: req.resourceType(),
    });
    if (method === "POST" && !seenPostRequests.has(req)) {
      seenPostRequests.add(req);
      postAttempts.push({
        timestamp,
        layer: "playwright-event",
        scenario: scenarioLabel,
        method,
        url,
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
    const timestamp = new Date().toISOString();

    if (!isHttpOrHttpsUrl(url)) {
      return;
    }

    const headers = res.headers();
    const isSyntheticFulfill =
      syntheticFulfilledRequests.has(req) && Boolean(headers["x-aud35-fixture"]);

    if (isSyntheticFulfill) {
      observedEvents.syntheticResponses.push({
        timestamp,
        method,
        url,
        status,
        fixtureHeader: headers["x-aud35-fixture"],
      });
      return;
    }

    // Any non-synthetic HTTP(S) response observed on the BrowserContext is recorded as external egress
    const entry = {
      timestamp,
      method,
      url,
      status,
      resourceType: req.resourceType(),
    };
    observedEvents.externalResponses.push(entry);
    if (isProductionHostUrl(url)) {
      observedEvents.productionResponses.push(entry);
    }
  });

  context.on("requestfailed", (req) => {
    observedEvents.failedRequests.push({
      timestamp: new Date().toISOString(),
      method: (req.method() || "GET").toUpperCase(),
      url: req.url(),
      resourceType: req.resourceType(),
      failureText: req.failure()?.errorText || "unknown",
    });
  });

  await context.route("**/*", async (route) => {
    const req = route.request();
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const resourceType = req.resourceType();
    const timestamp = new Date().toISOString();

    // Hard 0-POST policy: never allow POST, halt and flag immediately.
    if (method === "POST") {
      const entry = {
        timestamp,
        layer: "playwright-route",
        scenario: scenarioLabel,
        method,
        url,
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
      syntheticResponses: observedEvents.syntheticResponses.map((e) => ({ ...e })),
      externalResponses: observedEvents.externalResponses.map((e) => ({ ...e })),
      productionResponses: observedEvents.productionResponses.map((e) => ({ ...e })),
      failedRequests: observedEvents.failedRequests.map((e) => ({ ...e })),
    }),
    getRawCounts: () => ({
      totalIntercepted: routeLog.length,
      syntheticFulfilledCount: routeLog.filter((e) => e.decision === "FULFILLED").length,
      blockedRequestCount: routeLog.filter(
        (e) => e.decision === "ABORTED" || e.decision === "POST_BLOCKED"
      ).length,
      postAttemptCount: postAttempts.length,
      observedExternalResponseCount: observedEvents.externalResponses.length,
      observedProductionResponseCount: observedEvents.productionResponses.length,
    }),
  };
}

/**
 * Shared telemetry builder used by BOTH Phase 1 (`phase1-probe.mjs`) and Phase 2 (`phase2-runner.mjs`).
 *
 * Guarantees:
 * - Never returns hardcoded 0 when browser/routing instrumentation was not active.
 * - Explicitly separates synthetic fulfillments, Playwright aborts, POST attempts,
 *   proxy HTTP/CONNECT denials, and observed external/Production HTTP(S) responses.
 * - Flags NOT VERIFIED if proxy unexpectedly reports any non-DENIED_403 entry or forwarding path.
 */
export function buildTelemetryMetrics({ routingController, proxy, browserSessionObserved }) {
  if (!browserSessionObserved || !routingController) {
    return createNotObservedMetrics("Browser session did not launch or routing controller was not initialized");
  }

  const raw = routingController.getRawCounts();
  const proxyHttpLog = proxy ? proxy.getHttpLog() : null;
  const proxyConnectLog = proxy ? proxy.getConnectLog() : null;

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

  const externalStatus = !proxyObserved || proxyAllowedAny ? "NOT VERIFIED" : "OBSERVED";
  const externalValue = externalStatus === "OBSERVED" ? raw.observedExternalResponseCount : null;
  const productionValue = externalStatus === "OBSERVED" ? raw.observedProductionResponseCount : null;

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
      TELEMETRY_SCOPES.localDenyAllProxy
    ),
    proxyDeniedConnectCount: createMetric(
      proxyDeniedConnectCount,
      proxyObserved ? "OBSERVED" : "NOT OBSERVED",
      TELEMETRY_SCOPES.localDenyAllProxy
    ),
    successfulExternalHttpRequests: createMetric(
      externalValue,
      externalStatus,
      TELEMETRY_SCOPES.combinedNetwork
    ),
    successfulProductionRequests: createMetric(
      productionValue,
      externalStatus,
      TELEMETRY_SCOPES.combinedNetwork
    ),
  };
}
