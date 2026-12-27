import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { createRequire } from "node:module";

const localRequire = createRequire(import.meta.url);
const terserRequire = createRequire(localRequire.resolve("terser/package.json"));
const acorn = terserRequire("acorn");

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src", "core", "ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");
const coreAst = acorn.parse(coreSrc, { ecmaVersion: 2024, sourceType: "script", ranges: true });

function extractConstFn(src, name) {
  let found = null;
  (function walk(node) {
    if (!node || typeof node !== "object" || found) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (
      node.type === "VariableDeclaration" &&
      node.kind === "const" &&
      node.declarations.length === 1 &&
      node.declarations[0].id?.type === "Identifier" &&
      node.declarations[0].id.name === name
    ) {
      found = src.slice(node.start, node.end);
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "start" || k === "end" || k === "range" || k === "loc") continue;
      walk(node[k]);
    }
  })(coreAst);
  assert.ok(found, `Missing const ${name} in src/core/ums-grade-helper.js`);
  return found;
}

function loadRequestHelpers(mockFetch) {
  const code = `
    ${extractConstFn(coreSrc, "fetchWithTimeout")}
    ${extractConstFn(coreSrc, "getUms")}
    ${extractConstFn(coreSrc, "postUms")}
    ${extractConstFn(coreSrc, "classifyHttpResponse")}
    ${extractConstFn(coreSrc, "extractUmsFormRows")}
    ${extractConstFn(coreSrc, "createMultiColSaveSession")}
    ${extractConstFn(coreSrc, "buildMarkInputPayload")}
    ({ fetchWithTimeout, getUms, postUms, classifyHttpResponse, extractUmsFormRows, createMultiColSaveSession, buildMarkInputPayload });
  `;
  return vm.runInNewContext(code, {
    fetch: mockFetch,
    AbortController,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    Math,
    Map,
    Set,
    JSON,
    String,
    Boolean,
    Number,
    Array,
  });
}

