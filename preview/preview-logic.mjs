export const DEFAULT_UI_TOKENS = Object.freeze({
  primaryColor: "#0b5d56",
  modalRadius: 8,
  buttonRadius: 6,
  modalMaxWidth: 920,
  fontSize: 13,
  backdropOpacity: 0.45,
});

export const DESKTOP_VIEWPORT = Object.freeze({
  width: 1280,
  height: 820,
  autoScaleThreshold: 1120,
  minScale: 0.25,
  maxScale: 1,
});

export const SIDEBAR_STORAGE_KEY = "tdy_studio_sidebar_collapsed_v1";

export function parseStoredBool(raw, fallback = false) {
  if (raw === "true" || raw === true) return true;
  if (raw === "false" || raw === false) return false;
  return fallback;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function computeDesktopPreviewScale({
  containerWidth,
  containerHeight,
  desktopWidth = DESKTOP_VIEWPORT.width,
  desktopHeight = DESKTOP_VIEWPORT.height,
  mode = "fit",
  manualScale = 1,
  autoScaleThreshold = DESKTOP_VIEWPORT.autoScaleThreshold,
} = {}) {
  const safeContainer = Number.isFinite(Number(containerWidth)) && Number(containerWidth) > 0
    ? Number(containerWidth)
    : desktopWidth;
  const hasHeight = containerHeight !== undefined && containerHeight !== null &&
    Number.isFinite(Number(containerHeight)) && Number(containerHeight) > 0;
  const safeContainerH = hasHeight ? Number(containerHeight) : null;
  const safeDesktopW = Math.max(640, Number(desktopWidth) || DESKTOP_VIEWPORT.width);
  const safeDesktopH = Math.max(480, Number(desktopHeight) || DESKTOP_VIEWPORT.height);
  const clampScale = (v) => {
    const bounded = Math.min(DESKTOP_VIEWPORT.maxScale, Math.max(DESKTOP_VIEWPORT.minScale, v));
    return Math.floor(bounded * 10000) / 10000;
  };

  if (mode === "manual") {
    const scale = clampScale(Number(manualScale) || 1);
    return {
      isScaled: true,
      scale,
      percent: Math.round(scale * 100),
      desktopWidth: safeDesktopW,
      desktopHeight: safeDesktopH,
      scaledWidth: Math.round(safeDesktopW * scale),
      scaledHeight: Math.round(safeDesktopH * scale),
    };
  }

  // Fit / Auto mode: native fluid 100% on wide desktop screens; scaled 1280x820 desktop canvas on narrow screens
  if (safeContainer >= autoScaleThreshold) {
    return {
      isScaled: false,
      scale: 1,
      percent: 100,
      desktopWidth: safeDesktopW,
      desktopHeight: safeDesktopH,
      scaledWidth: safeContainer,
      scaledHeight: safeDesktopH,
    };
  }

  const widthRatio = safeContainer / safeDesktopW;
  const heightRatio = safeContainerH !== null ? safeContainerH / safeDesktopH : Infinity;
  const fitScale = clampScale(Math.min(widthRatio, heightRatio));
  return {
    isScaled: true,
    scale: fitScale,
    percent: Math.round(fitScale * 100),
    desktopWidth: safeDesktopW,
    desktopHeight: safeDesktopH,
    scaledWidth: Math.floor(safeDesktopW * fitScale),
    scaledHeight: Math.ceil(safeDesktopH * fitScale),
  };
}

export function sanitizeUiTokens(input = {}) {
  const clamp = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const primaryColor =
    typeof input.primaryColor === "string" && HEX_COLOR_RE.test(input.primaryColor.trim())
      ? input.primaryColor.trim().toLowerCase()
      : DEFAULT_UI_TOKENS.primaryColor;

  return {
    primaryColor,
    modalRadius: Math.round(clamp(input.modalRadius, 0, 16, DEFAULT_UI_TOKENS.modalRadius)),
    buttonRadius: Math.round(clamp(input.buttonRadius, 0, 12, DEFAULT_UI_TOKENS.buttonRadius)),
    modalMaxWidth: Math.round(clamp(input.modalMaxWidth, 640, 1160, DEFAULT_UI_TOKENS.modalMaxWidth)),
    fontSize: Number(clamp(input.fontSize, 12, 16, DEFAULT_UI_TOKENS.fontSize).toFixed(1)),
    backdropOpacity: Number(clamp(input.backdropOpacity, 0.15, 0.85, DEFAULT_UI_TOKENS.backdropOpacity).toFixed(2)),
  };
}

export function buildPreviewCssOverrides(rawTokens = {}) {
  const t = sanitizeUiTokens(rawTokens);
  const rules = [
    `#tdy-nhapdiem-overlay { background: rgba(15, 23, 42, ${t.backdropOpacity}) !important; font-size: ${t.fontSize}px !important; }`,
    `#tdy-nhapdiem-overlay .tdy-box { border-radius: ${t.modalRadius}px !important; max-width: min(${t.modalMaxWidth}px, 96vw) !important; border-top-color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-btn-primary { background: ${t.primaryColor} !important; border-color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-dz { border-color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-step.is-active { color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-step.is-active .tdy-step-num { background: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-pill.is-active, #tdy-nhapdiem-overlay .tdy-chip-on { background: ${t.primaryColor} !important; border-color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-brand-svg > circle { fill: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay .tdy-panel, #tdy-nhapdiem-overlay .tdy-dz, #tdy-nhapdiem-overlay .tdy-tbl-wrap, #tdy-nhapdiem-overlay .tdy-kpi { border-radius: ${t.modalRadius}px !important; }`,
    `#tdy-nhapdiem-overlay .tdy-btn, #tdy-nhapdiem-overlay .tdy-inp, #tdy-nhapdiem-overlay .tdy-ta, #tdy-nhapdiem-overlay .tdy-sel { border-radius: ${t.buttonRadius}px !important; }`,
  ];
  return rules.join("\n");
}

export function formatTokenDiffSnippet(rawTokens = {}) {
  const t = sanitizeUiTokens(rawTokens);
  const lines = [
    "/* TdyTools UI/UX Token Values (Variant C — TdyTools Hybrid) */",
    `Brand/Primary color (#0b5d56 -> ${t.primaryColor})`,
    `Modal border-radius: ${t.modalRadius}px`,
    `Control/Panel border-radius: ${t.buttonRadius}px`,
    `Modal max-width: ${t.modalMaxWidth}px`,
    `Base font-size: ${t.fontSize}px`,
    `Overlay backdrop: rgba(15,23,42,${t.backdropOpacity})`,
  ];
  return lines.join("\n");
}

export function resolvePreviewScreenForUrl(urlOrPath) {
  if (typeof urlOrPath !== "string" || !urlOrPath.trim()) return null;
  let pathname = urlOrPath.trim();
  try {
    pathname = new URL(pathname, "https://cd.huemed-univ.edu.vn").pathname;
  } catch (_) {
    return null;
  }
  if (/\/Teaching\/CourseList\/?/i.test(pathname)) return "courseList";
  if (/\/Teaching\/MiddleCourseMarkInput\b/i.test(pathname)) return "markInput";
  if (/\/Teaching\/MiddleCourseMark\/?/i.test(pathname)) return "markView";
  if (/^\/giangvien\b/i.test(pathname)) return "other";
  return null;
}

export function instrumentCoreForPreview(rawSource, pkgVer) {
  if (typeof rawSource !== "string" || !rawSource.includes("__TDY_VERSION_NAME__")) {
    throw new Error("Invalid core source template");
  }
  const versionName = pkgVer?.version_name || "preview";
  return rawSource
    .replaceAll("__TDY_VERSION_NAME__", versionName)
    .replaceAll("__TDY_TITLE_PREFIX__", "TdyTools - UMS Grade Helper")
    .replaceAll("__TDY_ENABLE_MARK_VIEW__", "true")
    .replaceAll("__TDY_ENABLE_DEPT_SYNC__", "true")
    .replace(
      'const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";',
      'const ALLOWED_ORIGIN = (window.__TDY_PREVIEW_ORIGIN__ || "https://cd.huemed-univ.edu.vn");'
    )
    .replace(
      "const path = location.pathname;",
      "const path = (window.__TDY_PREVIEW_PATH__ || location.pathname);"
    )
    .replaceAll(
      "await fetch(",
      "await (window.__TDY_PREVIEW_FETCH__ || window.fetch)("
    )
    .replace(
      /\blocation\.href\s*=\s*([^;]+);/g,
      "(window.__TDY_PREVIEW_NAVIGATE__ ? window.__TDY_PREVIEW_NAVIGATE__($1) : (location.href = $1));"
    )
    .replace(
      /\blocation\.reload\(\)/g,
      "(window.__TDY_PREVIEW_RELOAD__ ? window.__TDY_PREVIEW_RELOAD__() : location.reload())"
    );
}
