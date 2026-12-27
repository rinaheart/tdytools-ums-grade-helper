import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.cwd();
const bgSrc = fs.readFileSync(path.join(ROOT, "src/adapters/extension/background.js"), "utf8");
const manifestTpl = JSON.parse(fs.readFileSync(path.join(ROOT, "src/adapters/extension/manifest.template.json"), "utf8"));
const coreSrc = fs.readFileSync(path.join(ROOT, "src/core/ums-grade-helper.js"), "utf8");

test("AUD-33.2: MV3 manifest template and background.js enforce least privilege, ISOLATED default world, and exact origin gating", () => {
  assert.equal(manifestTpl.manifest_version, 3);
  assert.deepEqual(manifestTpl.permissions, ["activeTab", "scripting"]);
  assert.equal(manifestTpl.host_permissions, undefined, "Must not declare host_permissions");
  assert.equal(manifestTpl.content_scripts, undefined, "Must not auto-inject via static content_scripts");
  assert.equal(manifestTpl.web_accessible_resources, undefined, "Must not expose web_accessible_resources");
  assert.ok(!JSON.stringify(manifestTpl).includes("<all_urls>"), "Must not reference <all_urls>");

  // Execution world: either omitted (Chrome MV3 default ISOLATED) or explicit ISOLATED — never MAIN
  assert.ok(!/world\s*:\s*["']MAIN["']/.test(bgSrc), "background.js must never inject into MAIN world");
  assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(/.test(bgSrc), "background.js must not execute dynamic code");
  assert.equal((bgSrc.match(/chrome\.scripting\.executeScript/g) || []).length, 1);
  assert.ok(bgSrc.includes("chrome.action.onClicked.addListener"), "Injection must be gated strictly on user action click");
  assert.ok(!bgSrc.includes("chrome.tabs.query"), "Must not enumerate other tabs");

  // Validate isAllowedTabUrl exact origin matching across adversarial URLs
  const fnMatch = bgSrc.match(/const ALLOWED_ORIGIN = [\s\S]*?function isAllowedTabUrl[\s\S]*?\n\}/);
  assert.ok(fnMatch, "Missing isAllowedTabUrl in background.js");
  const isAllowedTabUrl = vm.runInNewContext(`${fnMatch[0]}; isAllowedTabUrl;`, { URL });
  assert.equal(isAllowedTabUrl("https://cd.huemed-univ.edu.vn/giangvien/Teaching/CourseList"), true);
  assert.equal(isAllowedTabUrl("http://cd.huemed-univ.edu.vn/giangvien/Teaching/CourseList"), false);
  assert.equal(isAllowedTabUrl("https://cd.huemed-univ.edu.vn.evil.example/"), false);
  assert.equal(isAllowedTabUrl("https://evil.example/?next=https://cd.huemed-univ.edu.vn/"), false);
  assert.equal(isAllowedTabUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedTabUrl("chrome://extensions"), false);
  assert.equal(isAllowedTabUrl(""), false);
  assert.equal(isAllowedTabUrl(null), false);
});

test("AUD-33.4: core runtime enforces security boundary (zero MAIN-world script injection, zero Trusted Types default policy, zero page-window globals)", () => {
  assert.ok(!/createElement\s*\(\s*["']script["']\s*\)/i.test(coreSrc), "Core must not inject <script> tags into page world");
  assert.ok(!/\.(innerHTML|outerHTML)\s*=/.test(coreSrc), "Core must not assign innerHTML/outerHTML");
  assert.ok(!/\b(insertAdjacentHTML|document\.write|eval)\s*\(/.test(coreSrc), "Core must not call unsafe HTML/code sinks");
  assert.ok(!/\bnew\s+Function\s*\(/.test(coreSrc), "Core must not use new Function");
  assert.ok(!/trustedTypes\.createPolicy/i.test(coreSrc), "Core must not create Trusted Types policies in page world");

  // Only permitted window.* access is window.open(..., "_blank", "noopener,noreferrer")
  const windowRefs = coreSrc.match(/\bwindow\.[A-Za-z0-9_$]+/g) || [];
  assert.deepEqual(windowRefs, ["window.open"], `Unexpected window.* access in core: ${windowRefs.join(", ")}`);
  assert.ok(coreSrc.includes('"noopener,noreferrer"'), "window.open must enforce noopener,noreferrer");

  // Isolated-world fallbacks exist when page-world UMS functions are unreachable
  assert.ok(coreSrc.includes('qs(\'button[onclick*="teaching_LuuDiemQTHT"]\')'), "Missing isolated-world DOM fallback for teaching_LuuDiemQTHT");
  assert.ok(coreSrc.includes('document.querySelector(\'[onclick*="teaching_NhapCauHinhDiem"]\')'), "Missing isolated-world DOM fallback for teaching_NhapCauHinhDiem");
});

test("AUD-33.1: P0-04 classifications and GitHub Closeout Addendum are reconciled consistently across audit docs", () => {
  const csrfDoc = fs.readFileSync(path.join(ROOT, "docs/audit/CSRF-CONTRACT.md"), "utf8");
  const aud32c = fs.readFileSync(path.join(ROOT, "docs/audit/AUD-32C-REPORT.md"), "utf8");
  const aud31 = fs.readFileSync(path.join(ROOT, "docs/audit/AUD-31-REPORT.md"), "utf8");
  const changelog = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");

  assert.ok(csrfDoc.includes("P0-04 Source + DOM`: **VERIFIED**") || csrfDoc.includes("`P0-04 Source + DOM`: **VERIFIED**"));
  assert.ok(csrfDoc.includes("`P0-04 Global AJAX Hooks`: **VERIFIED**"));
  assert.ok(csrfDoc.includes("`P0-04 Live POST Write (Wire Capture)`: **NOT VERIFIED**"));

  // AUD-32C GitHub Closeout Addendum preserves original workspace notice & records commit 7f81d22 + CI Run #10
  assert.ok(aud32c.includes("7f81d22c53645f86b04b8fa8675ac5616e0d5796"));
  assert.ok(aud32c.includes("52062172842"));
  assert.ok(aud32c.includes("không chứa thư mục `.git`"), "Must preserve original AUD-32C workspace note");
  assert.ok(aud32c.includes("| `P0-04 Source + DOM` | **VERIFIED** |"));
  assert.ok(aud32c.includes("| `P0-04 Global AJAX Hooks — Source/DOM inventory` | **VERIFIED** |"));
  assert.ok(aud32c.includes("| `P0-04 Live POST Write — Wire Capture` | **NOT VERIFIED** |"));

  // AUD-31 Addendum & CHANGELOG aligned without elevating Live POST Write
  assert.ok(aud31.includes("`P0-04 Global AJAX Hooks — Source/DOM inventory`: **`VERIFIED`**"));
  assert.ok(aud31.includes("`P0-04 Live POST Write — Wire Capture`: **`NOT VERIFIED`**"));
  assert.ok(changelog.includes("`P0-04 Global AJAX Hooks — Source/DOM inventory` = `VERIFIED`"));
  assert.ok(changelog.includes("`P0-04 Live POST Write — Wire Capture` = `NOT VERIFIED`"));
});
