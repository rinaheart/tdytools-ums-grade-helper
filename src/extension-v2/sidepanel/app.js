import {
  ERROR_CODES,
  MESSAGE_TYPES,
  PROTOCOL,
  PROTOCOL_VERSION,
  createMessage,
  validateIncomingMessage,
} from "../../../packages/core/protocol/messages.js";

function isValidResponse(res, expectedType, expectedCorrelationId) {
  return Boolean(
    res &&
      typeof res === "object" &&
      !Array.isArray(res) &&
      res.protocol === PROTOCOL &&
      res.version === PROTOCOL_VERSION &&
      res.type === expectedType &&
      res.correlationId === expectedCorrelationId
  );
}

export function createPanelController({ sendMessage, runtimeId, onRender = () => {} }) {
  const pendingTabEvents = new Map();
  const state = {
    boundTabId: null,
    snapshot: null,
    busy: false,
    generation: 0,
    statusText: "Chưa kiểm tra tab hiện tại.",
    alert: null,
    logs: [],
  };

  function pushLog(code, detail) {
    const stamp = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    state.logs.unshift(`${stamp} · ${code} — ${detail}`);
    if (state.logs.length > 30) state.logs.length = 30;
  }

  function invalidateContext(statusText, alertText, logCode, logDetail) {
    pendingTabEvents.clear();
    state.generation += 1;
    state.boundTabId = null;
    state.snapshot = null;
    state.busy = false;
    state.statusText = statusText;
    state.alert = alertText ? { message: alertText, isError: false } : null;
    if (logCode) pushLog(logCode, logDetail);
    onRender(state);
  }

  async function handlePing() {
    if (state.busy) return;
    pendingTabEvents.clear();
    const reqGen = ++state.generation;
    const prevTabId = state.boundTabId;
    const req = createMessage(MESSAGE_TYPES.PING_CONTEXT);
    state.busy = true;
    state.alert = null;
    onRender(state);

    try {
      const res = await sendMessage(req);
      if (reqGen !== state.generation) return;

      if (!isValidResponse(res, MESSAGE_TYPES.PING_CONTEXT, req.correlationId)) {
        state.snapshot = null;
        state.boundTabId = null;
        state.statusText = "Phản hồi kiểm tra tab không hợp lệ.";
        state.alert = { message: "Phiên bản giao thức hoặc mã đối chiếu không khớp.", isError: true };
        pushLog(ERROR_CODES.PROTOCOL_MISMATCH, "Phản hồi PING_CONTEXT không hợp lệ.");
        return;
      }

      if (!res.ok) {
        state.snapshot = null;
        state.boundTabId = null;
        state.statusText = "Không kiểm tra được tab hiện tại.";
        state.alert = { message: res.error?.message || "Lỗi kết nối Service Worker.", isError: true };
        pushLog(res.error?.code || "PING_FAILED", "Không xác định được tab.");
        return;
      }

      const d = res.data;
      const pendingReason = pendingTabEvents.get(d?.tabId);
      if (pendingReason === "navigated") {
        invalidateContext(
          "Trang UMS đang tải lại hoặc chuyển trang.",
          "Dữ liệu cũ đã được xóa. Bấm lại biểu tượng TdyTools v2 để cấp quyền đọc trang mới.",
          "TAB_NAVIGATED",
          "Hủy kết quả kiểm tra do tab vừa điều hướng."
        );
        return;
      }
      if (pendingReason === "closed") {
        invalidateContext(
          "Tab UMS đã đóng.",
          "Dữ liệu liên kết đã được ngắt. Hãy mở trang UMS khác và kiểm tra lại tab.",
          "TAB_CLOSED",
          "Hủy kết quả kiểm tra do tab vừa đóng."
        );
        return;
      }

      state.boundTabId = d.tabId;
      if (d.tabId !== prevTabId || d.permissionRequired || !d.allowedOrigin) {
        state.snapshot = null;
      }
      if (d.permissionRequired) {
        state.statusText = "Chưa có quyền đọc tab hiện tại.";
        state.alert = {
          message: "Bấm lại biểu tượng TdyTools v2 trên thanh công cụ để cấp quyền đọc trang UMS hiện tại.",
          isError: false,
        };
        pushLog(ERROR_CODES.PERMISSION_REQUIRED, "Cần cấp lại activeTab.");
      } else if (!d.allowedOrigin) {
        state.statusText = "Tab hiện tại không phải cổng UMS.";
        state.alert = {
          message: "Hãy chuyển sang https://cd.huemed-univ.edu.vn rồi kiểm tra lại.",
          isError: false,
        };
        pushLog(ERROR_CODES.ORIGIN_NOT_ALLOWED, "Origin ngoài phạm vi hỗ trợ.");
      } else {
        state.statusText = `Đã nhận diện UMS: ${d.pageHint}`;
        pushLog("PING_OK", `Trang ${d.pageHint}.`);
      }
    } catch (_) {
      if (reqGen !== state.generation) return;
      state.statusText = "Mất kết nối Service Worker.";
      state.alert = { message: "Hãy đóng và mở lại Side Panel.", isError: true };
      pushLog("SW_ERROR", "Không gửi được PING_CONTEXT.");
    } finally {
      if (reqGen === state.generation) {
        pendingTabEvents.clear();
        state.busy = false;
        onRender(state);
      }
    }
  }

  async function handleExtract() {
    if (state.busy) return;
    const reqGen = ++state.generation;
    const targetTabId = state.boundTabId;
    const req = createMessage(MESSAGE_TYPES.EXTRACT_PAGE_REQUEST, {}, { targetTabId });
    state.busy = true;
    state.alert = null;
    onRender(state);

    try {
      const res = await sendMessage(req);
      if (reqGen !== state.generation) return;

      if (!isValidResponse(res, MESSAGE_TYPES.EXTRACT_PAGE_RESPONSE, req.correlationId)) {
        state.snapshot = null;
        state.statusText = "Phản hồi trích xuất không hợp lệ.";
        state.alert = { message: "Phiên bản giao thức hoặc mã đối chiếu không khớp.", isError: true };
        pushLog(ERROR_CODES.PROTOCOL_MISMATCH, "Phản hồi EXTRACT_PAGE_RESPONSE không hợp lệ.");
        return;
      }

      if (!res.ok) {
        const code = res.error?.code || "EXTRACT_FAILED";
        const isPerm = code === ERROR_CODES.PERMISSION_REQUIRED;
        if (code === ERROR_CODES.TAB_NOT_FOUND || code === ERROR_CODES.ORIGIN_NOT_ALLOWED || isPerm) {
          state.snapshot = null;
        }
        state.statusText = isPerm ? "Cần cấp lại quyền đọc trang." : "Không thể trích xuất trang UMS.";
        state.alert = { message: res.error?.message || "Lỗi trích xuất dữ liệu.", isError: !isPerm };
        pushLog(code, "Trích xuất bị từ chối hoặc lỗi.");
        return;
      }

      if (state.boundTabId !== targetTabId) return;
      state.snapshot = res.data;
      state.statusText = `Đã trích xuất: ${res.data.pageType} (${res.data.rowCount} dòng bảng)`;
      pushLog("EXTRACT_OK", `pageType=${res.data.pageType}, rows=${res.data.rowCount}.`);
    } catch (_) {
      if (reqGen !== state.generation) return;
      state.statusText = "Mất kết nối Service Worker.";
      state.alert = { message: "Hãy thử bấm kiểm tra lại tab.", isError: true };
      pushLog("SW_ERROR", "Không gửi được EXTRACT_PAGE_REQUEST.");
    } finally {
      if (reqGen === state.generation) {
        state.busy = false;
        onRender(state);
      }
    }
  }

  async function handleClear() {
    const prevTabId = state.boundTabId;
    pendingTabEvents.clear();
    state.generation += 1;
    state.boundTabId = null;
    state.snapshot = null;
    state.busy = false;
    state.logs = [];
    state.statusText = "Đã xóa dữ liệu phiên.";
    state.alert = null;
    onRender(state);
    try {
      await sendMessage(
        createMessage(MESSAGE_TYPES.CLEAR_SESSION_ACK, {}, { targetTabId: prevTabId })
      );
    } catch (_) {
      // Panel state is already cleared in memory.
    }
  }

  function handleBroadcast(msg, sender) {
    const check = validateIncomingMessage(msg, sender, runtimeId, { forbidContentTab: true });
    if (!check.ok || msg.type !== MESSAGE_TYPES.TAB_CONTEXT_CHANGED) return false;

    const reason = msg.payload?.reason;
    const eventTabId = msg.payload?.tabId;

    if (
      reason === "tab_switched" &&
      (state.boundTabId !== null || state.snapshot !== null || state.busy) &&
      eventTabId !== state.boundTabId
    ) {
      invalidateContext(
        "Đã chuyển sang tab khác.",
        "Dữ liệu tab cũ đã được xóa. Hãy kiểm tra lại tab hiện tại.",
        "TAB_SWITCHED",
        "Xóa phiên khi đổi tab."
      );
      return true;
    }

    if (reason === "navigated" || reason === "closed") {
      if (state.boundTabId !== null && eventTabId === state.boundTabId) {
        if (reason === "navigated") {
          invalidateContext(
            "Trang UMS đang tải lại hoặc chuyển trang.",
            "Dữ liệu cũ đã được xóa. Bấm lại biểu tượng TdyTools v2 để cấp quyền đọc trang mới.",
            "TAB_NAVIGATED",
            "Xóa phiên khi điều hướng."
          );
        } else {
          invalidateContext(
            "Tab UMS đã đóng.",
            "Dữ liệu liên kết đã được ngắt. Hãy mở trang UMS khác và kiểm tra lại tab.",
            "TAB_CLOSED",
            "Đã ngắt liên kết phiên."
          );
        }
        return true;
      }
      // Track events for pending initial PING without canceling it when an unrelated background tab changes.
      if (state.boundTabId === null && state.busy && typeof eventTabId === "number") {
        pendingTabEvents.set(eventTabId, reason);
        return true;
      }
    }

    return false;
  }

  return { state, handlePing, handleExtract, handleClear, handleBroadcast };
}

