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

const EXT_ID = "test-ext-id-v2";
const UMS_URL = `${ALLOWED_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/2026.1.DEMO/`;

function makeMockChrome({ tab, executeScriptImpl, sendMessageImpl } = {}) {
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
      query: async () => (tab ? [tab] : []),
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

test("ext-v2 protocol: origin check, page hint, and strict incoming validation", () => {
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
  const leaked = createMessage(MESSAGE_TYPES.PING_CONTEXT, { nested: { __RequestVerificationToken: "x" } });
  assert.equal(validateIncomingMessage(leaked, { id: EXT_ID }, EXT_ID).error.code, ERROR_CODES.UNAUTHORIZED_SENDER);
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

test("ext-v2 sw router: synchronous sidePanel.open, tabRemoved event, and CLEAR_SESSION_ACK", async () => {
  const chromeApi = makeMockChrome({ tab: { id: 7, url: UMS_URL } });
  const router = createRouter(chromeApi);

  // Must invoke sidePanel.open synchronously inside the click handler (before microtasks).
  router.handleActionClick({ id: 7 });
  assert.deepEqual(chromeApi.calls[0], ["sidePanel.open", { tabId: 7 }]);

  router.handleTabRemoved(7);
  assert.equal(chromeApi.calls[1][0], "runtime.sendMessage");
  assert.equal(chromeApi.calls[1][1].type, MESSAGE_TYPES.TAB_CONTEXT_CHANGED);
  assert.equal(chromeApi.calls[1][1].payload.reason, "closed");
  assert.equal(chromeApi.calls[1][1].payload.tabId, 7);

  const clr = await router.handleMessage(
    createMessage(MESSAGE_TYPES.CLEAR_SESSION_ACK, {}, { targetTabId: 7 }),
    { id: EXT_ID }
  );
  assert.equal(clr.ok, true);
  assert.deepEqual(clr.data, { cleared: true, tabId: 7 });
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

test("ext-v2 sw router: EXTRACT_PAGE_REQUEST happy path and error branches", async () => {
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

test("ext-v2 build reproducibility: two builds produce identical ZIP SHA-256 and pass verify:v2", () => {
  const pkgVer = JSON.parse(fs.readFileSync(path.join(process.cwd(), "version.json"), "utf8"));
  const zipName = `TdyTools-UMS-Grade-Helper-v2-readonly-${pkgVer.file_tag}.zip`;
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-v2-b1-"));
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-v2-b2-"));
  const latestPath = path.join(process.cwd(), "docs/latest.json");
  const latestBefore = crypto.createHash("sha256").update(fs.readFileSync(latestPath)).digest("hex");
  try {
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
  }
});
