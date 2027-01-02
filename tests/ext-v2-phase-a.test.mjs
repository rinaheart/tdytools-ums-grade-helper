import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ALLOWED_ORIGIN,
  ERROR_CODES,
  MESSAGE_TYPES,
  PROTOCOL,
  PROTOCOL_VERSION,
  createMessage,
  createResponse,
  detectUmsPageHint,
  isAllowedOrigin,
  validateIncomingMessage,
} from "../packages/core/protocol/messages.js";
import { createRouter } from "../src/extension-v2/background/sw.js";
import { createPanelController } from "../src/extension-v2/sidepanel/app.js";

const EXT_ID = "test-ext-id-v2";
const UMS_URL = `${ALLOWED_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/2026.1.DEMO/`;

function makeMockChrome({ tab, tabsQueryImpl, executeScriptImpl, sendMessageImpl } = {}) {
  const calls = [];
  return {
    calls,
    runtime: {
      id: EXT_ID,
      sendMessage: async (msg) => {
        calls.push(["runtime.sendMessage", msg]);
      },
    },
    sidePanel: {
      open: (opts) => {
        calls.push(["sidePanel.open", opts]);
        return Promise.resolve();
      },
    },
    tabs: {
      query: async () => (tabsQueryImpl ? tabsQueryImpl() : tab ? [tab] : []),
      sendMessage: async (tabId, msg) => {
        calls.push(["tabs.sendMessage", tabId, msg]);
        if (sendMessageImpl) return sendMessageImpl(tabId, msg);
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: true,
          data: {
            pageType: "MiddleCourseMarkInput",
            origin: ALLOWED_ORIGIN,
            path: "/giangvien/Teaching/MiddleCourseMarkInput/2026.1.DEMO/",
            title: "Demo",
            rowCount: 15,
            students: [],
            columns: [],
            domDuplicates: [],
            extractedAt: 1,
          },
        });
      },
    },
    scripting: {
      executeScript: async (args) => {
        calls.push(["scripting.executeScript", args]);
        if (executeScriptImpl) return executeScriptImpl(args);
        return [];
      },
    },
  };
}

