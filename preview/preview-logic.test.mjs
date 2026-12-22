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

test("buildPreviewCssOverrides applies UMS flat theme tokens and scoped class selectors", () => {
  const css = buildPreviewCssOverrides({
    primaryColor: "#062F3C",
    modalRadius: 6,
    buttonRadius: 4,
    modalMaxWidth: 920,
    fontSize: 13,
    backdropOpacity: 0.45,
  });
  assert.ok(css.includes("#062f3c"));
  assert.ok(css.includes(".tdy-box"));
  assert.ok(css.includes(".tdy-head"));
  assert.ok(css.includes(".tdy-btn-primary"));
  assert.ok(css.includes("border-radius: 6px"));
  assert.ok(css.includes("border-radius: 4px"));
  assert.ok(css.includes("920px"));
  assert.ok(css.includes("rgba(0, 0, 0, 0.45)"));
});

test("formatTokenDiffSnippet includes all edited token values", () => {
  const txt = formatTokenDiffSnippet({ primaryColor: "#0f524c", modalRadius: 2 });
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
