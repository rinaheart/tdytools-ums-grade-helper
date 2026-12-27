import {
  DEFAULT_UI_TOKENS,
  DESKTOP_VIEWPORT,
  SIDEBAR_STORAGE_KEY,
  parseStoredBool,
  computeDesktopPreviewScale,
  sanitizeUiTokens,
  buildPreviewCssOverrides,
  formatTokenDiffSnippet,
} from "./preview-logic.mjs";

const SCREEN_URLS = {
  courseList: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/CourseList",
  markInput: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.SIN204.001/",
  markView: "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMark/2026-2027.1.SIN204.001/",
  other: "https://cd.huemed-univ.edu.vn/giangvien/TimeTable",
};

const state = {
  screen: "markInput",
  tokens: { ...DEFAULT_UI_TOKENS },
  desktopWidth: DESKTOP_VIEWPORT.width,
  desktopHeight: DESKTOP_VIEWPORT.height,
  zoomMode: "fit",
  manualScale: 1,
  sidebarCollapsed: false,
  ready: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const workspace = $("#studio-workspace");
const iframe = $("#sandbox-frame");
const addressBar = $("#address-bar");
const browserFrame = $("#browser-frame");
const stage = $(".stage");
const stageBar = $(".stage-bar");
const viewportStage = $("#viewport-stage");
const viewportSizer = $("#viewport-sizer");
const desktopDimBadge = $("#desktop-dim-badge");
const zoomVal = $("#zoom-val");
const statusNote = $("#studio-status");
const versionBadge = $("#version-badge");
const drawerToggleBtn = $("#btn-drawer-toggle");
const sidebarToggleLabel = $("#sidebar-toggle-label");
const drawerCloseBtn = $("#btn-drawer-close");
const drawerBackdrop = $("#drawer-backdrop");
const mobileQuery = window.matchMedia ? window.matchMedia("(max-width: 980px)") : { matches: false };

function isMobileLayout() {
  return Boolean(mobileQuery.matches);
}

function readSidebarPreference() {
  try {
    return parseStoredBool(localStorage.getItem(SIDEBAR_STORAGE_KEY), false);
  } catch (_) {
    return false;
  }
}

function writeSidebarPreference(collapsed) {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(Boolean(collapsed)));
  } catch (_) {}
}

function syncSidebarUi() {
  const mobile = isMobileLayout();
  if (workspace) {
    workspace.classList.toggle("sidebar-collapsed", !mobile && state.sidebarCollapsed);
  }
  const expanded = mobile
    ? document.body.classList.contains("drawer-open")
    : !state.sidebarCollapsed;
  if (drawerToggleBtn) {
    drawerToggleBtn.setAttribute("aria-expanded", String(expanded));
  }
  if (sidebarToggleLabel) {
    sidebarToggleLabel.textContent = mobile ? "Điều khiển" : expanded ? "Thu gọn" : "Điều khiển";
  }
}

function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = Boolean(collapsed);
  writeSidebarPreference(state.sidebarCollapsed);
  syncSidebarUi();
  scheduleDesktopScale();
}

function setStatus(msg) {
  statusNote.textContent = msg;
  if (!msg) return;
  clearTimeout(setStatus._timer);
  setStatus._timer = setTimeout(() => {
    if (statusNote.textContent === msg) statusNote.textContent = "";
  }, 2600);
}

function setDrawerOpen(open) {
  document.body.classList.toggle("drawer-open", open);
  if (drawerBackdrop) drawerBackdrop.hidden = !open;
  syncSidebarUi();
}

function postToSandbox(msg) {
  if (!iframe.contentWindow) return;
  iframe.contentWindow.postMessage({ source: "tdy-preview-host", ...msg }, location.origin);
}

let lastAppliedScaleKey = "";
let resizeRafId = 0;

