import {
  ERROR_CODES,
  MESSAGE_TYPES,
  createMessage,
} from "../../../packages/core/protocol/messages.js";

const statusLine = document.getElementById("status-line");
const alertBox = document.getElementById("alert-box");
const overviewBody = document.getElementById("overview-body");
const activityLog = document.getElementById("activity-log");
const btnPing = document.getElementById("btn-ping");
const btnExtract = document.getElementById("btn-extract");
const btnClear = document.getElementById("btn-clear");
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = [...document.querySelectorAll('[role="tabpanel"]')];

const state = {
  boundTabId: null,
  snapshot: null,
  busy: false,
  logs: [],
};

function pushLog(code, detail) {
  const stamp = new Date().toLocaleTimeString("vi-VN", { hour12: false });
  state.logs.unshift(`${stamp} · ${code} — ${detail}`);
  if (state.logs.length > 30) state.logs.length = 30;
  renderLog();
}

function renderLog() {
  activityLog.replaceChildren();
  if (!state.logs.length) {
    const li = document.createElement("li");
    li.textContent = "Chưa có sự kiện nào trong phiên.";
    activityLog.append(li);
    return;
  }
  for (const entry of state.logs) {
    const li = document.createElement("li");
    li.textContent = entry;
    activityLog.append(li);
  }
}

function setAlert(message, isError = false) {
  if (!message) {
    alertBox.hidden = true;
    alertBox.textContent = "";
    alertBox.classList.remove("is-error");
    return;
  }
  alertBox.hidden = false;
  alertBox.textContent = message;
  alertBox.classList.toggle("is-error", isError);
}

function setBusy(flag) {
  state.busy = flag;
  btnPing.disabled = flag;
  btnExtract.disabled = flag;
}

function renderOverview() {
  overviewBody.replaceChildren();
  if (!state.snapshot) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Chưa có dữ liệu trang. Mở cổng UMS rồi bấm “Trích xuất trang UMS”.";
    overviewBody.append(p);
    return;
  }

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

async function handlePing() {
  if (state.busy) return;
  setBusy(true);
  setAlert("");
  try {
    const res = await chrome.runtime.sendMessage(createMessage(MESSAGE_TYPES.PING_CONTEXT));
    if (!res?.ok) {
      statusLine.textContent = "Không kiểm tra được tab hiện tại.";
      setAlert(res?.error?.message || "Lỗi kết nối Service Worker.", true);
      pushLog(res?.error?.code || "PING_FAILED", "Không xác định được tab.");
      return;
    }
    const d = res.data;
    state.boundTabId = d.tabId;
    if (d.permissionRequired) {
      statusLine.textContent = "Chưa có quyền đọc tab hiện tại.";
      setAlert("Bấm lại biểu tượng TdyTools v2 trên thanh công cụ để cấp quyền đọc trang UMS hiện tại.");
      pushLog(ERROR_CODES.PERMISSION_REQUIRED, "Cần cấp lại activeTab.");
    } else if (!d.allowedOrigin) {
      statusLine.textContent = "Tab hiện tại không phải cổng UMS.";
      setAlert("Hãy chuyển sang https://cd.huemed-univ.edu.vn rồi kiểm tra lại.");
      pushLog(ERROR_CODES.ORIGIN_NOT_ALLOWED, "Origin ngoài phạm vi hỗ trợ.");
    } else {
      statusLine.textContent = `Đã nhận diện UMS: ${d.pageHint}`;
      pushLog("PING_OK", `Trang ${d.pageHint}.`);
    }
  } catch (_) {
    statusLine.textContent = "Mất kết nối Service Worker.";
    setAlert("Hãy đóng và mở lại Side Panel.", true);
    pushLog("SW_ERROR", "Không gửi được PING_CONTEXT.");
  } finally {
    setBusy(false);
  }
}

async function handleExtract() {
  if (state.busy) return;
  setBusy(true);
  setAlert("");
  try {
    const res = await chrome.runtime.sendMessage(
      createMessage(MESSAGE_TYPES.EXTRACT_PAGE_REQUEST, {}, { targetTabId: state.boundTabId })
    );
    if (!res?.ok) {
      const code = res?.error?.code || "EXTRACT_FAILED";
      const isPerm = code === ERROR_CODES.PERMISSION_REQUIRED;
      statusLine.textContent = isPerm ? "Cần cấp lại quyền đọc trang." : "Không thể trích xuất trang UMS.";
      setAlert(res?.error?.message || "Lỗi trích xuất dữ liệu.", !isPerm);
      pushLog(code, "Trích xuất bị từ chối hoặc lỗi.");
      return;
    }
    state.snapshot = res.data;
    statusLine.textContent = `Đã trích xuất: ${res.data.pageType} (${res.data.rowCount} dòng bảng)`;
    renderOverview();
    pushLog("EXTRACT_OK", `pageType=${res.data.pageType}, rows=${res.data.rowCount}.`);
  } catch (_) {
    statusLine.textContent = "Mất kết nối Service Worker.";
    setAlert("Hãy thử bấm kiểm tra lại tab.", true);
    pushLog("SW_ERROR", "Không gửi được EXTRACT_PAGE_REQUEST.");
  } finally {
    setBusy(false);
  }
}

async function handleClear() {
  const prevTabId = state.boundTabId;
  state.boundTabId = null;
  state.snapshot = null;
  state.logs = [];
  statusLine.textContent = "Đã xóa dữ liệu phiên.";
  setAlert("");
  renderOverview();
  renderLog();
  try {
    await chrome.runtime.sendMessage(
      createMessage(MESSAGE_TYPES.CLEAR_SESSION_ACK, {}, { targetTabId: prevTabId })
    );
  } catch (_) {
    // Panel state is already cleared in memory.
  }
}

btnPing.addEventListener("click", handlePing);
btnExtract.addEventListener("click", handleExtract);
btnClear.addEventListener("click", handleClear);

if (globalThis.chrome?.runtime?.onMessage) {
  globalThis.chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== MESSAGE_TYPES.TAB_CONTEXT_CHANGED) return;
    if (state.boundTabId !== null && msg.payload?.tabId === state.boundTabId && msg.payload?.reason === "closed") {
      state.boundTabId = null;
      state.snapshot = null;
      statusLine.textContent = "Tab UMS đã đóng.";
      setAlert("Dữ liệu liên kết đã được ngắt. Hãy mở trang UMS khác và kiểm tra lại tab.");
      renderOverview();
      pushLog("TAB_CLOSED", "Đã ngắt liên kết phiên.");
    }
  });
}

renderOverview();
renderLog();
