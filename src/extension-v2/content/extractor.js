import {
  ALLOWED_ORIGIN,
  ERROR_CODES,
  MESSAGE_TYPES,
  PROTOCOL,
  PROTOCOL_VERSION,
  createResponse,
  detectUmsPageHint,
  makeError,
} from "../../../packages/core/protocol/messages.js";

const GUARD = Symbol.for("tdytools.v2.extractor.installed");

function buildReadOnlyStubSnapshot() {
  // shortcut: Phase A read-only stub — Phase B replaces with packages/ums-adapter DOM extractors
  const path = location.pathname;
  return {
    pageType: detectUmsPageHint(path),
    origin: location.origin,
    path,
    title: String(document.title || "").trim(),
    rowCount: document.querySelectorAll("table tr").length,
    students: [],
    columns: [],
    domDuplicates: [],
    extractedAt: Date.now(),
  };
}

if (location.origin === ALLOWED_ORIGIN && !globalThis[GUARD]) {
  globalThis[GUARD] = true;
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.protocol !== PROTOCOL || msg.version !== PROTOCOL_VERSION) return false;
    if (msg.type !== MESSAGE_TYPES.EXTRACT_PAGE_REQUEST) return false;

    if (sender?.id !== chrome.runtime.id) {
      sendResponse(
        createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: makeError(ERROR_CODES.UNAUTHORIZED_SENDER, "Nguồn gọi không hợp lệ.", false),
        })
      );
      return false;
    }

    if (location.origin !== ALLOWED_ORIGIN) {
      sendResponse(
        createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: makeError(ERROR_CODES.ORIGIN_NOT_ALLOWED, "Chỉ hỗ trợ cổng https://cd.huemed-univ.edu.vn.", true),
        })
      );
      return false;
    }

    sendResponse(
      createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: true,
        data: buildReadOnlyStubSnapshot(),
      })
    );
    return false;
  });
}