function getStableStageSize() {
  if (!stage) {
    return {
      width: Math.max(280, (viewportStage?.clientWidth || DESKTOP_VIEWPORT.width) - 2),
      height: null,
    };
  }
  const cs = getComputedStyle(stage);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const gap = parseFloat(cs.rowGap || cs.gap) || 0;
  const barH = stageBar ? stageBar.offsetHeight : 0;
  const width = Math.max(280, Math.floor(stage.clientWidth - padX - 2));
  const rawH = stage.clientHeight - padY - barH - gap - 14;
  const height = rawH > 0 ? Math.max(200, Math.floor(rawH)) : null;
  return { width, height };
}

function applyDesktopScale() {
  if (!viewportStage || !viewportSizer || !browserFrame) return;
  const { width: availW, height: availH } = getStableStageSize();
  const res = computeDesktopPreviewScale({
    containerWidth: availW,
    containerHeight: availH,
    desktopWidth: state.desktopWidth,
    desktopHeight: state.desktopHeight,
    mode: state.zoomMode,
    manualScale: state.manualScale,
  });

  const nextKey = `${state.zoomMode}|${res.isScaled}|${res.scale}|${res.desktopWidth}|${res.desktopHeight}|${res.scaledWidth}|${res.scaledHeight}`;
  if (nextKey === lastAppliedScaleKey) return;
  lastAppliedScaleKey = nextKey;

  if (desktopDimBadge) {
    desktopDimBadge.textContent = `Desktop ${res.desktopWidth}×${res.desktopHeight}`;
  }
  if (zoomVal) {
    zoomVal.textContent = `${res.percent}%`;
  }

  if (res.isScaled) {
    viewportStage.classList.add("is-scaled");
    browserFrame.classList.add("is-scaled");
    viewportSizer.style.width = `${res.scaledWidth}px`;
    viewportSizer.style.height = `${res.scaledHeight}px`;
    browserFrame.style.width = `${res.desktopWidth}px`;
    browserFrame.style.height = `${res.desktopHeight}px`;
    browserFrame.style.transform = `scale(${res.scale})`;
  } else {
    viewportStage.classList.remove("is-scaled");
    browserFrame.classList.remove("is-scaled");
    viewportSizer.style.width = "100%";
    viewportSizer.style.height = "100%";
    browserFrame.style.width = "100%";
    browserFrame.style.height = "100%";
    browserFrame.style.transform = "";
  }

  $$("[data-zoom]").forEach((btn) => {
    const z = btn.dataset.zoom;
    const isPressed =
      (z === "fit" && state.zoomMode === "fit") ||
      (state.zoomMode === "manual" && Math.abs(Number(z) - state.manualScale) < 0.01);
    btn.setAttribute("aria-pressed", String(isPressed));
  });
}

function scheduleDesktopScale() {
  if (resizeRafId) return;
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0;
    applyDesktopScale();
  });
}

function updateAddressBar(screen, customUrl) {
  addressBar.textContent = customUrl || SCREEN_URLS[screen] || SCREEN_URLS.markInput;
}

function setActiveTab(screen) {
  state.screen = screen;
  $$(".tab-btn").forEach((btn) => {
    if (btn.dataset.screen === screen) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });
  updateAddressBar(screen);
}

function syncControlsFromTokens() {
  const t = state.tokens;
  $("#tok-primary").value = t.primaryColor;
  $("#val-primary").textContent = t.primaryColor;
  $("#tok-modal-radius").value = String(t.modalRadius);
  $("#val-modal-radius").textContent = `${t.modalRadius}px`;
  $("#tok-btn-radius").value = String(t.buttonRadius);
  $("#val-btn-radius").textContent = `${t.buttonRadius}px`;
  $("#tok-max-width").value = String(t.modalMaxWidth);
  $("#val-max-width").textContent = `${t.modalMaxWidth}px`;
  $("#tok-font-size").value = String(t.fontSize);
  $("#val-font-size").textContent = `${t.fontSize}px`;
  $("#tok-backdrop").value = String(t.backdropOpacity);
  $("#val-backdrop").textContent = t.backdropOpacity.toFixed(2);
  $$("[data-swatch]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.swatch.toLowerCase() === t.primaryColor.toLowerCase()));
  });
}

