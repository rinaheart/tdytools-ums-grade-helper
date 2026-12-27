import http from "node:http";

/**
 * Layer 2 HTTP(S) defense: Local loopback-only deny-all proxy.
 *
 * Security invariants:
 * - Binds strictly to 127.0.0.1 (loopback only).
 * - Contains ZERO upstream proxy logic and ZERO outbound forwarding code paths.
 * - Immediately rejects every HTTP proxy request with 403 Forbidden.
 * - Immediately rejects every HTTPS CONNECT tunnel request with 403 Forbidden.
 * - Separates HTTP and CONNECT audit logs; never silently allows any request.
 *
 * Note: This is an application-layer HTTP(S) proxy safeguard, NOT an OS-level
 * packet firewall.
 */
export function createDenyAllProxy(options = {}) {
  const host = "127.0.0.1";
  const requestedPort = Number.isInteger(options.port) ? options.port : 0;

  const httpLog = [];
  const connectLog = [];
  let server = null;
  let boundPort = null;

  function onRequest(req, res) {
    const entry = {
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
    });
    res.end("AUD-35A Deny-All Proxy: HTTP request rejected (no upstream forwarding).\n");
  }

  function onConnect(req, clientSocket) {
    const entry = {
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
    if (server) return getAddress();

    server = http.createServer(onRequest);
    server.on("connect", onConnect);

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(requestedPort, host, () => {
        server.off("error", reject);
        const addr = server.address();
        boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
        resolve();
      });
    });

    return getAddress();
  }

  async function stop() {
    if (!server) return;
    const srv = server;
    server = null;
    boundPort = null;
    await new Promise((resolve) => {
      srv.close(() => resolve());
      if (typeof srv.closeAllConnections === "function") {
        srv.closeAllConnections();
      }
    });
  }

  function getAddress() {
    if (boundPort === null) {
      throw new Error("Deny-all proxy has not been started.");
    }
    return {
      host,
      port: boundPort,
      serverUrl: `http://${host}:${boundPort}`,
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
    getHttpLog,
    getConnectLog,
    resetLogs,
    hasForwardingCodePath: false,
  };
}