test("ext-v2 protocol: origin check, page hint, sensitive keys across payload/data/error, and forbidContentTab", () => {
  assert.equal(isAllowedOrigin(UMS_URL), true);
  assert.equal(isAllowedOrigin(`${ALLOWED_ORIGIN}.evil.example/`), false);
  assert.equal(isAllowedOrigin("http://cd.huemed-univ.edu.vn/"), false);
  assert.equal(isAllowedOrigin("not-a-url"), false);
  assert.equal(isAllowedOrigin(""), false);

  assert.equal(detectUmsPageHint("/giangvien/Teaching/CourseList"), "CourseList");
  assert.equal(detectUmsPageHint("/giangvien/Teaching/MiddleCourseMark/123"), "MiddleCourseMark");
  assert.equal(detectUmsPageHint("/giangvien/Teaching/MiddleCourseMarkInput/123"), "MiddleCourseMarkInput");
  assert.equal(detectUmsPageHint("/giangvien/Account/Login"), "Unsupported");

  const valid = createMessage(MESSAGE_TYPES.PING_CONTEXT);
  assert.equal(validateIncomingMessage(valid, { id: EXT_ID }, EXT_ID).ok, true);
  assert.equal(validateIncomingMessage(valid, { id: "other-ext" }, EXT_ID).error.code, ERROR_CODES.UNAUTHORIZED_SENDER);
  assert.equal(
    validateIncomingMessage({ ...valid, version: 2 }, { id: EXT_ID }, EXT_ID).error.code,
    ERROR_CODES.PROTOCOL_MISMATCH
  );
  assert.equal(
    validateIncomingMessage({ ...valid, protocol: "other" }, { id: EXT_ID }, EXT_ID).error.code,
    ERROR_CODES.PROTOCOL_MISMATCH
  );
  assert.equal(
    validateIncomingMessage({ ...valid, type: "EXEC_SCRIPT" }, { id: EXT_ID }, EXT_ID).error.code,
    ERROR_CODES.PROTOCOL_MISMATCH
  );
  const leakedPayload = createMessage(MESSAGE_TYPES.PING_CONTEXT, { nested: { __RequestVerificationToken: "x" } });
  assert.equal(validateIncomingMessage(leakedPayload, { id: EXT_ID }, EXT_ID).error.code, ERROR_CODES.UNAUTHORIZED_SENDER);

  const leakedData = createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, "cid-1", {
    ok: true,
    data: { pageType: "CourseList", nested: { cookie: "secret" } },
  });
  assert.equal(
    validateIncomingMessage(leakedData, { id: EXT_ID, tab: { id: 9 }, url: UMS_URL }, EXT_ID, {
      requireContentTab: true,
      expectedTabId: 9,
    }).error.code,
    ERROR_CODES.UNAUTHORIZED_SENDER
  );
  const leakedHtmlData = createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, "cid-2", {
    ok: true,
    data: { rawHtml: "<form></form>" },
  });
  assert.equal(validateIncomingMessage(leakedHtmlData, { id: EXT_ID }, EXT_ID).error.code, ERROR_CODES.UNAUTHORIZED_SENDER);

  const leakedError = createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, "cid-3", {
    ok: false,
    error: { code: "X", message: "m", authorization: "bearer" },
  });
  assert.equal(validateIncomingMessage(leakedError, { id: EXT_ID }, EXT_ID).error.code, ERROR_CODES.UNAUTHORIZED_SENDER);

  assert.equal(
    validateIncomingMessage(valid, { id: EXT_ID, tab: { id: 9 }, url: UMS_URL }, EXT_ID, { forbidContentTab: true }).error
      .code,
    ERROR_CODES.UNAUTHORIZED_SENDER
  );
  assert.equal(
    validateIncomingMessage(valid, { id: EXT_ID, tab: { id: 9 }, url: "https://example.com/" }, EXT_ID, {
      requireContentTab: true,
      expectedTabId: 9,
    }).error.code,
    ERROR_CODES.ORIGIN_NOT_ALLOWED
  );
  assert.equal(
    validateIncomingMessage(valid, { id: EXT_ID, tab: { id: 8 }, url: UMS_URL }, EXT_ID, {
      requireContentTab: true,
      expectedTabId: 9,
    }).error.code,
    ERROR_CODES.UNAUTHORIZED_SENDER
  );
});

test("ext-v2 sw router: synchronous sidePanel.open, tab lifecycle events, sender blocking, error catching, and CLEAR_SESSION_ACK", async () => {
  const chromeApi = makeMockChrome({ tab: { id: 7, url: UMS_URL } });
  const router = createRouter(chromeApi);

  // Must invoke sidePanel.open synchronously inside the click handler (before microtasks).
  router.handleActionClick({ id: 7 });
  assert.deepEqual(chromeApi.calls[0], ["sidePanel.open", { tabId: 7 }]);

  router.handleTabRemoved(7);
  assert.equal(chromeApi.calls[1][1].type, MESSAGE_TYPES.TAB_CONTEXT_CHANGED);
  assert.equal(chromeApi.calls[1][1].payload.reason, "closed");
  assert.equal(chromeApi.calls[1][1].payload.tabId, 7);

  router.handleTabActivated({ tabId: 8 });
  assert.equal(chromeApi.calls[2][1].payload.reason, "tab_switched");
  assert.equal(chromeApi.calls[2][1].payload.tabId, 8);

  router.handleTabUpdated(7, { title: "Only Title Changed" });
  assert.equal(chromeApi.calls.length, 3);
  router.handleTabUpdated(7, { status: "loading" });
  assert.equal(chromeApi.calls[3][1].payload.reason, "navigated");
  assert.equal(chromeApi.calls[3][1].payload.tabId, 7);
  router.handleTabUpdated(7, { url: `${ALLOWED_ORIGIN}/giangvien/Teaching/CourseList` });
  assert.equal(chromeApi.calls[4][1].payload.reason, "navigated");

  const fromContentScript = await router.handleMessage(
    createMessage(MESSAGE_TYPES.PING_CONTEXT),
    { id: EXT_ID, tab: { id: 7 }, url: UMS_URL }
  );
  assert.equal(fromContentScript.ok, false);
  assert.equal(fromContentScript.error.code, ERROR_CODES.UNAUTHORIZED_SENDER);

  const clr = await router.handleMessage(
    createMessage(MESSAGE_TYPES.CLEAR_SESSION_ACK, {}, { targetTabId: 7 }),
    { id: EXT_ID }
  );
  assert.equal(clr.ok, true);
  assert.deepEqual(clr.data, { acknowledged: true, tabId: 7 });

  const failingRouter = createRouter(
    makeMockChrome({
      tabsQueryImpl: () => {
        throw new Error("tabs.query boom");
      },
    })
  );
  const boomRes = await failingRouter.handleMessage(createMessage(MESSAGE_TYPES.PING_CONTEXT), { id: EXT_ID });
  assert.equal(boomRes.ok, false);
  assert.equal(boomRes.error.code, ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED);
});