function applyTokenOverrides() {
  state.tokens = sanitizeUiTokens(state.tokens);
  syncControlsFromTokens();
  const css = buildPreviewCssOverrides(state.tokens);
  postToSandbox({ type: "apply-css", css });
}

function loadScreen(screen, autoRun = true, scenario = "") {
  setActiveTab(screen);
  state.ready = false;
  const params = new URLSearchParams({
    screen,
    autorun: autoRun ? "1" : "0",
    t: String(Date.now()),
  });
  if (scenario) params.set("scenario", scenario);
  iframe.src = `/preview/sandbox.html?${params.toString()}`;
}

async function initVersion() {
  try {
    const res = await fetch("/preview/api/version");
    const ver = await res.json();
    versionBadge.textContent = ver.file_tag || `v${ver.version_name || "dev"}`;
  } catch (_) {
    versionBadge.textContent = "preview";
  }
}

// Unified sidebar collapse (desktop) & slide-out drawer (mobile) controls
drawerToggleBtn?.addEventListener("click", () => {
  if (isMobileLayout()) {
    setDrawerOpen(!document.body.classList.contains("drawer-open"));
  } else {
    setSidebarCollapsed(!state.sidebarCollapsed);
  }
});
drawerCloseBtn?.addEventListener("click", () => setDrawerOpen(false));
drawerBackdrop?.addEventListener("click", () => setDrawerOpen(false));

document.addEventListener("keydown", (e) => {
  const tag = e.target?.tagName;
  const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable;
  if (e.key === "Escape" && isMobileLayout() && document.body.classList.contains("drawer-open")) {
    setDrawerOpen(false);
    return;
  }
  if (!isTyping && (e.ctrlKey || e.metaKey) && (e.key === "\\" || e.code === "Backslash")) {
    e.preventDefault();
    if (isMobileLayout()) {
      setDrawerOpen(!document.body.classList.contains("drawer-open"));
    } else {
      setSidebarCollapsed(!state.sidebarCollapsed);
    }
  }
});

if (typeof mobileQuery.addEventListener === "function") {
  mobileQuery.addEventListener("change", () => {
    if (!isMobileLayout()) {
      document.body.classList.remove("drawer-open");
      if (drawerBackdrop) drawerBackdrop.hidden = true;
    }
    syncSidebarUi();
    scheduleDesktopScale();
  });
}

// Screen tabs
$$(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => loadScreen(btn.dataset.screen, true));
});

// Topbar & Chrome actions
$("#btn-run-tool").addEventListener("click", () => {
  postToSandbox({ type: "run-tool" });
  setStatus("Đã chạy lại tool trong khung Desktop.");
});
$("#btn-ext-icon").addEventListener("click", () => {
  postToSandbox({ type: "run-tool" });
});
$("#btn-reset-mock").addEventListener("click", () => {
  loadScreen(state.screen, true);
  setStatus("Đã khôi phục dữ liệu 15 SV mẫu.");
});

// Quick scenarios
$$("[data-scenario]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const sc = btn.dataset.scenario;
    setDrawerOpen(false);
    if (state.screen !== "markInput") {
      loadScreen("markInput", true, sc);
    } else {
      postToSandbox({ type: "run-scenario", scenario: sc });
    }
    setStatus("Đã tải kịch bản mẫu.");
  });
});

// Zoom bar controls
$$("[data-zoom]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const z = btn.dataset.zoom;
    if (z === "fit") {
      state.zoomMode = "fit";
    } else {
      state.zoomMode = "manual";
      state.manualScale = Number(z) || 1;
    }
    applyDesktopScale();
  });
});

