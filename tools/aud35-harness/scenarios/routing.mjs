const PRODUCTION_HOST = "cd.huemed-univ.edu.vn";
const PROXY_DENY_HEADER_VALUE = "deny-all";
const VALID_ACTIVE_OR_COMPLETED_PROXY_STATES = new Set(["STARTED", "STOPPED"]);

export const TELEMETRY_SCOPES = {
  playwrightRoute: "Playwright context.route() (BrowserContext interception; counts intercepted route events)",
  playwrightRouteAndEvents:
    "Playwright context.route() + BrowserContext request/response/requestfailed events (deduplicated per POST request object)",
  localDenyAllProxy:
    "Local loopback deny-all proxy (127.0.0.1, blocked outbound attempts at application-layer HTTP/CONNECT; never equated with remote egress; not an OS-level firewall)",
  remoteNonProductionAllResponses:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy 1-to-1 correlation (counts ALL non-synthetic, non-proxy-denial remote-origin HTTP(S) response events OUTSIDE exact Production host cd.huemed-univ.edu.vn, any status)",
  remoteProductionAllResponses:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy 1-to-1 correlation (counts ALL non-synthetic, non-proxy-denial remote-origin HTTP(S) response events TO exact Production host cd.huemed-univ.edu.vn, any status)",
  remoteNonProduction2xx:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy 1-to-1 correlation (counts non-synthetic, non-proxy-denial remote-origin HTTP 2xx [200 <= status < 300] response events OUTSIDE exact Production host cd.huemed-univ.edu.vn)",
  remoteProduction2xx:
    "Playwright BrowserContext response events + Layer 2 deny-all proxy 1-to-1 correlation (counts non-synthetic, non-proxy-denial remote-origin HTTP 2xx [200 <= status < 300] response events TO exact Production host cd.huemed-univ.edu.vn)",
};

