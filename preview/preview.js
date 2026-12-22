import {
  DEFAULT_UI_TOKENS,
  sanitizeUiTokens,
  formatTokenDiffSnippet,
} from "./preview-logic.mjs";

const SCREEN_META = {
  markInput: {
    label: "Nhập điểm QTHT",
    url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.SIN204.001/",
  },
  courseList: {
    label: "Kế hoạch giảng dạy",
    url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/CourseList",
  },
  markView: {
    label: "Xem tiến độ điểm",
    url: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMark/2026-2027.1.SIN204.001/",
  },
  other: {
    label: "Trang ngoài luồng",
    url: "https://cd.huemed-univ.edu.vn/giangvien/TimeTable",
  },
};

const iframe = document.getElementById("sandbox-frame");
const browserFrame = document.getElementById("browser-frame");
const addressBar = document.getElementById("address-bar");
const navButtons = [...document.querySelectorAll(".nav-link[data-screen]")];
const scenarioButtons = [...document.querySelectorAll(".scenario-btn[data-scenario]")];
const viewportButtons = [...document.querySelectorAll(".seg-btn[data-width]")];
const swatchButtons = [...document.querySelectorAll(".swatch-btn[data-color]")];
const statusNote = document.getElementById("token-status");

const inpColor = document.getElementById("tok-color");
const valColor = document.getElementById("val-color");
const inpRadius = document.getElementById("tok-radius");
const valRadius = document.getElementById("val-radius");
const inpBtnRadius = document.getElementById("tok-btn-radius");
const valBtnRadius = document.getElementById("val-btn-radius");
const inpMaxWidth = document.getElementById("tok-max-width");
const valMaxWidth = document.getElementById("val-max-width");
const inpFontSize = document.getElementById("tok-font-size");
const valFontSize = document.getElementById("val-font-size");
const inpOpacity = document.getElementById("tok-opacity");
const valOpacity = document.getElementById("val-opacity");

let currentScreen = "markInput";
let tokens = { ...DEFAULT_UI_TOKENS };

function postToSandbox(payload) {
  if (!iframe.contentWindow) return;
  iframe.contentWindow.postMessage(payload, window.location.origin);
}

function setStatus(msg) {
  statusNote.textContent = msg;
  clearTimeout(statusNote._t);
  if (msg) {
    statusNote._t = setTimeout(() => {
      statusNote.textContent = "";
    }, 3500);
  }
}

function syncTokenUI() {
  tokens = sanitizeUiTokens(tokens);
  inpColor.value = tokens.primaryColor;
  valColor.textContent = tokens.primaryColor;
  inpRadius.value = String(tokens.modalRadius);
  valRadius.textContent = tokens.modalRadius + "px";
  inpBtnRadius.value = String(tokens.buttonRadius);
  valBtnRadius.textContent = tokens.buttonRadius + "px";
  inpMaxWidth.value = String(tokens.modalMaxWidth);
  valMaxWidth.textContent = tokens.modalMaxWidth + "px";
  inpFontSize.value = String(tokens.fontSize);
  valFontSize.textContent = tokens.fontSize + "px";
  inpOpacity.value = String(tokens.backdropOpacity);
  valOpacity.textContent = tokens.backdropOpacity.toFixed(2);

  swatchButtons.forEach((btn) => {
    btn.setAttribute(
      "aria-pressed",
      String(btn.dataset.color.toLowerCase() === tokens.primaryColor.toLowerCase())
    );
  });

  postToSandbox({ type: "applyTokens", tokens });
}

function updateScreenChrome(screen) {
  currentScreen = SCREEN_META[screen] ? screen : "markInput";
  navButtons.forEach((b) => {
    if (b.dataset.screen === currentScreen) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  addressBar.textContent = SCREEN_META[currentScreen].url;
}

function selectScreen(screen) {
  updateScreenChrome(screen);
  postToSandbox({ type: "setScreen", screen: currentScreen, autoRun: true });
}

window.addEventListener("message", (ev) => {
  if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
  const msg = ev.data || {};
  if (msg.type === "screenChanged" && SCREEN_META[msg.screen]) {
    updateScreenChrome(msg.screen);
  }
});

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => selectScreen(btn.dataset.screen));
});

document.getElementById("btn-rerun").addEventListener("click", () => {
  postToSandbox({ type: "runCore" });
  setStatus("Đã nạp lại mã nguồn mới nhất từ src/core/ums-grade-helper.js");
});

document.getElementById("btn-ext-icon").addEventListener("click", () => {
  postToSandbox({ type: "runCore" });
});

scenarioButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const sc = btn.dataset.scenario;
    if (sc === "download_xlsx") {
      postToSandbox({ type: "downloadSampleXlsx" });
      setStatus("Đã tạo và tải xuống tệp .xlsx mẫu.");
      return;
    }
    currentScreen = "markInput";
    navButtons.forEach((b) => {
      if (b.dataset.screen === "markInput") b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    addressBar.textContent = SCREEN_META.markInput.url;
    postToSandbox({ type: "runScenario", scenario: sc });
  });
});

swatchButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    tokens.primaryColor = btn.dataset.color;
    syncTokenUI();
  });
});

inpColor.addEventListener("input", () => {
  tokens.primaryColor = inpColor.value;
  syncTokenUI();
});
inpRadius.addEventListener("input", () => {
  tokens.modalRadius = Number(inpRadius.value);
  syncTokenUI();
});
inpBtnRadius.addEventListener("input", () => {
  tokens.buttonRadius = Number(inpBtnRadius.value);
  syncTokenUI();
});
inpMaxWidth.addEventListener("input", () => {
  tokens.modalMaxWidth = Number(inpMaxWidth.value);
  syncTokenUI();
});
inpFontSize.addEventListener("input", () => {
  tokens.fontSize = Number(inpFontSize.value);
  syncTokenUI();
});
inpOpacity.addEventListener("input", () => {
  tokens.backdropOpacity = Number(inpOpacity.value);
  syncTokenUI();
});

document.getElementById("btn-copy-tokens").addEventListener("click", async () => {
  const snippet = formatTokenDiffSnippet(tokens);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(snippet);
      setStatus("Đã copy thông số UI để áp dụng vào core.");
      return;
    }
  } catch (_) {}
  setStatus("Không thể ghi clipboard tự động — hãy kiểm tra quyền trình duyệt.");
});

document.getElementById("btn-reset-tokens").addEventListener("click", () => {
  tokens = { ...DEFAULT_UI_TOKENS };
  syncTokenUI();
  setStatus("Đã khôi phục giao diện gốc của tool.");
});

viewportButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    viewportButtons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    const w = btn.dataset.width;
    browserFrame.style.maxWidth = w === "full" ? "100%" : w + "px";
  });
});

document.getElementById("btn-reset-mock").addEventListener("click", () => {
  postToSandbox({ type: "resetMock" });
  setStatus("Đã đặt lại toàn bộ dữ liệu mô phỏng UMS.");
});

iframe.addEventListener("load", () => {
  syncTokenUI();
});

syncTokenUI();