test("ext-v2 sw router: PING_CONTEXT handles UMS, non-UMS, and missing tab.url", async () => {
  const sender = { id: EXT_ID };
  const ping = createMessage(MESSAGE_TYPES.PING_CONTEXT);

  const umsRes = await createRouter(makeMockChrome({ tab: { id: 1, url: UMS_URL } })).handleMessage(ping, sender);
  assert.equal(umsRes.ok, true);
  assert.equal(umsRes.data.allowedOrigin, true);
  assert.equal(umsRes.data.pageHint, "MiddleCourseMarkInput");

  const otherRes = await createRouter(makeMockChrome({ tab: { id: 2, url: "https://example.com/" } })).handleMessage(ping, sender);
  assert.equal(otherRes.ok, true);
  assert.equal(otherRes.data.allowedOrigin, false);
  assert.equal(otherRes.data.permissionRequired, false);

  const noPermRes = await createRouter(makeMockChrome({ tab: { id: 3 } })).handleMessage(ping, sender);
  assert.equal(noPermRes.ok, true);
  assert.equal(noPermRes.data.allowedOrigin, false);
  assert.equal(noPermRes.data.permissionRequired, true);
});

test("ext-v2 sw router: EXTRACT_PAGE_REQUEST happy path, mid-extract tab switch, and error branches", async () => {
  const sender = { id: EXT_ID };
  const req = createMessage(MESSAGE_TYPES.EXTRACT_PAGE_REQUEST, {}, { targetTabId: 5 });

  const okChrome = makeMockChrome({ tab: { id: 5, url: UMS_URL } });
  const okRes = await createRouter(okChrome).handleMessage(req, sender);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data.rowCount, 15);
  assert.equal(okRes.protocol, PROTOCOL);
  assert.equal(okRes.version, PROTOCOL_VERSION);
  assert.equal(okChrome.calls[0][0], "scripting.executeScript");
  assert.equal(okChrome.calls[0][1].world, undefined);

  let activeTab = { id: 5, url: UMS_URL };
  const switchedMidExtract = await createRouter(
    makeMockChrome({
      tabsQueryImpl: () => [activeTab],
      sendMessageImpl: async (_tabId, msg) => {
        activeTab = { id: 99, url: "https://example.com/" };
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: true,
          data: { pageType: "MiddleCourseMarkInput", rowCount: 15 },
        });
      },
    })
  ).handleMessage(req, sender);
  assert.equal(switchedMidExtract.ok, false);
  assert.equal(switchedMidExtract.error.code, ERROR_CODES.TAB_NOT_FOUND);

  const badOrigin = await createRouter(makeMockChrome({ tab: { id: 5, url: "https://example.com/" } })).handleMessage(req, sender);
  assert.equal(badOrigin.error.code, ERROR_CODES.ORIGIN_NOT_ALLOWED);

  const permRes = await createRouter(
    makeMockChrome({
      tab: { id: 5, url: UMS_URL },
      executeScriptImpl: async () => {
        throw new Error("Cannot access contents of the page. Extension manifest must request permission.");
      },
    })
  ).handleMessage(req, sender);
  assert.equal(permRes.error.code, ERROR_CODES.PERMISSION_REQUIRED);

  const timeoutRes = await createRouter(
    makeMockChrome({
      tab: { id: 5, url: UMS_URL },
      sendMessageImpl: () => new Promise(() => {}),
    }),
    { extractTimeoutMs: 25 }
  ).handleMessage(req, sender);
  assert.equal(timeoutRes.error.code, ERROR_CODES.EXTRACTION_TIMEOUT);

  const discRes = await createRouter(
    makeMockChrome({
      tab: { id: 5, url: UMS_URL },
      sendMessageImpl: async () => {
        throw new Error("Receiving end does not exist.");
      },
    })
  ).handleMessage(req, sender);
  assert.equal(discRes.error.code, ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED);
});