$("#btn-zoom-out")?.addEventListener("click", () => {
  const { width: availW, height: availH } = getStableStageSize();
  const current = computeDesktopPreviewScale({
    containerWidth: availW,
    containerHeight: availH,
    desktopWidth: state.desktopWidth,
    desktopHeight: state.desktopHeight,
    mode: state.zoomMode,
    manualScale: state.manualScale,
  }).scale;
  state.zoomMode = "manual";
  state.manualScale = Math.max(DESKTOP_VIEWPORT.minScale, Number((current - 0.1).toFixed(2)));
  applyDesktopScale();
});

$("#btn-zoom-in")?.addEventListener("click", () => {
  const { width: availW, height: availH } = getStableStageSize();
  const current = computeDesktopPreviewScale({
    containerWidth: availW,
    containerHeight: availH,
    desktopWidth: state.desktopWidth,
    desktopHeight: state.desktopHeight,
    mode: state.zoomMode,
    manualScale: state.manualScale,
  }).scale;
  state.zoomMode = "manual";
  state.manualScale = Math.min(DESKTOP_VIEWPORT.maxScale, Number((current + 0.1).toFixed(2)));
  applyDesktopScale();
});

// UI Token controls
$("#tok-primary").addEventListener("input", (e) => {
  state.tokens.primaryColor = e.target.value;
  applyTokenOverrides();
});
$$("[data-swatch]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.tokens.primaryColor = btn.dataset.swatch;
    applyTokenOverrides();
  });
});
$("#tok-modal-radius").addEventListener("input", (e) => {
  state.tokens.modalRadius = Number(e.target.value);
  applyTokenOverrides();
});
$("#tok-btn-radius").addEventListener("input", (e) => {
  state.tokens.buttonRadius = Number(e.target.value);
  applyTokenOverrides();
});
$("#tok-max-width").addEventListener("input", (e) => {
  state.tokens.modalMaxWidth = Number(e.target.value);
  applyTokenOverrides();
});
$("#tok-font-size").addEventListener("input", (e) => {
  state.tokens.fontSize = Number(e.target.value);
  applyTokenOverrides();
});
$("#tok-backdrop").addEventListener("input", (e) => {
  state.tokens.backdropOpacity = Number(e.target.value);
  applyTokenOverrides();
});

$("#btn-reset-tokens").addEventListener("click", () => {
  state.tokens = { ...DEFAULT_UI_TOKENS };
  applyTokenOverrides();
  setStatus("Đã khôi phục token mặc định.");
});

$("#btn-copy-tokens").addEventListener("click", async () => {
  const txt = formatTokenDiffSnippet(state.tokens);
  try {
    await navigator.clipboard.writeText(txt);
    setStatus("Đã copy thông số UI tokens vào clipboard.");
  } catch (_) {
    window.prompt("Copy thông số UI tokens:", txt);
  }
});

// Desktop viewport width presets
$$("[data-vp]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const vp = Number(btn.dataset.vp) || DESKTOP_VIEWPORT.width;
    state.desktopWidth = vp;
    $$("[data-vp]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    applyDesktopScale();
    setDrawerOpen(false);
  });
});

// Listen for messages from sandbox iframe
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return;
  const data = event.data;
  if (!data || data.source !== "tdy-preview-sandbox") return;
  if (data.type === "ready") {
    state.ready = true;
    applyTokenOverrides();
  } else if (data.type === "navigated") {
    if (data.screen) setActiveTab(data.screen);
    if (data.url) updateAddressBar(state.screen, data.url);
  } else if (data.type === "status" && data.message) {
    setStatus(data.message);
  }
});

// Auto-rescale on resize / orientation change (observe scrollbar-free .stage to prevent feedback loops)
if (typeof ResizeObserver !== "undefined" && stage) {
  const ro = new ResizeObserver(scheduleDesktopScale);
  ro.observe(stage);
}
window.addEventListener("resize", scheduleDesktopScale);

state.sidebarCollapsed = readSidebarPreference();
syncSidebarUi();
syncControlsFromTokens();
initVersion();
applyDesktopScale();
loadScreen("markInput", true);
