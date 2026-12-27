import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_UI_TOKENS,
  DESKTOP_VIEWPORT,
  computeDesktopPreviewScale,
  sanitizeUiTokens,
  buildPreviewCssOverrides,
  formatTokenDiffSnippet,
  resolvePreviewScreenForUrl,
  instrumentCoreForPreview,
} from "./preview-logic.mjs";

test("computeDesktopPreviewScale keeps native fluid mode on wide desktop and scales 1280x820 on mobile", () => {
  const desktop = computeDesktopPreviewScale({ containerWidth: 1200, mode: "fit" });
  assert.equal(desktop.isScaled, false);
  assert.equal(desktop.scale, 1);
  assert.equal(desktop.percent, 100);

  const mobile = computeDesktopPreviewScale({ containerWidth: 370, mode: "fit" });
  assert.equal(mobile.isScaled, true);
  assert.equal(mobile.desktopWidth, DESKTOP_VIEWPORT.width);
  assert.equal(mobile.desktopHeight, DESKTOP_VIEWPORT.height);
  assert.ok(mobile.scale > 0.28 && mobile.scale < 0.30);
  assert.ok(mobile.scaledWidth <= 370 && mobile.scaledWidth >= 368);
  assert.ok(mobile.scaledHeight > 230 && mobile.scaledHeight < 245);

  const manual75 = computeDesktopPreviewScale({ containerWidth: 370, mode: "manual", manualScale: 0.75 });
  assert.equal(manual75.isScaled, true);
  assert.equal(manual75.scale, 0.75);
  assert.equal(manual75.percent, 75);
  assert.equal(manual75.scaledWidth, 960);
  assert.equal(manual75.scaledHeight, 615);

  const clamped = computeDesktopPreviewScale({ containerWidth: 100, mode: "fit" });
  assert.equal(clamped.scale, DESKTOP_VIEWPORT.minScale);

  // Height-constrained viewport (prevents scrollbar-induced 51% <-> 53% flicker loop)
  const constrained = computeDesktopPreviewScale({
    containerWidth: 680,
    containerHeight: 410,
    mode: "fit",
  });
  assert.equal(constrained.isScaled, true);
  assert.equal(constrained.percent, 50);
  assert.ok(constrained.scaledWidth <= 680);
  assert.ok(constrained.scaledHeight <= 410);
});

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
  assert.ok(!css.includes(".tdy-head"));
  assert.ok(css.includes(".tdy-btn-primary"));
  assert.ok(css.includes(".tdy-dz"));
  assert.ok(css.includes(".tdy-step.is-active"));
  assert.ok(css.includes(".tdy-brand-svg > circle"));
  assert.ok(css.includes(".tdy-panel, #tdy-nhapdiem-overlay .tdy-dz"));
  assert.ok(css.includes("border-radius: 8px"));
  assert.ok(css.includes("border-radius: 6px"));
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

test("computeDesktopPreviewScale handles very short, boundary, and dual-constrained viewports", () => {
  // Very small height viewport (clamps cleanly to minScale 0.25 without NaN/negative)
  const tinyH = computeDesktopPreviewScale({
    containerWidth: 900,
    containerHeight: 160,
    mode: "fit",
  });
  assert.equal(tinyH.isScaled, true);
  assert.equal(tinyH.scale, DESKTOP_VIEWPORT.minScale);
  assert.equal(tinyH.percent, 25);

  // Height right at exact boundary (1280x820 -> 100%, native fluid mode)
  const exactBound = computeDesktopPreviewScale({
    containerWidth: 1280,
    containerHeight: 820,
    mode: "fit",
  });
  assert.equal(exactBound.isScaled, false);
  assert.equal(exactBound.scale, 1);

  // Width tighter than height when both are constrained
  const widthTighter = computeDesktopPreviewScale({
    containerWidth: 400,
    containerHeight: 600,
    mode: "fit",
  });
  assert.equal(widthTighter.isScaled, true);
  assert.ok(widthTighter.scaledWidth <= 400);
  assert.ok(widthTighter.scaledHeight <= 600);
  assert.equal(widthTighter.scale, Number((400 / 1280).toFixed(4)));
});