test("ext-v2 sidepanel controller: clears stale snapshot on tab switch/ping and drops late race responses", async () => {
  const sampleSnap = { pageType: "MiddleCourseMarkInput", path: "/p", title: "Class A", rowCount: 10 };
  let pingData = { allowedOrigin: true, permissionRequired: false, tabId: 1, pageHint: "MiddleCourseMarkInput" };
  let deferredExtract = null;

  const ctrl = createPanelController({
    runtimeId: EXT_ID,
    sendMessage: async (msg) => {
      if (msg.type === MESSAGE_TYPES.PING_CONTEXT) {
        return createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, { ok: true, data: pingData });
      }
      if (msg.type === MESSAGE_TYPES.EXTRACT_PAGE_REQUEST) {
        if (deferredExtract) return deferredExtract.promise;
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, { ok: true, data: sampleSnap });
      }
      return createResponse(MESSAGE_TYPES.CLEAR_SESSION_ACK, msg.correlationId, {
        ok: true,
        data: { acknowledged: true, tabId: msg.targetTabId },
      });
    },
  });

  // 1. Bind & extract tab 1, then ping tab 2 -> snapshot must clear.
  await ctrl.handlePing();
  await ctrl.handleExtract();
  assert.equal(ctrl.state.boundTabId, 1);
  assert.deepEqual(ctrl.state.snapshot, sampleSnap);

  pingData = { allowedOrigin: true, permissionRequired: false, tabId: 2, pageHint: "CourseList" };
  await ctrl.handlePing();
  assert.equal(ctrl.state.boundTabId, 2);
  assert.equal(ctrl.state.snapshot, null);

  // 2. Ping returning permissionRequired or non-UMS clears snapshot.
  await ctrl.handleExtract();
  assert.deepEqual(ctrl.state.snapshot, sampleSnap);
  pingData = { allowedOrigin: false, permissionRequired: true, tabId: 2, pageHint: "Unsupported" };
  await ctrl.handlePing();
  assert.equal(ctrl.state.snapshot, null);

  // 3. Re-bind tab 2, validate broadcast ignores spoofing & unrelated tab navigation.
  pingData = { allowedOrigin: true, permissionRequired: false, tabId: 2, pageHint: "CourseList" };
  await ctrl.handlePing();
  const switchEvt = createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 9, reason: "tab_switched" });
  assert.equal(ctrl.handleBroadcast(switchEvt, { id: "wrong-ext" }), false);
  assert.equal(ctrl.handleBroadcast(switchEvt, { id: EXT_ID, tab: { id: 2 } }), false);
  assert.equal(ctrl.handleBroadcast({ ...switchEvt, version: 99 }, { id: EXT_ID }), false);
  assert.equal(
    ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 999, reason: "navigated" }), { id: EXT_ID }),
    false
  );

  // 4. Race condition A: in-flight Extract A resolves late after tab_switched -> ignored.
  let resolveA;
  deferredExtract = { promise: new Promise((r) => { resolveA = r; }) };
  const inFlightA = ctrl.handleExtract();
  assert.equal(ctrl.state.busy, true);
  assert.equal(ctrl.handleBroadcast(switchEvt, { id: EXT_ID }), true);
  assert.equal(ctrl.state.boundTabId, null);
  assert.equal(ctrl.state.snapshot, null);
  assert.equal(ctrl.state.busy, false);
  resolveA(createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, "late", { ok: true, data: sampleSnap }));
  await inFlightA;
  assert.equal(ctrl.state.snapshot, null);
  assert.equal(ctrl.state.busy, false);

  // 5. Race condition B: in-flight Extract resolves late after handleClear() -> ignored.
  let resolveB;
  deferredExtract = { promise: new Promise((r) => { resolveB = r; }) };
  const inFlightB = ctrl.handleExtract();
  await ctrl.handleClear();
  assert.equal(ctrl.state.snapshot, null);
  resolveB(createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, "late2", { ok: true, data: sampleSnap }));
  await inFlightB;
  assert.equal(ctrl.state.snapshot, null);
});