function mountSidePanel() {
  const statusLine = document.getElementById("status-line");
  const alertBox = document.getElementById("alert-box");
  const overviewBody = document.getElementById("overview-body");
  const activityLog = document.getElementById("activity-log");
  const btnPing = document.getElementById("btn-ping");
  const btnExtract = document.getElementById("btn-extract");
  const btnClear = document.getElementById("btn-clear");
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const panels = [...document.querySelectorAll('[role="tabpanel"]')];

  function render(state) {
    statusLine.textContent = state.statusText;
    btnPing.disabled = state.busy;
    btnExtract.disabled = state.busy;

    if (!state.alert?.message) {
      alertBox.hidden = true;
      alertBox.textContent = "";
      alertBox.classList.remove("is-error");
    } else {
      alertBox.hidden = false;
      alertBox.textContent = state.alert.message;
      alertBox.classList.toggle("is-error", Boolean(state.alert.isError));
    }

    overviewBody.replaceChildren();
    if (!state.snapshot) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Chưa có dữ liệu trang. Mở cổng UMS rồi bấm “Trích xuất trang UMS”.";
      overviewBody.append(p);
    } else {
      const dl = document.createElement("dl");
      dl.className = "meta-list";
      const rows = [
        ["Loại trang", state.snapshot.pageType || "Unsupported"],
        ["Đường dẫn", state.snapshot.path || "—"],
        ["Tiêu đề", state.snapshot.title || "—"],
        ["Số dòng bảng", String(state.snapshot.rowCount ?? 0)],
      ];
      for (const [label, value] of rows) {
        const dt = document.createElement("dt");
        dt.textContent = label;
        const dd = document.createElement("dd");
        dd.textContent = value;
        dl.append(dt, dd);
      }
      overviewBody.append(dl);
    }

    activityLog.replaceChildren();
    if (!state.logs.length) {
      const li = document.createElement("li");
      li.textContent = "Chưa có sự kiện nào trong phiên.";
      activityLog.append(li);
    } else {
      for (const entry of state.logs) {
        const li = document.createElement("li");
        li.textContent = entry;
        activityLog.append(li);
      }
    }
  }

  function selectTab(nextIdx) {
    tabs.forEach((tab, idx) => {
      const active = idx === nextIdx;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[idx].hidden = !active;
    });
    tabs[nextIdx].focus();
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => selectTab(idx));
    tab.addEventListener("keydown", (ev) => {
      let target = null;
      if (ev.key === "ArrowRight") target = (idx + 1) % tabs.length;
      else if (ev.key === "ArrowLeft") target = (idx - 1 + tabs.length) % tabs.length;
      else if (ev.key === "Home") target = 0;
      else if (ev.key === "End") target = tabs.length - 1;
      if (target !== null) {
        ev.preventDefault();
        selectTab(target);
      }
    });
  });

  const controller = createPanelController({
    sendMessage: (msg) => globalThis.chrome.runtime.sendMessage(msg),
    runtimeId: globalThis.chrome?.runtime?.id,
    onRender: render,
  });

  btnPing.addEventListener("click", () => controller.handlePing());
  btnExtract.addEventListener("click", () => controller.handleExtract());
  btnClear.addEventListener("click", () => controller.handleClear());

  if (globalThis.chrome?.runtime?.onMessage) {
    globalThis.chrome.runtime.onMessage.addListener((msg, sender) => {
      controller.handleBroadcast(msg, sender);
    });
  }

  render(controller.state);
}

if (typeof document !== "undefined" && document.getElementById("btn-ping")) {
  mountSidePanel();
}