function makeFakeResponse({ status = 200, ok = status >= 200 && status < 300, url = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/", body = "" }) {
  return {
    status,
    ok,
    url,
    text: async () => body,
  };
}

test("AUD-32C.4: postUms() on SaveMiddleCoureMarkConfig/<id>/ preserves exact URL, method, credentials, headers, serialized body, 0 auto-retry, and response classification", async () => {
  const calls = [];
  const helpers = loadRequestHelpers(async (url, opts) => {
    calls.push({ url, opts });
    return makeFakeResponse({
      status: 200,
      url: "https://cd.huemed-univ.edu.vn" + url,
      body: JSON.stringify({ Code: 1, Msg: "OK" }),
    });
  });

  const fd = new URLSearchParams();
  for (let k = 1; k <= 5; k++) fd.set("hsDiemKT" + k, String(k === 1 ? 10 : k === 2 ? 20 : 0));
  const targetUrl = "/giangvien/Teaching/SaveMiddleCoureMarkConfig/2026-2027.1.DEMO01.001/";
  const res = await helpers.postUms(targetUrl, fd);

  assert.equal(calls.length, 1, "postUms must issue exactly 1 request (zero automatic retry)");
  assert.equal(calls[0].url, targetUrl);
  assert.equal(calls[0].opts.method, "POST");
  assert.equal(calls[0].opts.credentials, "include");
  assert.equal(calls[0].opts.headers["Content-Type"], "application/x-www-form-urlencoded; charset=UTF-8");
  assert.equal(calls[0].opts.headers["X-Requested-With"], "XMLHttpRequest");
  assert.equal(calls[0].opts.body, "hsDiemKT1=10&hsDiemKT2=20&hsDiemKT3=0&hsDiemKT4=0&hsDiemKT5=0");
  assert.ok(calls[0].opts.signal, "AbortController signal must be attached for timeout enforcement");
  assert.equal(res.chk.ok, true);
  assert.equal(res.chk.kind, "ok");
  assert.deepEqual(res.chk.data, { Code: 1, Msg: "OK" });
});

test("AUD-32C.4: postUms() on MiddleCourseMarkInput/ preserves exact URL, headers, credentials, body, and never marks success without Code === 1", async () => {
  const scenarios = [
    { name: "Code=1 success", status: 200, body: '{"Code":1,"Msg":"Saved"}', expectedOk: true, expectedKind: "ok" },
    { name: "Code=0 business error", status: 200, body: '{"Code":0,"Msg":"Cột điểm bị khóa"}', expectedOk: false, expectedKind: "business_error" },
    { name: "Missing Code schema", status: 200, body: '{"status":"ok"}', expectedOk: false, expectedKind: "invalid_schema" },
    { name: "Non-JSON HTML body", status: 200, body: "<html>Server notice</html>", expectedOk: false, expectedKind: "json_parse_error" },
    { name: "HTTP 403 error", status: 403, body: "Forbidden", expectedOk: false, expectedKind: "http_4xx" },
    { name: "HTTP 500 error", status: 500, body: "Internal Server Error", expectedOk: false, expectedKind: "http_5xx" },
    {
      name: "Session expired redirect URL",
      status: 200,
      url: "https://cd.huemed-univ.edu.vn/Account/Login?ReturnUrl=%2Fgiangvien",
      body: "<html>Login</html>",
      expectedOk: false,
      expectedKind: "session_expired",
    },
    {
      name: "Session expired HTML login form",
      status: 200,
      body: '<form action="/Account/Login"><input name="UserName"><input name="Password"></form>',
      expectedOk: false,
      expectedKind: "session_expired",
    },
  ];

  for (const sc of scenarios) {
    const calls = [];
    const helpers = loadRequestHelpers(async (url, opts) => {
      calls.push({ url, opts });
      return makeFakeResponse({
        status: sc.status,
        url: sc.url || "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/",
        body: sc.body,
      });
    });

    const fd = new URLSearchParams();
    fd.append("__RequestVerificationToken", "SYNTHETIC_TOKEN_ONLY");
    fd.append("lophocphan", "2026-2027.1.DEMO01.001");
    fd.append("cotdiem", "DiemKT1");
    fd.append("sinhvien[]", "SV000001");
    fd.append("diem[]", "8.5");

    const r = await helpers.postUms("/giangvien/Teaching/MiddleCourseMarkInput/", fd);
    assert.equal(calls.length, 1, `[${sc.name}] must never auto-retry POST`);
    assert.equal(calls[0].url, "/giangvien/Teaching/MiddleCourseMarkInput/");
    assert.equal(calls[0].opts.method, "POST");
    assert.equal(calls[0].opts.credentials, "include");
    assert.equal(calls[0].opts.headers["Content-Type"], "application/x-www-form-urlencoded; charset=UTF-8");
    assert.equal(calls[0].opts.headers["X-Requested-With"], "XMLHttpRequest");
    assert.equal(
      calls[0].opts.body,
      "__RequestVerificationToken=SYNTHETIC_TOKEN_ONLY&lophocphan=2026-2027.1.DEMO01.001&cotdiem=DiemKT1&sinhvien%5B%5D=SV000001&diem%5B%5D=8.5"
    );
    assert.equal(r.chk.ok, sc.expectedOk, `[${sc.name}] ok mismatch`);
    assert.equal(r.chk.kind, sc.expectedKind, `[${sc.name}] kind mismatch`);
  }
});

test("AUD-32C.4: getUms() enforces credentials:'include', classifies session-expired/HTTP errors, and throws without retrying", async () => {
  const calls = [];
  const helpersOk = loadRequestHelpers(async (url, opts) => {
    calls.push({ url, opts });
    return makeFakeResponse({ status: 200, url: "https://cd.huemed-univ.edu.vn" + url, body: "<form id='formDiemQTHT'></form>" });
  });
  const okRes = await helpersOk.getUms("/giangvien/Course/Details/2026-2027.1.DEMO01.001/");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.credentials, "include");
  assert.equal(calls[0].opts.method, undefined);
  assert.equal(okRes.chk.ok, true);

  // Session expired on GET must throw
  let expiredCalls = 0;
  const helpersExpired = loadRequestHelpers(async () => {
    expiredCalls++;
    return makeFakeResponse({
      status: 200,
      url: "https://cd.huemed-univ.edu.vn/Account/Login",
      body: "<form action='/Account/Login'></form>",
    });
  });
  await assert.rejects(() => helpersExpired.getUms("/giangvien/Course/Details/DEMO/"), /Hết phiên đăng nhập UMS/);
  assert.equal(expiredCalls, 1, "getUms must not retry on session_expired");

  // HTTP 502 on GET must throw
  let errCalls = 0;
  const helpers502 = loadRequestHelpers(async () => {
    errCalls++;
    return makeFakeResponse({ status: 502, body: "Bad Gateway" });
  });
  await assert.rejects(() => helpers502.getUms("/giangvien/Teaching/MiddleCourseMarkInput/DEMO/?col=DiemKT1"), /HTTP 502/);
  assert.equal(errCalls, 1, "getUms must not retry on HTTP 502");
});

