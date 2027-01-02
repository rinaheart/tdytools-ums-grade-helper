import {
  ERROR_CODES,
  EXTRACT_TIMEOUT_MS,
  MESSAGE_TYPES,
  createMessage,
  createResponse,
  detectUmsPageHint,
  isAllowedOrigin,
  makeError,
  validateIncomingMessage,
} from "../../../packages/core/protocol/messages.js";

function isPermissionError(err) {
  const msg = String(err?.message || err || "");
  return /Cannot access|permission|activeTab|not allowed|Extensions gallery/i.test(msg);
}

function getPathname(rawUrl) {
  try {
    return new URL(rawUrl).pathname;
  } catch (_) {
    return null;
  }
}

export function createRouter(chromeApi, { extractTimeoutMs = EXTRACT_TIMEOUT_MS } = {}) {
  async function getActiveTab() {
    const tabs = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
    return Array.isArray(tabs) && tabs.length ? tabs[0] : null;
  }

  function broadcastTabContextChanged(tabId, reason) {
    const eventMsg = createMessage(
      MESSAGE_TYPES.TAB_CONTEXT_CHANGED,
      { tabId, reason },
      { targetTabId: tabId }
    );
    chromeApi.runtime.sendMessage(eventMsg).catch(() => {});
  }

  function handleActionClick(tab) {
    if (!tab || typeof tab.id !== "number") return;
    // Call sidePanel.open synchronously inside click handler to preserve user gesture and activeTab grant.
    chromeApi.sidePanel.open({ tabId: tab.id }).catch((err) => {
      console.error("[TdyTools v2] sidePanel.open failed:", err?.message || String(err));
    });
  }

  function handleTabRemoved(tabId) {
    if (typeof tabId !== "number") return;
    broadcastTabContextChanged(tabId, "closed");
  }

  function handleTabActivated(activeInfo) {
    if (typeof activeInfo?.tabId !== "number") return;
    broadcastTabContextChanged(activeInfo.tabId, "tab_switched");
  }

  function handleTabUpdated(tabId, changeInfo) {
    if (typeof tabId !== "number") return;
    if (changeInfo?.status === "loading" || typeof changeInfo?.url === "string") {
      broadcastTabContextChanged(tabId, "navigated");
    }
  }

  async function handlePing(msg) {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== "number") {
      return createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.TAB_NOT_FOUND, "Không tìm thấy tab trình duyệt đang mở.", true),
      });
    }
    if (!tab.url) {
      return createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, {
        ok: true,
        data: { allowedOrigin: false, permissionRequired: true, tabId: tab.id, path: null, pageHint: "Unsupported" },
      });
    }
    if (!isAllowedOrigin(tab.url)) {
      return createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, {
        ok: true,
        data: { allowedOrigin: false, permissionRequired: false, tabId: tab.id, path: null, pageHint: "Unsupported" },
      });
    }
    const path = getPathname(tab.url);
    return createResponse(MESSAGE_TYPES.PING_CONTEXT, msg.correlationId, {
      ok: true,
      data: {
        allowedOrigin: true,
        permissionRequired: false,
        tabId: tab.id,
        path,
        pageHint: detectUmsPageHint(path),
      },
    });
  }

  async function handleExtract(msg) {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== "number") {
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.TAB_NOT_FOUND, "Không tìm thấy tab UMS đang mở.", true),
      });
    }
    if (msg.targetTabId !== null && msg.targetTabId !== undefined && msg.targetTabId !== tab.id) {
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.TAB_NOT_FOUND, "Tab đang chọn đã thay đổi. Hãy kiểm tra lại tab trước khi trích xuất.", true),
      });
    }
    if (!tab.url) {
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(
          ERROR_CODES.PERMISSION_REQUIRED,
          "Bấm lại biểu tượng TdyTools v2 trên thanh công cụ để cấp quyền đọc trang UMS hiện tại.",
          true
        ),
      });
    }
    if (!isAllowedOrigin(tab.url)) {
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.ORIGIN_NOT_ALLOWED, "Chỉ hỗ trợ cổng https://cd.huemed-univ.edu.vn.", true),
      });
    }

    try {
      await chromeApi.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content/extractor.js"],
      });
    } catch (err) {
      if (isPermissionError(err)) {
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: makeError(
            ERROR_CODES.PERMISSION_REQUIRED,
            "Bấm lại biểu tượng TdyTools v2 trên thanh công cụ để cấp quyền đọc trang UMS hiện tại.",
            true
          ),
        });
      }
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED, "Không thể nạp bộ đọc chỉ-đọc vào trang.", true),
      });
    }

    const req = createMessage(
      MESSAGE_TYPES.EXTRACT_PAGE_REQUEST,
      { expectedTabId: tab.id, expectedOrigin: "https://cd.huemed-univ.edu.vn" },
      { targetTabId: tab.id, correlationId: msg.correlationId }
    );

    let timer = null;
    try {
      const reply = await Promise.race([
        chromeApi.tabs.sendMessage(tab.id, req),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(ERROR_CODES.EXTRACTION_TIMEOUT)), extractTimeoutMs);
        }),
      ]);

      const check = validateIncomingMessage(
        reply,
        { id: chromeApi.runtime.id, tab: { id: tab.id }, url: tab.url },
        chromeApi.runtime.id,
        { requireContentTab: true, expectedTabId: tab.id }
      );
      if (!check.ok || reply.type !== MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE || reply.correlationId !== msg.correlationId) {
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: check.error || makeError(ERROR_CODES.PROTOCOL_MISMATCH, "Phản hồi từ trang không hợp lệ.", true),
        });
      }

      const currentTab = await getActiveTab();
      if (!currentTab || currentTab.id !== tab.id) {
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: makeError(ERROR_CODES.TAB_NOT_FOUND, "Tab đã thay đổi trong lúc trích xuất.", true),
        });
      }

      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: reply.ok,
        data: reply.data,
        error: reply.error,
      });
    } catch (err) {
      if (err?.message === ERROR_CODES.EXTRACTION_TIMEOUT) {
        return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
          ok: false,
          error: makeError(ERROR_CODES.EXTRACTION_TIMEOUT, "Quá thời gian chờ phản hồi từ trang UMS.", true),
        });
      }
      return createResponse(MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED, "Mất kết nối với bộ đọc trên trang UMS.", true),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function handleMessage(msg, sender) {
    const check = validateIncomingMessage(msg, sender, chromeApi.runtime.id, { forbidContentTab: true });
    if (!check.ok) {
      return createResponse(msg?.type || MESSAGE_TYPES.PING_CONTEXT, msg?.correlationId || null, {
        ok: false,
        error: check.error,
      });
    }

    try {
      if (msg.type === MESSAGE_TYPES.PING_CONTEXT) return await handlePing(msg);
      if (msg.type === MESSAGE_TYPES.EXTRACT_PAGE_REQUEST) return await handleExtract(msg);
      if (msg.type === MESSAGE_TYPES.CLEAR_SESSION_ACK) {
        // Session state lives solely in Side Panel RAM; SW only acknowledges the notification.
        return createResponse(MESSAGE_TYPES.CLEAR_SESSION_ACK, msg.correlationId, {
          ok: true,
          data: { acknowledged: true, tabId: msg.targetTabId ?? null },
        });
      }

      return createResponse(msg.type, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.PROTOCOL_MISMATCH, "Loại thông điệp không được hỗ trợ.", false),
      });
    } catch (_) {
      return createResponse(msg.type, msg.correlationId, {
        ok: false,
        error: makeError(ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED, "Lỗi nội bộ Service Worker.", true),
      });
    }
  }

  return { handleActionClick, handleTabRemoved, handleTabActivated, handleTabUpdated, handleMessage };
}

if (typeof globalThis.chrome?.runtime?.id === "string" && globalThis.chrome?.action?.onClicked) {
  const router = createRouter(globalThis.chrome);
  globalThis.chrome.action.onClicked.addListener(router.handleActionClick);
  if (globalThis.chrome.tabs?.onRemoved) {
    globalThis.chrome.tabs.onRemoved.addListener(router.handleTabRemoved);
  }
  if (globalThis.chrome.tabs?.onActivated) {
    globalThis.chrome.tabs.onActivated.addListener(router.handleTabActivated);
  }
  if (globalThis.chrome.tabs?.onUpdated) {
    globalThis.chrome.tabs.onUpdated.addListener(router.handleTabUpdated);
  }
  globalThis.chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    if (msg.type === MESSAGE_TYPES.TAB_CONTEXT_CHANGED) return false;
    router
      .handleMessage(msg, sender)
      .then(sendResponse)
      .catch(() => {
        sendResponse(
          createResponse(msg.type, msg.correlationId || null, {
            ok: false,
            error: makeError(ERROR_CODES.CONTENT_SCRIPT_DISCONNECTED, "Lỗi nội bộ Service Worker.", true),
          })
        );
      });
    return true;
  });
}
