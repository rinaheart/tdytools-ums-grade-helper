import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_UI_TOKENS,
  sanitizeUiTokens,
  buildPreviewCssOverrides,
  formatTokenDiffSnippet,
  resolvePreviewScreenForUrl,
  instrumentCoreForPreview,
} from "./preview-logic.mjs";

test("sanitizeUiTokens clamps out-of-range values and rejects invalid hex colors", () => {
  const safe = sanitizeUiTokens({
    primaryColor: "red; background:url(javascript:alert(1))",
    modalRadius: 999,
    buttonRadius: -5,
    modalMaxWidth: 200,
    fontSize: 42,
    backdropOpacity: 2,
  });
  assert.equal(safe.primaryColor, DEFAULT_UI_TOKENS.primaryColor);
  assert.equal(safe.modalRadius, 16);
  assert.equal(safe.buttonRadius, 0);
  assert.equal(safe.modalMaxWidth, 640);
  assert.equal(safe.fontSize, 16);
  assert.equal(safe.backdropOpacity, 0.85);
});

test("buildPreviewCssOverrides applies Variant C Hybrid tokens without painting over light .tdy-head", () => {
  assert.equal(DEFAULT_UI_TOKENS.primaryColor, "#0b5d56");
  assert.equal(DEFAULT_UI_TOKENS.modalRadius, 8);
  assert.equal(DEFAULT_UI_TOKENS.buttonRadius, 6);
  const css = buildPreviewCssOverrides({
    primaryColor: "#0B5D56",
    modalRadius: 8,
    buttonRadius: 6,
    modalMaxWidth: 920,
    fontSize: 13,
    backdropOpacity: 0.45,
  });
  assert.ok(css.includes("#0b5d56"));
  assert.ok(css.includes("border-top-color: #0b5d56"));
  assert.ok(css.includes(".tdy-brand-svg > circle { fill: #0b5d56 !important; }"));
  assert.ok(css.includes(".tdy-panel, #tdy-nhapdiem-overlay .tdy-dz { border-radius: 8px !important; }"));
  assert.ok(!css.includes(".tdy-head"));
  assert.ok(css.includes(".tdy-btn-primary"));
  assert.ok(css.includes(".tdy-dz"));
  assert.ok(css.includes(".tdy-step.is-active"));
  assert.ok(css.includes(".tdy-sel { border-radius: 6px !important; }"));
  assert.ok(css.includes("920px"));
  assert.ok(css.includes("rgba(15, 23, 42, 0.45)"));
});

test("formatTokenDiffSnippet includes Variant C label and edited token values", () => {
  const txt = formatTokenDiffSnippet({ primaryColor: "#0f524c", modalRadius: 2 });
  assert.ok(txt.includes("Variant C"));
  assert.ok(txt.includes("#0f524c"));
  assert.ok(txt.includes("2px"));
});

test("resolvePreviewScreenForUrl maps UMS routes to sandbox screens safely", () => {
  assert.equal(resolvePreviewScreenForUrl("/giangvien/Teaching/CourseList"), "courseList");
  assert.equal(
    resolvePreviewScreenForUrl("https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/2026-2027.1.SIN204.001/"),
    "markInput"
  );
  assert.equal(
    resolvePreviewScreenForUrl("/giangvien/Teaching/MiddleCourseMark/2026-2027.1.SIN204.001/"),
    "markView"
  );
  assert.equal(resolvePreviewScreenForUrl("/giangvien/TimeTable"), "other");
  assert.equal(resolvePreviewScreenForUrl("https://example.com/unknown"), null);
  assert.equal(resolvePreviewScreenForUrl(""), null);
});

test("instrumentCoreForPreview transforms real core source cleanly without leaving placeholders", () => {
  const raw = fs.readFileSync(path.join(process.cwd(), "src/core/ums-grade-helper.js"), "utf8");
  const ver = JSON.parse(fs.readFileSync(path.join(process.cwd(), "version.json"), "utf8"));
  const out = instrumentCoreForPreview(raw, ver);
  assert.ok(!out.includes("__TDY_VERSION_NAME__"));
  assert.ok(!out.includes("__TDY_TITLE_PREFIX__"));
  assert.ok(out.includes("window.__TDY_PREVIEW_ORIGIN__"));
  assert.ok(out.includes("window.__TDY_PREVIEW_PATH__"));
  assert.ok(out.includes("window.__TDY_PREVIEW_FETCH__"));
  assert.ok(out.includes("window.__TDY_PREVIEW_NAVIGATE__"));
  assert.ok(out.includes("window.__TDY_PREVIEW_RELOAD__"));
  // Verify original file on disk was NOT mutated
  assert.ok(raw.includes('const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";'));
  assert.ok(!raw.includes("__TDY_PREVIEW_FETCH__"));
  assert.ok(!raw.includes("__TDY_PREVIEW_NAVIGATE__"));
});
