import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDenyAllProxy } from "./deny-all-proxy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function sendRawLoopbackRequest(host, port, rawPayload) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = net.createConnection({ host, port }, () => {
      socket.write(rawPayload);
    });
    socket.setTimeout(5000);
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("timeout", () => {
      socket.destroy();
      reject(new Error("Loopback proxy self-probe timed out"));
    });
    socket.on("error", (err) => reject(err));
    socket.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

function inspectProxySourceForForwarding() {
  const proxySrcPath = path.join(__dirname, "deny-all-proxy.mjs");
  const src = fs.readFileSync(proxySrcPath, "utf8");
  const forbiddenPatterns = [
    { name: "net.connect", rx: /\bnet\.connect\s*\(/ },
    { name: "net.createConnection", rx: /\bnet\.createConnection\s*\(/ },
    { name: "http.request", rx: /\bhttp\.request\s*\(/ },
    { name: "http.get", rx: /\bhttp\.get\s*\(/ },
    { name: "https.request", rx: /\bhttps\.request\s*\(/ },
    { name: "https.get", rx: /\bhttps\.get\s*\(/ },
    { name: "tls.connect", rx: /\btls\.connect\s*\(/ },
    { name: "fetch(", rx: /\bfetch\s*\(/ },
  ];
  const matches = forbiddenPatterns
    .filter((p) => p.rx.test(src))
    .map((p) => p.name);
  return {
    checkedFile: "proxy/deny-all-proxy.mjs",
    forwardingMatches: matches,
    noForwardingCodePath: matches.length === 0,
  };
}

/**
 * Automated Phase 1 proxy self-probe over loopback (127.0.0.1) only.
 * Uses RFC 2606 reserved `.invalid` hosts; generates zero external traffic.
 */
export async function runProxySelfProbe(existingProxy = null) {
  const ownsProxy = !existingProxy;
  const proxy = existingProxy || createDenyAllProxy();

  try {
    const addr = await proxy.start();
    const httpCountBefore = proxy.getHttpLog().length;
    const connectCountBefore = proxy.getConnectLog().length;

    // 1. Direct loopback HTTP proxy request to reserved .invalid host
    const httpRawResponse = await sendRawLoopbackRequest(
      addr.host,
      addr.port,
      [
        "GET http://probe-http.invalid/aud35-self-probe HTTP/1.1",
        "Host: probe-http.invalid",
        "Connection: close",
        "",
        "",
      ].join("\r\n")
    );
    const parseHeader = (rawRes, headerNameLower) => {
      const headerBlock = rawRes.split("\r\n\r\n")[0] || "";
      for (const line of headerBlock.split("\r\n").slice(1)) {
        const idx = line.indexOf(":");
        if (idx > 0 && line.slice(0, idx).trim().toLowerCase() === headerNameLower) {
          return line.slice(idx + 1).trim();
        }
      }
      return "";
    };

    const httpStatusLine = httpRawResponse.split("\r\n")[0] || "";
    const httpRejected = /^HTTP\/1\.[01]\s+403\b/.test(httpStatusLine);
    const httpProxyHeader = parseHeader(httpRawResponse, "x-aud35-proxy");
    const httpRequestIdHeader = parseHeader(httpRawResponse, "x-aud35-proxy-request-id");

    // 2. Direct loopback HTTPS CONNECT request to reserved .invalid host
    const connectRawResponse = await sendRawLoopbackRequest(
      addr.host,
      addr.port,
      [
        "CONNECT probe-connect.invalid:443 HTTP/1.1",
        "Host: probe-connect.invalid:443",
        "Proxy-Connection: close",
        "",
        "",
      ].join("\r\n")
    );
    const connectStatusLine = connectRawResponse.split("\r\n")[0] || "";
    const connectRejected = /^HTTP\/1\.[01]\s+403\b/.test(connectStatusLine);
    const connectProxyHeader = parseHeader(connectRawResponse, "x-aud35-proxy");
    const connectRequestIdHeader = parseHeader(connectRawResponse, "x-aud35-proxy-request-id");

    const httpEntries = proxy.getHttpLog().slice(httpCountBefore);
    const connectEntries = proxy.getConnectLog().slice(connectCountBefore);
    const runtimeSnapshot = typeof proxy.getRuntimeSnapshot === "function" ? proxy.getRuntimeSnapshot() : null;

    const httpLogged =
      httpEntries.length === 1 &&
      httpEntries[0].type === "HTTP" &&
      httpEntries[0].decision === "DENIED_403" &&
      Boolean(httpEntries[0].requestId) &&
      httpEntries[0].requestId === httpRequestIdHeader &&
      httpProxyHeader.toLowerCase() === "deny-all";

    const connectLogged =
      connectEntries.length === 1 &&
      connectEntries[0].type === "CONNECT" &&
      connectEntries[0].decision === "DENIED_403" &&
      Boolean(connectEntries[0].requestId) &&
      connectEntries[0].requestId === connectRequestIdHeader &&
      connectProxyHeader.toLowerCase() === "deny-all";

    const uniqueRequestIds =
      Boolean(httpRequestIdHeader) &&
      Boolean(connectRequestIdHeader) &&
      httpRequestIdHeader !== connectRequestIdHeader;

    const runtimeSnapshotValid =
      Boolean(runtimeSnapshot) &&
      runtimeSnapshot.state === "STARTED" &&
      runtimeSnapshot.currentlyListening === true &&
      runtimeSnapshot.currentlyBoundLoopback === true &&
      runtimeSnapshot.lastBoundLoopback === true &&
      runtimeSnapshot.boundLoopback === true &&
      runtimeSnapshot.hasForwardingCodePath === false &&
      runtimeSnapshot.everStarted === true &&
      Number.isInteger(runtimeSnapshot.startCount) &&
      runtimeSnapshot.startCount >= 1 &&
      typeof runtimeSnapshot.startedAt === "string" &&
      runtimeSnapshot.startedAt.length > 0;

    const sourceAudit = inspectProxySourceForForwarding();

    const httpProbeStatus = httpRejected && httpLogged ? "PASS" : "FAIL";
    const connectProbeStatus = connectRejected && connectLogged ? "PASS" : "FAIL";
    const overallStatus =
      httpProbeStatus === "PASS" &&
      connectProbeStatus === "PASS" &&
      uniqueRequestIds &&
      runtimeSnapshotValid &&
      sourceAudit.noForwardingCodePath
        ? "PASS"
        : "FAIL";

    return {
      timestamp: new Date().toISOString(),
      proxyAddress: addr.serverUrl,
      runtimeSnapshot,
      runtimeSnapshotValid,
      uniqueRequestIds,
      overallStatus,
      httpProbe: {
        status: httpProbeStatus,
        target: "http://probe-http.invalid/aud35-self-probe",
        statusLine: httpStatusLine,
        proxyHeader: httpProxyHeader,
        requestIdHeader: httpRequestIdHeader,
        rejectedWith403: httpRejected,
        loggedInHttpLog: httpLogged,
        entries: httpEntries,
      },
      connectProbe: {
        status: connectProbeStatus,
        target: "probe-connect.invalid:443",
        statusLine: connectStatusLine,
        proxyHeader: connectProxyHeader,
        requestIdHeader: connectRequestIdHeader,
        rejectedWith403: connectRejected,
        loggedInConnectLog: connectLogged,
        entries: connectEntries,
      },
      sourceAudit,
    };
  } finally {
    if (ownsProxy) {
      await proxy.stop();
    }
  }
}

// Allow standalone CLI execution: `npm run probe:proxy`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runProxySelfProbe();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.overallStatus === "PASS" ? 0 : 1);
}