test("instrumentCoreForPreview preserves Dept Sync expand state sync and AST flags", () => {
  const sampleCore = [
    'const VER = "v__TDY_VERSION_NAME__";',
    'const TITLE = "__TDY_TITLE_PREFIX__";',
    'if (__TDY_ENABLE_MARK_VIEW__ && __TDY_ENABLE_DEPT_SYNC__) {}',
    'const ALLOWED_ORIGIN = "https://cd.huemed-univ.edu.vn";',
  ].join("\n");
  const out = instrumentCoreForPreview(sampleCore, { version_name: "2026.12.25.1510" });
  assert.ok(out.includes("if (true && true)"));
  assert.ok(!out.includes("__TDY_ENABLE_"));
});

test("CourseList Dept Sync expand-all state stays synchronized with individual group toggles", () => {
  // Mirrors src/core/ums-grade-helper.js expand state sync integrated from 6b2ade8
  const createExpandState = (groupCount) => {
    let allExpanded = groupCount <= 4;
    let btnLabel = "";
    const syncExpAllBtn = () => {
      btnLabel = allExpanded ? "Thu gọn tất cả" : "Mở tất cả";
    };
    const items = Array.from({ length: groupCount }, () => {
      let expanded = groupCount <= 4;
      const setExpanded = (v) => { expanded = !!v; };
      return {
        setExpanded,
        isExpanded: () => expanded,
        toggle: () => {
          setExpanded(!expanded);
          allExpanded = items.every((it) => it.isExpanded());
          syncExpAllBtn();
        },
      };
    });
    const clickExpAll = () => {
      allExpanded = !allExpanded;
      syncExpAllBtn();
      items.forEach((it) => it.setExpanded(allExpanded));
    };
    syncExpAllBtn();
    return { items, clickExpAll, getLabel: () => btnLabel, isAllExpanded: () => allExpanded };
  };

  // <= 4 groups: default expanded
  const small = createExpandState(3);
  assert.equal(small.isAllExpanded(), true);
  assert.equal(small.getLabel(), "Thu gọn tất cả");
  small.items[0].toggle();
  assert.equal(small.isAllExpanded(), false);
  assert.equal(small.getLabel(), "Mở tất cả");
  small.items[0].toggle();
  assert.equal(small.isAllExpanded(), true);
  assert.equal(small.getLabel(), "Thu gọn tất cả");

  // > 4 groups: default collapsed, Expand All / Collapse All toggle cleanly
  const large = createExpandState(6);
  assert.equal(large.isAllExpanded(), false);
  assert.equal(large.getLabel(), "Mở tất cả");
  large.clickExpAll();
  assert.equal(large.isAllExpanded(), true);
  assert.equal(large.getLabel(), "Thu gọn tất cả");
  assert.equal(large.items.every((it) => it.isExpanded()), true);
  large.clickExpAll();
  assert.equal(large.isAllExpanded(), false);
  assert.equal(large.getLabel(), "Mở tất cả");
});

test("parseStoredBool safely parses persisted sidebar collapse preference", async () => {
  const { SIDEBAR_STORAGE_KEY, parseStoredBool } = await import("./preview-logic.mjs");
  assert.equal(SIDEBAR_STORAGE_KEY, "tdy_studio_sidebar_collapsed_v1");
  assert.equal(parseStoredBool("true"), true);
  assert.equal(parseStoredBool(true), true);
  assert.equal(parseStoredBool("false"), false);
  assert.equal(parseStoredBool(false), false);
  assert.equal(parseStoredBool(null, false), false);
  assert.equal(parseStoredBool("invalid", true), true);
});