test("ext-v2 sidepanel controller: pending PING tracks target tab, preserves overlapping busy state, and validates response envelopes", async () => {
  const queue = [];
  const sent = [];
  const ctrl = createPanelController({
    runtimeId: EXT_ID,
    sendMessage: (msg) => {
      sent.push(msg);
      const next = queue.shift();
      return next ? next(msg) : Promise.resolve(null);
    },
  });

  // 1. Background tab navigates & closes while initial PING is pending -> active tab 1 still binds cleanly.
  let resolvePing1;
  queue.push(() => new Promise((r) => { resolvePing1 = r; }));
  const ping1 = ctrl.handlePing();
  const cid1 = sent[sent.length - 1].correlationId;
  ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 99, reason: "navigated" }), { id: EXT_ID });
  ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 98, reason: "closed" }), { id: EXT_ID });
  resolvePing1(
    createResponse(MESSAGE_TYPES.PING_CONTEXT, cid1, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 1, pageHint: "CourseList" },
    })
  );
  await ping1;
  assert.equal(ctrl.state.boundTabId, 1);
  assert.equal(ctrl.state.busy, false);

  // 2. Active tab 1 navigates while initial PING (boundTabId === null) is pending -> invalidated.
  await ctrl.handleClear();
  let resolvePing2;
  queue.push(() => new Promise((r) => { resolvePing2 = r; }));
  const ping2 = ctrl.handlePing();
  const cid2 = sent[sent.length - 1].correlationId;
  ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 1, reason: "navigated" }), { id: EXT_ID });
  resolvePing2(
    createResponse(MESSAGE_TYPES.PING_CONTEXT, cid2, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 1, pageHint: "CourseList" },
    })
  );
  await ping2;
  assert.equal(ctrl.state.boundTabId, null);
  assert.equal(ctrl.state.snapshot, null);

  // 3. Active tab 1 closes while initial PING is pending -> invalidated.
  let resolvePing3;
  queue.push(() => new Promise((r) => { resolvePing3 = r; }));
  const ping3 = ctrl.handlePing();
  const cid3 = sent[sent.length - 1].correlationId;
  ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 1, reason: "closed" }), { id: EXT_ID });
  resolvePing3(
    createResponse(MESSAGE_TYPES.PING_CONTEXT, cid3, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 1, pageHint: "CourseList" },
    })
  );
  await ping3;
  assert.equal(ctrl.state.boundTabId, null);
  assert.equal(ctrl.state.snapshot, null);

  // 4. Overlapping PING A -> tab_switched -> PING B: late A finally must NOT clear busy while B is pending.
  let resolvePingA;
  let resolvePingB;
  queue.push(() => new Promise((r) => { resolvePingA = r; }));
  queue.push(() => new Promise((r) => { resolvePingB = r; }));
  const pingA = ctrl.handlePing();
  const cidA = sent[sent.length - 1].correlationId;
  assert.equal(ctrl.state.busy, true);
  ctrl.handleBroadcast(createMessage(MESSAGE_TYPES.TAB_CONTEXT_CHANGED, { tabId: 2, reason: "tab_switched" }), { id: EXT_ID });
  assert.equal(ctrl.state.busy, false);

  const pingB = ctrl.handlePing();
  const cidB = sent[sent.length - 1].correlationId;
  assert.equal(ctrl.state.busy, true);

  resolvePingA(
    createResponse(MESSAGE_TYPES.PING_CONTEXT, cidA, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 1, pageHint: "CourseList" },
    })
  );
  await pingA;
  assert.equal(ctrl.state.busy, true);
  assert.equal(ctrl.state.boundTabId, null);

  resolvePingB(
    createResponse(MESSAGE_TYPES.PING_CONTEXT, cidB, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 2, pageHint: "MiddleCourseMarkInput" },
    })
  );
  await pingB;
  assert.equal(ctrl.state.busy, false);
  assert.equal(ctrl.state.boundTabId, 2);

  // 5. Response envelope mismatch on PING and EXTRACT is rejected with PROTOCOL_MISMATCH.
  queue.push((msg) => ({
    ...createResponse(MESSAGE_TYPES.PING_CONTEXT, "wrong-cid", {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 2, pageHint: "CourseList" },
    }),
    _req: msg,
  }));
  await ctrl.handlePing();
  assert.equal(ctrl.state.boundTabId, null);
  assert.equal(ctrl.state.snapshot, null);
  assert.match(ctrl.state.logs[0], /PROTOCOL_MISMATCH/);

  queue.push((msg) =>
    createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, {
      ok: true,
      data: { allowedOrigin: true, permissionRequired: false, tabId: 2, pageHint: "CourseList" },
    })
  );
  await ctrl.handlePing();
  assert.equal(ctrl.state.boundTabId, 2);

  queue.push((msg) => ({
    ...createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
      ok: true,
      data: { pageType: "CourseList", rowCount: 5 },
    }),
    version: 99,
  }));
  await ctrl.handleExtract();
  assert.equal(ctrl.state.snapshot, null);
  assert.match(ctrl.state.logs[0], /PROTOCOL_MISMATCH/);
});

