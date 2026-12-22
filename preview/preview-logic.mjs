export const DEFAULT_UI_TOKENS = Object.freeze({
  primaryColor: "#1b365d",
  modalRadius: 4,
  buttonRadius: 2,
  modalMaxWidth: 900,
  fontSize: 13,
  backdropOpacity: 0.48,
});

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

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
  return [
    `#tdy-nhapdiem-overlay { background: rgba(20, 25, 35, ${t.backdropOpacity}) !important; }`,
    `#tdy-nhapdiem-overlay > div { border-radius: ${t.modalRadius}px !important; max-width: min(${t.modalMaxWidth}px, 96vw) !important; font-size: ${t.fontSize}px !important; }`,
    `#tdy-nhapdiem-overlay [style*="color: rgb(27, 54, 93)"], #tdy-nhapdiem-overlay [style*="color:#1b365d"], #tdy-nhapdiem-overlay [style*="color: rgb(17, 51, 119)"], #tdy-nhapdiem-overlay [style*="color:#113377"] { color: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay button[style*="background: rgb(27, 54, 93)"], #tdy-nhapdiem-overlay button[style*="background:#1b365d"], #tdy-nhapdiem-overlay div[style*="background: rgb(27, 54, 93)"], #tdy-nhapdiem-overlay button[style*="background: rgb(17, 51, 119)"], #tdy-nhapdiem-overlay div[style*="background: rgb(17, 51, 119)"] { background: ${t.primaryColor} !important; }`,
    `#tdy-nhapdiem-overlay button, #tdy-nhapdiem-overlay input[type="text"], #tdy-nhapdiem-overlay textarea, #tdy-nhapdiem-overlay select { border-radius: ${t.buttonRadius}px !important; }`,
  ].join("\n");
}

export function formatTokenDiffSnippet(rawTokens = {}) {
  const t = sanitizeUiTokens(rawTokens);
  const lines = [
    "/* TdyTools UI/UX Token Values (Academic Minimalist) */",
    `Primary color (#1b365d -> ${t.primaryColor})`,
    `Modal border-radius: ${t.modalRadius}px`,
    `Control border-radius: ${t.buttonRadius}px`,
    `Modal max-width: ${t.modalMaxWidth}px`,
    `Base font-size: ${t.fontSize}px`,
    `Overlay backdrop: rgba(20,25,35,${t.backdropOpacity})`,
  ];
  return lines.join("\n");
}

export function instrumentCoreForPreview(rawSource, pkgVer) {
  if (typeof rawSource !== "string" || !rawSource.includes("__TDY_VERSION_NAME__")) {
    throw new Error("Invalid core source template");
  }
  const versionName = pkgVer?.version_name || "preview";
  return rawSource
    .replaceAll("__TDY_VERSION_NAME__", versionName)
    .replaceAll("__TDY_TITLE_PREFIX__", "TdyTools - UMS Grade Helper")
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
    );
}
