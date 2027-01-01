import crypto from "node:crypto";
import http from "node:http";

/**
 * Layer 2 HTTP(S) defense: Local loopback-only deny-all proxy.
 *
 * Security invariants:
 * - Binds strictly to 127.0.0.1 (loopback only).
 * - Contains ZERO upstream proxy logic and ZERO outbound forwarding code paths.
 * - Immediately rejects every HTTP proxy request with 403 Forbidden + unique X-AUD35-Proxy-Request-Id.
 * - Immediately rejects every HTTPS CONNECT tunnel request with 403 Forbidden + unique X-AUD35-Proxy-Request-Id.
 * - Exposes explicit runtime lifecycle state (NOT_STARTED | STARTED | STOPPED | START_FAILED)
 *   and distinguishes `currentlyBoundLoopback` / `currentlyListening` from historical `lastBoundLoopback`.
 *
 * Note: This is an application-layer HTTP(S) proxy safeguard, NOT an OS-level
 * packet firewall.
 */
export const PROXY_STATES = {
  NOT_STARTED: "NOT_STARTED",
  STARTED: "STARTED",
  STOPPED: "STOPPED",
  START_FAILED: "START_FAILED",
  LOGS_UNAVAILABLE: "LOGS_UNAVAILABLE",
};

export function createDenyAllProxy(options = {}) {
  const host = "127.0.0.1";
  const requestedPort = Number.isInteger(options.port) ? options.port : 0;
  const instanceId = crypto.randomBytes(4).toString("hex");

  const httpLog = [];
  const connectLog = [];
  let server = null;
  let boundPort = null;
  let lastBoundPort = null;
  let state = PROXY_STATES.NOT_STARTED;
  let startError = null;
  let reqSeq = 0;
  let everStarted = false;
  let startCount = 0;
  let startedAt = null;
  let stoppedAt = null;
  let unexpectedClose = false;
  let stoppingIntentionally = false;
  const lifecycleTransitions = [];

  function nextRequestId(kind) {
    reqSeq += 1;
    return `aud35-${instanceId}-${kind}-${reqSeq}`;
  }

  function onRequest(req, res) {
    const requestId = nextRequestId("http");
    const entry = {
      requestId,
      timestamp: new Date().toISOString(),
      layer: "proxy",
      type: "HTTP",
      method: req.method || "UNKNOWN",
      url: req.url || "",
      host: req.headers?.host || "",
      decision: "DENIED_403",
    };
    httpLog.push(entry);

    res.writeHead(403, {
      "Content-Type": "text/plain; charset=utf-8",
      "Connection": "close",
      "X-AUD35-Proxy": "deny-all",
      "X-AUD35-Proxy-Request-Id": requestId,
    });
    res.end("AUD-35A Deny-All Proxy: HTTP request rejected (no upstream forwarding).\n");
  }

  function onConnect(req, clientSocket) {
    const requestId = nextRequestId("connect");
    const entry = {
      requestId,
      timestamp: new Date().toISOString(),
      layer: "proxy",
      type: "CONNECT",
      method: "CONNECT",
      authority: req.url || "",
      host: req.headers?.host || "",
      decision: "DENIED_403",
    };
    connectLog.push(entry);

    const response = [
      "HTTP/1.1 403 Forbidden",
      "Content-Type: text/plain; charset=utf-8",
      "Connection: close",
      "X-AUD35-Proxy: deny-all",
      `X-AUD35-Proxy-Request-Id: ${requestId}`,
      "",
      "AUD-35A Deny-All Proxy: HTTPS CONNECT rejected (no upstream forwarding).",
      "",
    ].join("\r\n");

    try {
      clientSocket.end(response);
    } catch (_) {
      clientSocket.destroy();
    }
  }

  async function start() {
    if (server && server.listening && state === PROXY_STATES.STARTED) return getAddress();

    const srv = http.createServer(onRequest);
    srv.on("connect", onConnect);
    server = srv;
    stoppingIntentionally = false;
    unexpectedClose = false;

    try {
      await new Promise((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(requestedPort, host, () => {
          srv.off("error", reject);
          const addr = srv.address();
          boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
          lastBoundPort = boundPort;
          state = PROXY_STATES.STARTED;
          startError = null;
          everStarted = true;
          startCount += 1;
          startedAt = new Date().toISOString();
          stoppedAt = null;
          lifecycleTransitions.push({
            state: PROXY_STATES.STARTED,
            port: boundPort,
            timestamp: startedAt,
          });
          srv.once("close", () => {
            if (!stoppingIntentionally && state === PROXY_STATES.STARTED) {
              state = PROXY_STATES.STOPPED;
              unexpectedClose = true;
              stoppedAt = new Date().toISOString();
              server = null;
              boundPort = null;
              lifecycleTransitions.push({
                state: PROXY_STATES.STOPPED,
                unexpected: true,
                timestamp: stoppedAt,
              });
            }
          });
          resolve();
        });
      });
    } catch (err) {
      state = PROXY_STATES.START_FAILED;
      startError = err?.message || String(err);
      server = null;
      boundPort = null;
      lifecycleTransitions.push({
        state: PROXY_STATES.START_FAILED,
        error: startError,
        timestamp: new Date().toISOString(),
      });
      throw err;
    }

    return getAddress();
  }

  async function stop() {
    if (!server) {
      if (state === PROXY_STATES.STARTED && everStarted) {
        state = PROXY_STATES.STOPPED;
        stoppedAt = new Date().toISOString();
        lifecycleTransitions.push({
          state: PROXY_STATES.STOPPED,
          timestamp: stoppedAt,
        });
      }
      return;
    }
    const srv = server;
    stoppingIntentionally = true;
    server = null;
    boundPort = null;
    await new Promise((resolve) => {
      srv.close(() => resolve());
      if (typeof srv.closeAllConnections === "function") {
        srv.closeAllConnections();
      }
    });
    stoppingIntentionally = false;
    if (everStarted) {
      state = PROXY_STATES.STOPPED;
      stoppedAt = new Date().toISOString();
      lifecycleTransitions.push({
        state: PROXY_STATES.STOPPED,
        timestamp: stoppedAt,
      });
    }
  }

  function getAddress() {
    if (!server || !server.listening || boundPort === null) {
      throw new Error("Deny-all proxy is not currently listening.");
    }
    return {
      host,
      port: boundPort,
      serverUrl: `http://${host}:${boundPort}`,
    };
  }

  function getState() {
    return state;
  }

  function getRuntimeSnapshot() {
    const currentlyListening = Boolean(server && server.listening && state === PROXY_STATES.STARTED);
    const currentlyBoundLoopback = Boolean(
      currentlyListening && host === "127.0.0.1" && Number.isInteger(boundPort) && boundPort > 0
    );
    const lastBoundLoopback = host === "127.0.0.1" && Number.isInteger(lastBoundPort) && lastBoundPort > 0;
    const currentPort = currentlyBoundLoopback ? boundPort : null;
    return {
      instanceId,
      state,
      host,
      port: currentPort,
      currentPort,
      lastBoundPort,
      currentlyListening,
      currentlyBoundLoopback,
      lastBoundLoopback,
      // Keep boundLoopback strictly equal to currentlyBoundLoopback — never infer active status from lastBoundPort
      boundLoopback: currentlyBoundLoopback,
      hasForwardingCodePath: false,
      startError,
      everStarted,
      startCount,
      startedAt,
      stoppedAt,
      unexpectedClose,
      lifecycleTransitions: lifecycleTransitions.map((t) => ({ ...t })),
    };
  }

  function getHttpLog() {
    return httpLog.map((e) => ({ ...e }));
  }

  function getConnectLog() {
    return connectLog.map((e) => ({ ...e }));
  }

  function resetLogs() {
    httpLog.length = 0;
    connectLog.length = 0;
  }

  return {
    start,
    stop,
    getAddress,
    getState,
    getRuntimeSnapshot,
    getHttpLog,
    getConnectLog,
    resetLogs,
    hasForwardingCodePath: false,
  };
}