test("ext-v2 build reproducibility and TDY_DIST_DIR symlink/safety guards", () => {
  assert.throws(() => {
    execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], {
      env: { ...process.env, TDY_DIST_DIR: "." },
      stdio: "pipe",
    });
  });

  const pkgVer = JSON.parse(fs.readFileSync(path.join(process.cwd(), "version.json"), "utf8"));
  const zipName = `TdyTools-UMS-Grade-Helper-v2-readonly-${pkgVer.file_tag}.zip`;
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-v2-b1-"));
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-v2-b2-"));
  const symBase = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-v2-sym-"));
  const latestPath = path.join(process.cwd(), "docs/latest.json");
  const latestBefore = crypto.createHash("sha256").update(fs.readFileSync(latestPath)).digest("hex");
  try {
    // Symlinked TDY_DIST_DIR (direct & nested child under symlinked parent) and symlinked extension-v2 must fail closed.
    const realTarget = path.join(symBase, "real-target");
    const realExt = path.join(realTarget, "extension-v2");
    fs.mkdirSync(realExt, { recursive: true });
    const sentinel = path.join(realExt, "sentinel.txt");
    fs.writeFileSync(sentinel, "keep-me", "utf8");
    const directLink = path.join(symBase, "direct-link");
    fs.symlinkSync(realTarget, directLink, "dir");

    assert.throws(() => {
      execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], {
        env: { ...process.env, TDY_DIST_DIR: directLink },
        stdio: "pipe",
      });
    });
    assert.throws(() => {
      execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], {
        env: { ...process.env, TDY_DIST_DIR: path.join(directLink, "nested") },
        stdio: "pipe",
      });
    });
    assert.equal(fs.readFileSync(sentinel, "utf8"), "keep-me");

    const realDist = path.join(symBase, "real-dist");
    fs.mkdirSync(realDist, { recursive: true });
    fs.symlinkSync(realExt, path.join(realDist, "extension-v2"), "dir");
    assert.throws(() => {
      execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], {
        env: { ...process.env, TDY_DIST_DIR: realDist },
        stdio: "pipe",
      });
    });
    assert.equal(fs.readFileSync(sentinel, "utf8"), "keep-me");

    execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], { env: { ...process.env, TDY_DIST_DIR: tmp1 } });
    execFileSync(process.execPath, ["scripts/verify-ext-v2.mjs"], { env: { ...process.env, TDY_DIST_DIR: tmp1 } });
    execFileSync(process.execPath, ["scripts/build-ext-v2.mjs"], { env: { ...process.env, TDY_DIST_DIR: tmp2 } });
    const sha1 = crypto.createHash("sha256").update(fs.readFileSync(path.join(tmp1, zipName))).digest("hex");
    const sha2 = crypto.createHash("sha256").update(fs.readFileSync(path.join(tmp2, zipName))).digest("hex");
    assert.equal(sha1, sha2);
    const latestAfter = crypto.createHash("sha256").update(fs.readFileSync(latestPath)).digest("hex");
    assert.equal(latestBefore, latestAfter);
  } finally {
    fs.rmSync(tmp1, { recursive: true, force: true });
    fs.rmSync(tmp2, { recursive: true, force: true });
    fs.rmSync(symBase, { recursive: true, force: true });
  }
});