export const INSTRUMENTATION_BOUNDARIES = {
  playwrightRoute:
    "Intercepts BrowserContext HTTP(S) requests via CDP Fetch before network egress; fulfills explicit GET allowlist from memory and aborts everything else (zero route.continue()).",
  playwrightContextEvents:
    "Observes BrowserContext request, response, and requestfailed events. Counts HTTP response events partitioned into mutually exclusive Non-Production vs Production sets (total remote responses = observedNonProduction + observedProduction; zero double-counting).",
  proxyDenialCorrelation:
    "Distinguishes local deny-all proxy HTTP 403 responses via strict one-to-one correlation: status === 403, X-AUD35-Proxy: deny-all, unique X-AUD35-Proxy-Request-Id matching a single unused Layer 2 proxy DENIED_403 HTTP log (method + URL match), and verified hasForwardingCodePath === false. Missing IDs, duplicate reuse, mismatches, or uncorroborated headers mark remote metrics NOT VERIFIED and fail the gate.",
  serviceWorkerInterception:
    "MV3 extension Service Workers remain enabled (serviceWorkers option is NOT blocked). Initiators are classified as page, service-worker, or unknown (never defaulted blindly to page). SW-originated fetches were empirically verified in Probe A/B; Page requests intercepted by a Page SW remain distinct and Layer 2 local deny-all proxy serves as the mandatory Chromium-process backstop.",
  localDenyAllProxy:
    "Loopback-only (127.0.0.1) HTTP(S) proxy rejecting all HTTP requests and CONNECT tunnels with 403 Forbidden (zero upstream forwarding code paths). Requires verified STARTED/STOPPED loopback runtime snapshot; empty log arrays alone do not prove proxy activity.",
  proxySelfProbe:
    "Independent loopback-only TCP probe verifying HTTP and CONNECT rejection against RFC 2606 .invalid hosts without Internet access.",
  egressSafetyGate:
    "Fail-closed gate requiring observedNonProductionHttpResponseCount === 0 (OBSERVED), observedProductionHttpResponseCount === 0 (OBSERVED), postAttemptCount === 0 (OBSERVED), valid Layer 2 proxy runtime observation, and explicit proxyForwardingCodePath === false. Missing metadata, NOT OBSERVED, NOT VERIFIED, or remote 2xx/3xx/4xx/5xx responses fail the gate.",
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
    proxySessionEvidence: {
      state: "NOT_OBSERVED",
      currentlyBoundLoopback: false,
      currentlyListening: false,
      lastBoundLoopback: false,
      proxyStartedAt: null,
      proxyStoppedAt: null,
      browserSessionStartedAt: null,
      browserSessionEndedAt: null,
      sessionCoverageVerified: false,
      reason: reason || "Browser session not observed",
    },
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

function proxyLogEntryMatchesResponse(responseEntry, logEntry) {
  if (!logEntry || logEntry.decision !== "DENIED_403" || logEntry.type !== "HTTP") {
    return false;
  }
  const resReqId = typeof responseEntry.proxyRequestId === "string" ? responseEntry.proxyRequestId.trim() : "";
  const logReqId = typeof logEntry.requestId === "string" ? logEntry.requestId.trim() : "";
  if (!resReqId || !logReqId || resReqId !== logReqId) {
    return false;
  }

  const resMethod = (responseEntry.method || "").toUpperCase();
  const logMethod = (logEntry.method || "").toUpperCase();
  if (!resMethod || !logMethod || resMethod !== logMethod) {
    return false;
  }

  let parsedResUrl = null;
  try {
    parsedResUrl = new URL(responseEntry.url);
  } catch (_) {
    return false;
  }

  if (logEntry.url === responseEntry.url) {
    return true;
  }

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
}

function parseIsoMs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Tracks the exact BrowserContext session interval and proxy listening checks
 * before launch and immediately after context closure (before proxy.stop()).
 */
export function createBrowserSessionTracker(proxy) {
  let browserSessionStartedAt = null;
  let browserSessionEndedAt = null;
  let proxyListeningAtStart = false;
  let proxyListeningAtEnd = false;
  let proxyStateAtStart = null;
  let proxyStateAtEnd = null;
  let contextClosed = false;
  let closureStatus = "UNKNOWN";
  let closeError = null;

  const readListeningState = () => {
    const snap = proxy && typeof proxy.getRuntimeSnapshot === "function" ? proxy.getRuntimeSnapshot() : null;
    const rawState = snap?.state ?? (proxy && typeof proxy.getState === "function" ? proxy.getState() : null);
    const listening = snap?.currentlyBoundLoopback === true && snap?.currentlyListening === true;
    return { rawState: typeof rawState === "string" ? rawState : null, listening };
  };

  return {
    markStart() {
      const st = readListeningState();
      browserSessionStartedAt = new Date().toISOString();
      proxyListeningAtStart = st.listening;
      proxyStateAtStart = st.rawState;
    },
    markEnd({ closed = false, closureStatus: rawStatus = null, closeError: rawError = null } = {}) {
      const st = readListeningState();
      browserSessionEndedAt = new Date().toISOString();
      proxyListeningAtEnd = st.listening;
      proxyStateAtEnd = st.rawState;
      const resolvedStatus =
        typeof rawStatus === "string" && rawStatus.trim()
          ? rawStatus.trim()
          : closed === true
            ? "CONTEXT_CLOSED"
            : "UNKNOWN";
      closureStatus = resolvedStatus;
      closeError = rawError !== null && rawError !== undefined ? String(rawError) : null;
      contextClosed =
        closed === true &&
        closureStatus !== "NO_CONTEXT_CREATED" &&
        closureStatus !== "CLOSE_FAILED";
    },
    getEvidence() {
      return {
        browserSessionStartedAt,
        browserSessionEndedAt,
        proxyListeningAtStart,
        proxyListeningAtEnd,
        proxyStateAtStart,
        proxyStateAtEnd,
        contextClosed,
        closureStatus,
        closeError,
      };
    },
  };
}

/**
 * Extracts strict proxy lifecycle + temporal browser-session proof without coercing missing
 * metadata to true/false or treating `lastBoundPort` as active listening state.
 */
export function inspectProxyRuntimeState(proxy, browserSession = null) {
  const browserSessionStartedAt =
    typeof (browserSession?.browserSessionStartedAt ?? browserSession?.startedAt) === "string"
      ? (browserSession.browserSessionStartedAt ?? browserSession.startedAt)
      : null;
  const browserSessionEndedAt =
    typeof (browserSession?.browserSessionEndedAt ?? browserSession?.endedAt) === "string"
      ? (browserSession.browserSessionEndedAt ?? browserSession.endedAt)
      : null;

  if (!proxy || typeof proxy !== "object") {
    return {
      proxyPresent: false,
      state: "LOGS_UNAVAILABLE",
      boundLoopback: false,
      currentlyBoundLoopback: false,
      currentlyListening: false,
      lastBoundLoopback: false,
      everStarted: false,
      startCount: 0,
      startedAt: null,
      stoppedAt: null,
      unexpectedClose: false,
      browserSessionStartedAt,
      browserSessionEndedAt,
      proxyLifecycleVerified: false,
      sessionCoverageVerified: false,
      temporalChecks: {
        hasBrowserInterval: false,
        proxyStartedBeforeSession: false,
        proxyStoppedAfterSession: false,
        listeningVerified: false,
      },
      forwardingStatus: "NOT_VERIFIED",
      hasForwardingCodePath: null,
      httpLog: null,
      connectLog: null,
      logsAvailable: false,
      startupVerified: false,
      reason: "Layer 2 proxy object unavailable",
    };
  }

  const snapshot = typeof proxy.getRuntimeSnapshot === "function" ? proxy.getRuntimeSnapshot() : null;
  const rawState = snapshot?.state ?? (typeof proxy.getState === "function" ? proxy.getState() : null);
  const state = typeof rawState === "string" ? rawState : "NOT_VERIFIED";

  // Strictly distinguish active loopback listener from historical lastBoundLoopback.
  // Never infer currentlyBoundLoopback from lastBoundPort.
  const currentlyListening = snapshot?.currentlyListening === true;
  const currentlyBoundLoopback = snapshot?.currentlyBoundLoopback === true;
  const lastBoundLoopback =
    typeof snapshot?.lastBoundLoopback === "boolean"
      ? snapshot.lastBoundLoopback
      : currentlyBoundLoopback;
  const boundLoopback = currentlyBoundLoopback;
  const unexpectedClose = snapshot?.unexpectedClose === true;

  const rawForwarding =
    typeof snapshot?.hasForwardingCodePath === "boolean"
      ? snapshot.hasForwardingCodePath
      : typeof proxy.hasForwardingCodePath === "boolean"
        ? proxy.hasForwardingCodePath
        : null;

  const forwardingStatus =
    rawForwarding === false ? "NO_FORWARDING" : rawForwarding === true ? "HAS_FORWARDING" : "NOT_VERIFIED";

  const httpLog = typeof proxy.getHttpLog === "function" ? proxy.getHttpLog() : null;
  const connectLog = typeof proxy.getConnectLog === "function" ? proxy.getConnectLog() : null;
  const logsAvailable = Array.isArray(httpLog) && Array.isArray(connectLog);
  const everStarted = snapshot?.everStarted === true;
  const startCount = Number.isInteger(snapshot?.startCount) ? snapshot.startCount : 0;
  const startedAt = typeof snapshot?.startedAt === "string" && snapshot.startedAt.length > 0 ? snapshot.startedAt : null;
  const stoppedAt = typeof snapshot?.stoppedAt === "string" && snapshot.stoppedAt.length > 0 ? snapshot.stoppedAt : null;

  const proxyStartedMs = parseIsoMs(startedAt);
  const proxyStoppedMs = parseIsoMs(stoppedAt);
  const browserStartedMs = parseIsoMs(browserSessionStartedAt);
  const browserEndedMs = parseIsoMs(browserSessionEndedAt);

  const proxyLifecycleVerified = everStarted && startCount >= 1 && proxyStartedMs !== null;
  const hasBrowserInterval =
    browserStartedMs !== null && browserEndedMs !== null && browserStartedMs <= browserEndedMs;
  const proxyStartedBeforeSession =
    proxyStartedMs !== null && browserStartedMs !== null && proxyStartedMs <= browserStartedMs;
  const proxyStoppedAfterSession =
    proxyStoppedMs !== null && browserEndedMs !== null && proxyStoppedMs >= browserEndedMs;
  const listeningAtStart = browserSession?.proxyListeningAtStart === true;
  const listeningAtEnd = browserSession?.proxyListeningAtEnd === true;
  const contextClosed = browserSession?.contextClosed === true;

  let activeListeningVerified = false;
  let startupVerified = false;
  let sessionCoverageVerified = false;
  let reason = null;

  if (state === "STARTED") {
    activeListeningVerified = currentlyBoundLoopback && currentlyListening;
    if (!proxyLifecycleVerified) {
      reason =
        `Layer 2 proxy lifecycle proof missing for state "STARTED" ` +
        `(everStarted=${everStarted}, startCount=${startCount}, startedAt=${Boolean(startedAt)})`;
    } else if (!activeListeningVerified) {
      reason =
        `Layer 2 proxy state is "STARTED" without active loopback listening proof ` +
        `(currentlyListening=${currentlyListening}, currentlyBoundLoopback=${currentlyBoundLoopback})`;
    } else if (unexpectedClose) {
      reason = "Layer 2 proxy reported unexpected close during session";
    } else {
      startupVerified = true;
      if (!hasBrowserInterval) {
        reason = "Missing or invalid browser session interval timestamps (browserSessionStartedAt/browserSessionEndedAt)";
      } else if (!proxyStartedBeforeSession) {
        reason = "Proxy startedAt is later than browserSessionStartedAt";
      } else if (!listeningAtStart || !listeningAtEnd) {
        reason = `Proxy was not confirmed listening across full browser session (atStart=${listeningAtStart}, atEnd=${listeningAtEnd})`;
      } else {
        sessionCoverageVerified = true;
      }
    }
  } else if (state === "STOPPED") {
    if (!proxyLifecycleVerified) {
      reason =
        `Layer 2 proxy lifecycle proof missing for state "STOPPED" ` +
        `(everStarted=${everStarted}, startCount=${startCount}, startedAt=${Boolean(startedAt)}); forged/unstarted state rejected`;
    } else if (!lastBoundLoopback) {
      reason = "Layer 2 proxy STOPPED without historical loopback binding proof (lastBoundLoopback=false)";
    } else if (currentlyBoundLoopback || currentlyListening) {
      reason = "Layer 2 proxy state is STOPPED yet reports active listener (inconsistent state)";
    } else if (unexpectedClose) {
      reason = "Layer 2 proxy closed unexpectedly before clean shutdown";
    } else if (!hasBrowserInterval) {
      reason = "Proxy STOPPED without valid completed browser session interval timestamps (NOT VERIFIED)";
    } else if (!contextClosed) {
      reason = "Proxy STOPPED without confirmed BrowserContext closure (contextClosed=false)";
    } else if (!proxyStartedBeforeSession) {
      reason = "Proxy startedAt is later than browserSessionStartedAt";
    } else if (proxyStoppedMs === null) {
      reason = "Proxy STOPPED is missing valid stoppedAt timestamp";
    } else if (proxyStoppedMs < browserStartedMs) {
      reason = "Proxy stopped BEFORE browser session started";
    } else if (!proxyStoppedAfterSession) {
      reason = "Proxy stopped MID browser session (before browserSessionEndedAt)";
    } else if (!listeningAtStart || !listeningAtEnd) {
      reason = `Proxy was not confirmed listening across full browser session (atStart=${listeningAtStart}, atEnd=${listeningAtEnd})`;
    } else {
      sessionCoverageVerified = true;
      startupVerified = true;
    }
  } else {
    reason = `Layer 2 proxy runtime state is "${state}" (currentlyBoundLoopback=${currentlyBoundLoopback}); empty logs cannot prove active proxy`;
  }

  if (!reason) {
    if (!logsAvailable) {
      reason = "Layer 2 proxy HTTP or CONNECT runtime logs unavailable";
    } else if (forwardingStatus === "NOT_VERIFIED") {
      reason = "Layer 2 proxy hasForwardingCodePath metadata missing (NOT VERIFIED)";
    } else if (forwardingStatus === "HAS_FORWARDING") {
      reason = "Layer 2 proxy reported forwarding code path capability";
    }
  }

  return {
    proxyPresent: true,
    state,
    boundLoopback,
    currentlyBoundLoopback,
    currentlyListening,
    lastBoundLoopback,
    everStarted,
    startCount,
    startedAt,
    stoppedAt,
    unexpectedClose,
    browserSessionStartedAt,
    browserSessionEndedAt,
    proxyLifecycleVerified,
    sessionCoverageVerified,
    temporalChecks: {
      hasBrowserInterval,
      proxyStartedBeforeSession,
      proxyStoppedAfterSession,
      listeningVerified: state === "STARTED" ? activeListeningVerified && listeningAtStart && listeningAtEnd : listeningAtStart && listeningAtEnd,
    },
    forwardingStatus,
    hasForwardingCodePath: rawForwarding,
    httpLog,
    connectLog,
    logsAvailable,
    startupVerified,
    reason,
  };
}

/**
 * Layer 1 HTTP(S) defense: Playwright context.route("**\/*", handler) with strict allowlist
 * plus empirical BrowserContext request/response/requestfailed telemetry observers.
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
    const proxyRequestId = readHeaderCaseInsensitive(rawHeaders, "x-aud35-proxy-request-id").trim();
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
      proxyRequestId: proxyRequestId || null,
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
 * Classifies non-synthetic BrowserContext responses with strict ONE-TO-ONE Layer 2 proxy correlation:
 * - Each proxy HTTP DENIED_403 log entry can corroborate AT MOST ONE response event.
 * - Requires status === 403, X-AUD35-Proxy: deny-all, non-empty X-AUD35-Proxy-Request-Id matching
 *   a unique unused proxyHttpLog entry (same requestId, method, and URL), and strict
 *   proxyHasForwardingCodePath === false.
 * - Duplicate requestIds in proxyHttpLog or reused IDs/missing IDs/mismatches go to
 *   ambiguousProxyResponses, forcing NOT VERIFIED and gate FAIL.
 */
export function classifyNonSyntheticResponses({ nonSyntheticResponses, proxyHttpLog, proxyHasForwardingCodePath }) {
  const proxyGeneratedDenialResponses = [];
  const ambiguousProxyResponses = [];
  const remoteNonProductionResponses = [];
  const remoteProductionResponses = [];
  const remoteSuccessfulNonProduction2xx = [];
  const remoteSuccessfulProduction2xx = [];

  const logs = Array.isArray(proxyHttpLog) ? proxyHttpLog : [];
  const usedProxyLogIndices = new Set();

  // Detect duplicate requestIds inside proxyHttpLog itself (compromised uniqueness)
  const requestIdCounts = new Map();
  for (const logEntry of logs) {
    const id = typeof logEntry?.requestId === "string" ? logEntry.requestId.trim() : "";
    if (id) {
      requestIdCounts.set(id, (requestIdCounts.get(id) || 0) + 1);
    }
  }

  for (const entry of nonSyntheticResponses || []) {
    const claimsProxyOrigin = Boolean(entry.hasProxyDenyHeader || entry.proxyRequestId);
    if (claimsProxyOrigin) {
      let matchedIndex = -1;
      const reqId = typeof entry.proxyRequestId === "string" ? entry.proxyRequestId.trim() : "";
      const idUniqueInProxyLog = Boolean(reqId) && requestIdCounts.get(reqId) === 1;

      if (
        entry.status === 403 &&
        entry.hasProxyDenyHeader === true &&
        idUniqueInProxyLog &&
        proxyHasForwardingCodePath === false
      ) {
        for (let i = 0; i < logs.length; i += 1) {
          if (usedProxyLogIndices.has(i)) continue;
          if (proxyLogEntryMatchesResponse(entry, logs[i])) {
            matchedIndex = i;
            break;
          }
        }
      }

      if (matchedIndex >= 0) {
        usedProxyLogIndices.add(matchedIndex);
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
 * Shared telemetry builder used by Phase 1, Phase 2, SW canary, and soak runners.
 */
export function buildTelemetryMetrics({
  routingController,
  proxy,
  browserSessionObserved,
  browserSession = null,
}) {
  if (!browserSessionObserved || !routingController) {
    return createNotObservedMetrics("Browser session did not launch or routing controller was not initialized");
  }

  const raw = routingController.getRawCounts();
  const observed = routingController.getObservedEvents();
  const proxyInfo = inspectProxyRuntimeState(proxy, browserSession);

  const proxyRuntimeObserved = proxyInfo.sessionCoverageVerified && proxyInfo.logsAvailable;
  const proxyDeniedHttpCount = proxyRuntimeObserved
    ? proxyInfo.httpLog.filter((e) => e.decision === "DENIED_403").length
    : null;
  const proxyDeniedConnectCount = proxyRuntimeObserved
    ? proxyInfo.connectLog.filter((e) => e.decision === "DENIED_403").length
    : null;

  const proxyAnomalousEntry = proxyRuntimeObserved
    ? proxyInfo.httpLog.some((e) => e.decision !== "DENIED_403") ||
      proxyInfo.connectLog.some((e) => e.decision !== "DENIED_403")
    : false;

  const classified = classifyNonSyntheticResponses({
    nonSyntheticResponses: observed.nonSyntheticResponses,
    proxyHttpLog: proxyRuntimeObserved ? proxyInfo.httpLog : null,
    proxyHasForwardingCodePath: proxyInfo.hasForwardingCodePath,
  });

  const hasAmbiguousProxyResponses = classified.ambiguousProxyResponses.length > 0;
  const combinedVerified =
    proxyRuntimeObserved &&
    proxyInfo.forwardingStatus === "NO_FORWARDING" &&
    !proxyAnomalousEntry &&
    !hasAmbiguousProxyResponses;

  let unverifiedReason = proxyInfo.reason || "";
  if (!unverifiedReason && proxyAnomalousEntry) {
    unverifiedReason = "Layer 2 proxy reported non-DENIED_403 anomalous entry";
  } else if (!unverifiedReason && hasAmbiguousProxyResponses) {
    unverifiedReason =
      "Uncorroborated or non-unique X-AUD35-Proxy response could not be attributed 1-to-1 to local proxy";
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
      proxyRuntimeObserved ? "OBSERVED" : "NOT OBSERVED",
      proxyRuntimeObserved
        ? TELEMETRY_SCOPES.localDenyAllProxy
        : `${TELEMETRY_SCOPES.localDenyAllProxy} (${proxyInfo.reason || "proxy runtime logs unavailable"})`
    ),
    proxyDeniedConnectCount: createMetric(
      proxyDeniedConnectCount,
      proxyRuntimeObserved ? "OBSERVED" : "NOT OBSERVED",
      proxyRuntimeObserved
        ? TELEMETRY_SCOPES.localDenyAllProxy
        : `${TELEMETRY_SCOPES.localDenyAllProxy} (${proxyInfo.reason || "proxy runtime logs unavailable"})`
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
    proxySessionEvidence: {
      state: proxyInfo.state,
      currentlyBoundLoopback: proxyInfo.currentlyBoundLoopback,
      currentlyListening: proxyInfo.currentlyListening,
      lastBoundLoopback: proxyInfo.lastBoundLoopback,
      proxyStartedAt: proxyInfo.startedAt,
      proxyStoppedAt: proxyInfo.stoppedAt,
      browserSessionStartedAt: proxyInfo.browserSessionStartedAt,
      browserSessionEndedAt: proxyInfo.browserSessionEndedAt,
      temporalChecks: proxyInfo.temporalChecks,
      sessionCoverageVerified: proxyInfo.sessionCoverageVerified,
      reason: proxyInfo.reason,
    },
  };
}

/**
 * Standardized non-double-counting egress breakdown.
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
 * FAIL-CLOSED Egress Safety Gate:
 * 1. observedNonProductionHttpResponseCount === 0 (OBSERVED)
 * 2. observedProductionHttpResponseCount === 0 (OBSERVED)
 * 3. postAttemptCount === 0 (OBSERVED)
 * 4. Valid Layer 2 proxy runtime observation (OBSERVED numeric HTTP & CONNECT denial counts)
 * 5. Explicit `options.proxyForwardingCodePath === false` (true, null, undefined, or omitted -> FAIL!)
 * 6. Verified proxy-to-browser-session temporal interval coverage (`proxySessionIntervalVerified === true`)
 */
export function evaluateEgressSafetyGate(metrics, options) {
  const noProxyForwardingPath = Boolean(options && options.proxyForwardingCodePath === false);

  if (!metrics) {
    return {
      passed: false,
      checks: {
        observedNonProductionZero: false,
        observedProductionZero: false,
        postAttemptZero: false,
        proxyLayerObserved: false,
        noProxyForwardingPath,
        proxySessionIntervalVerified: false,
      },
    };
  }

  const nonProdObs = metrics.observedNonProductionHttpResponseCount;
  const prodObs = metrics.observedProductionHttpResponseCount;
  const post = metrics.postAttemptCount;
  const proxyHttp = metrics.proxyDeniedHttpCount;
  const proxyConnect = metrics.proxyDeniedConnectCount;

  let proxySessionIntervalVerified = metrics.proxySessionEvidence?.sessionCoverageVerified === true;
  if (
    options &&
    (Object.prototype.hasOwnProperty.call(options, "proxy") ||
      Object.prototype.hasOwnProperty.call(options, "browserSession"))
  ) {
    const liveCheck = inspectProxyRuntimeState(options.proxy ?? null, options.browserSession ?? null);
    proxySessionIntervalVerified = proxySessionIntervalVerified && liveCheck.sessionCoverageVerified === true;
  }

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
    proxySessionIntervalVerified,
  };

  return {
    passed: Object.values(checks).every(Boolean),
    checks,
  };
}