test("AUD-32C.4: timeout and network errors produce classified errors, abort request, zero auto-retry, and transition multi-col save session to 'unknown'", async () => {
  // Network error on POST
  let netCalls = 0;
  const helpersNet = loadRequestHelpers(async () => {
    netCalls++;
    throw new TypeError("Failed to fetch");
  });
  const session = helpersNet.createMultiColSaveSession("fp-demo", ["DiemKT1", "DiemKT2"]);
  let caughtNet = null;
  try {
    await helpersNet.postUms("/giangvien/Teaching/MiddleCourseMarkInput/", new URLSearchParams({ lophocphan: "DEMO" }));
  } catch (e) {
    caughtNet = e;
    if (e && e.isNetworkOrTimeout) session.setState("DiemKT1", "unknown", e.message);
  }
  assert.equal(netCalls, 1, "Network failure must not auto-retry POST");
  assert.ok(caughtNet);
  assert.equal(caughtNet.kind, "network_error");
  assert.equal(caughtNet.isNetworkOrTimeout, true);
  assert.equal(session.getState("DiemKT1"), "unknown");
  assert.equal(session.hasUnknown(), true);
  assert.equal(session.allSucceeded(), false);
  assert.deepEqual(Array.from(session.getRunnableCols()), ["DiemKT2"], "Unknown column must NOT be auto-retried");

  // Timeout via fetchWithTimeout with short timeoutMs (verifying AbortController abort + kind='timeout')
  let aborted = false;
  let toCalls = 0;
  const helpersTo = loadRequestHelpers(async (_url, opts) => {
    toCalls++;
    return new Promise((_resolve, reject) => {
      if (opts && opts.signal) {
        opts.signal.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      }
    });
  });
  let caughtTo = null;
  try {
    await helpersTo.fetchWithTimeout(
      "/giangvien/Teaching/MiddleCourseMarkInput/",
      { method: "POST", credentials: "include", body: "a=1" },
      30,
      true
    );
  } catch (e) {
    caughtTo = e;
  }
  assert.equal(toCalls, 1, "Timeout must not auto-retry");
  assert.equal(aborted, true, "Timeout must abort AbortController signal");
  assert.ok(caughtTo);
  assert.equal(caughtTo.kind, "timeout");
  assert.equal(caughtTo.isTimeout, true);
  assert.equal(caughtTo.isNetworkOrTimeout, true);

  // Confirm 20000ms default timeout is wired in both getUms and postUms
  assert.ok(coreSrc.includes('fetchWithTimeout(url, { credentials: "include" }, 20000, false)'));
  assert.ok(coreSrc.includes("20000,\n      true\n    );"));
});

test("AUD-32C.3: qs/qsa are globally scoped before mkSemesterSwitcher, and THEME_CSS includes .tdy-b-ok and .tdy-b-warn", () => {
  const qsIdx = coreSrc.indexOf("const qs = (s, p = document) => p.querySelector(s);");
  const qsaIdx = coreSrc.indexOf("const qsa = (s, p = document) => [...p.querySelectorAll(s)];");
  const swIdx = coreSrc.indexOf("const mkSemesterSwitcher = () => {");
  assert.ok(qsIdx > 0 && qsaIdx > 0 && swIdx > 0, "Expected qs, qsa, and mkSemesterSwitcher definitions");
  assert.ok(qsIdx < swIdx && qsaIdx < swIdx, "qs and qsa must be defined before mkSemesterSwitcher to avoid ReferenceError");

  // Verify both CourseList and OTHER PAGES paths invoke mkSemesterSwitcher
  const swCalls = coreSrc.match(/mkSemesterSwitcher\(\)/g) || [];
  assert.equal(swCalls.length, 2, "mkSemesterSwitcher() must be wired on both CourseList and OTHER PAGES");

  // Verify THEME_CSS expands .tdy-b-ok and .tdy-b-warn cleanly
  const themeLine = coreSrc.split("\n").find((l) => l.includes("const THEME_CSS ="));
  assert.ok(themeLine, "Missing THEME_CSS");
  const expanded = themeLine
    .replace(/__TDY_ENABLE_MARK_VIEW__/g, "true")
    .replace(/^.*const THEME_CSS = /, "");
  const css = vm.runInNewContext(expanded, { O: "#tdy-nhapdiem-overlay" });
  assert.ok(css.includes("#tdy-nhapdiem-overlay .tdy-b-ok{"), "Missing .tdy-b-ok rule in expanded THEME_CSS");
  assert.ok(css.includes("#tdy-nhapdiem-overlay .tdy-b-warn{"), "Missing .tdy-b-warn rule in expanded THEME_CSS");
  assert.ok(css.includes("#ecfdf5") && css.includes("#fffbeb"), "Missing expected ok/warn palette colors");
});
