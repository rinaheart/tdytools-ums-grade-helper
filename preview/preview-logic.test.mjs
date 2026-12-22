import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_UI_TOKENS,
  sanitizeUiTokens,
  buildPreviewCssOverrides,
  formatTokenDiffSnippet,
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

test("buildPreviewCssOverrides applies academic low-radius tokens and serialized rgb selectors", () => {
  const css = buildPreviewCssOverrides({
    primaryColor: "#0F524C",
    modalRadius: 4,
    buttonRadius: 2,
    modalMaxWidth: 900,
    fontSize: 13,
    backdropOpacity: 0.48,
  });
  assert.ok(css.includes("#0f524c"));
  assert.ok(css.includes("rgb(27, 54, 93)"));
  assert.ok(css.includes("border-radius: 4px"));
  assert.ok(css.includes("border-radius: 2px"));
  assert.ok(css.includes("900px"));
  assert.ok(css.includes("rgba(20, 25, 35, 0.48)"));
});

test("formatTokenDiffSnippet includes all edited token values", () => {
  const txt = formatTokenDiffSnippet({ primaryColor: "#0f524c", modalRadius: 2 });
  assert.ok(txt.includes("#0f524c"));
  assert.ok(txt.includes("2px"));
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
  // Verify original file on disk was NOT mutated
  assert.ok(raw.includes('const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";'));
  assert.ok(!raw.includes("__TDY_PREVIEW_FETCH__"));
});
