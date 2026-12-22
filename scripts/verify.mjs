import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = process.cwd();
const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const distDir = path.join(ROOT, "dist");
const extDir = path.join(distDir, "extension");

console.log("=== 1. MANIFEST V3 & EXTENSION AUDIT ===");
const manifestRaw = fs.readFileSync(path.join(extDir, "manifest.json"), "utf8");
assert(!manifestRaw.includes("__TDY_"), "Unresolved __TDY_ placeholder in manifest.json");
const manifest = JSON.parse(manifestRaw);
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, pkgVer.version);
assert.equal(manifest.version_name, pkgVer.version_name);
assert(
  /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(manifest.version) &&
    manifest.version.split(".").every((n) => Number(n) >= 0 && Number(n) <= 65535),
  "CWS version must be 1-4 dot-separated integers (0..65535) with no leading zeros"
);
assert(manifest.name.length <= 75, "CWS name must be <= 75 chars");
assert(manifest.short_name.length <= 12, "CWS short_name must be <= 12 chars");
assert(manifest.description.length <= 132, "CWS description must be <= 132 chars");
assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
assert.equal(manifest.host_permissions, undefined, "Should not request host_permissions when activeTab suffices");
for (const icon of ["icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
  assert(fs.existsSync(path.join(extDir, "icons", icon)), `Missing ${icon}`);
}
const bgSrc = fs.readFileSync(path.join(extDir, "background.js"), "utf8");
const coreSrc = fs.readFileSync(path.join(extDir, "content.js"), "utf8");
new vm.Script(bgSrc);
new vm.Script(coreSrc);

// Strict release isolation: ensure zero dev/preview files enter dist/extension
const packedFiles = [];
(function walkExt(dir, base = "") {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = base ? base + "/" + name : name;
    if (fs.statSync(full).isDirectory()) walkExt(full, rel);
    else packedFiles.push(rel);
  }
})(extDir);
assert.deepEqual(
  packedFiles,
  [
    "background.js",
    "content.js",
    "icons/icon128.png",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "manifest.json"
  ],
  `Unexpected files in dist/extension: ${packedFiles.join(", ")}`
);

const zipPath = path.join(distDir, `TdyTools-UMS-Grade-Helper-${pkgVer.file_tag}.zip`);
assert(fs.existsSync(zipPath) && fs.statSync(zipPath).size > 5000, "Extension ZIP missing or too small");
console.log("PASS: Manifest V3, CWS version/limits, icons, release isolation, syntax, and ZIP verified");

console.log("=== 2. BOOKMARKLET STATIC & SYNTAX AUDIT ===");
const bmPath = path.join(distDir, `NhapDiem_${pkgVer.file_tag}_Bookmarklet.js`);
const bm = fs.readFileSync(bmPath, "utf8");
assert(bm.startsWith("javascript:"), "Must start with javascript:");
assert(!bm.includes("__TDY_"), "Unresolved __TDY_ placeholder in bookmarklet");
assert(!/[\r\n]/.test(bm), "Must be single line");
assert(!/%[0-9A-Fa-f]{2}/.test(bm), "Must have 0 %XX sequences");
assert(!/[^\x20-\x7E]/.test(bm), "Must be pure printable ASCII");
assert(bm.length < 65536, `Bookmarklet length ${bm.length} exceeds 64KB safety limit`);
new vm.Script(bm.slice("javascript:".length));
console.log(`PASS: Bookmarklet OK (${bm.length} chars, 1 line, 0 %XX, 0 non-ASCII)`);

console.log("=== 3. CORE LOGIC & SECURITY REGRESSION AUDIT ===");
assert(!coreSrc.includes("__TDY_"), "Unresolved __TDY_ placeholder in content.js");
assert(!coreSrc.includes("__TDY_PREVIEW_"), "Preview hook leaked into production content.js");
assert(!bgSrc.includes("__TDY_PREVIEW_"), "Preview hook leaked into production background.js");
for (const [label, src] of [["background.js", bgSrc], ["content.js", coreSrc]]) {
  assert(!/\.(innerHTML|outerHTML)\s*=/.test(src), `Unsafe HTML sink found in ${label}`);
  assert(!/\b(insertAdjacentHTML|document\.write|eval)\s*\(/.test(src), `Unsafe dynamic DOM/code sink found in ${label}`);
  assert(!/\bnew\s+Function\s*\(/.test(src), `Unsafe Function constructor found in ${label}`);
}
assert(bgSrc.includes("new URL(rawUrl).origin === ALLOWED_ORIGIN"), "background.js must verify exact URL origin");
assert(!bgSrc.includes("startsWith(ALLOWED_ORIGIN)"), "background.js must not use startsWith for origin validation");
assert.equal((bgSrc.match(/chrome\.scripting\.executeScript/g) || []).length, 1, "background.js must only call executeScript once (on allowed origin)");
assert(coreSrc.includes("location.origin !== ALLOWED_ORIGIN"), "content.js must enforce exact ALLOWED_ORIGIN");
assert(!coreSrc.includes('includes("huemed-univ.edu.vn")'), "content.js must not use substring hostname matching");
assert(coreSrc.includes("MAX_XLSX_BYTES") && coreSrc.includes("MAX_XML_BYTES") && coreSrc.includes("MAX_XLSX_COLS"), "Missing XLSX/ZIP resource safety limits");
assert(coreSrc.includes('document.querySelector(\'[onclick*="teaching_NhapCauHinhDiem"]\')'), "Missing MV3 isolated-world fallback for teaching_NhapCauHinhDiem");

const fnEmpty = coreSrc.match(/const isExistingScoreEmpty = (\([\s\S]*?\n\s*\});/);
assert(fnEmpty, "Missing isExistingScoreEmpty");
const isExistingScoreEmpty = vm.runInNewContext(`(${fnEmpty[1]})`);
assert.equal(isExistingScoreEmpty(""), true);
assert.equal(isExistingScoreEmpty("0"), true);
assert.equal(isExistingScoreEmpty("0.0"), true);
assert.equal(isExistingScoreEmpty("-1.0"), true);
assert.equal(isExistingScoreEmpty("6.5"), false);
assert(coreSrc.includes("matchRate < 0.8"), "Missing 80% wrong-class hard block");
assert(coreSrc.includes("MSSV (File)"), "Missing MSSV (File) column in preview");
assert(coreSrc.includes("skippedDisabledKts"), "Missing skippedDisabledKts notice");
assert(coreSrc.includes("sheet\\d+\\.xml"), "Missing sheet*.xml fallback");
assert(coreSrc.includes('t === "inlineStr"'), "Missing inlineStr support");
const fnNormScore = coreSrc.match(/const normScore = (\([\s\S]*?\n\s*\});/);
assert(fnNormScore, "Missing normScore");
const normScore = (v) => ({ ...vm.runInNewContext(`(${fnNormScore[1]})`)(v) });
assert.deepEqual(normScore(""), { ok: true, empty: true, val: "", multiDec: false });
assert.deepEqual(normScore("   "), { ok: true, empty: true, val: "", multiDec: false });
assert.deepEqual(normScore("0"), { ok: true, empty: false, val: "0", multiDec: false });
assert.deepEqual(normScore("0.0"), { ok: true, empty: false, val: "0.0", multiDec: false });
assert.deepEqual(normScore("8,5"), { ok: true, empty: false, val: "8.5", multiDec: false });
assert.equal(normScore("10.5").ok, false);
assert.equal(normScore("vắng").ok, false);
assert(!coreSrc.includes('status = "zero_conflict"'), "zero_conflict must be removed so explicit 0 assigns 0 points");
assert(!coreSrc.includes("skipZeroChk"), "skipZeroChk must be removed so only blank Excel cells are skipped");
assert(coreSrc.includes("const noChanges = cntNew + cntOverwrite === 0;"), "Missing noChanges save-button lock");
assert(coreSrc.includes("const changedCols = activeCols.filter"), "Missing changedCols POST filter");
assert(coreSrc.includes("const excelRowNum = rIdx + 1 + (st.skippedHeader ? 1 : 0);"), "Missing exact Excel row numbering");
console.log("PASS: Core logic, CWS security, and regression checks passed");

console.log("=== 4. PUBLIC REPO PRIVACY AUDIT ===");
const forbidden = [
  /[a-zA-Z0-9._%+-]+@gmail\.com/i,
  /drive\.google\.com\/(?:drive\/folders|file\/d)\/[a-zA-Z0-9_-]{20,}/i,
  /\b\d{9}\.\d{7}\b/
];
function scanDir(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) scanDir(full);
    else if (/\.(js|mjs|json|html|md|yml|yaml|svg|txt)$/i.test(name)) {
      const txt = fs.readFileSync(full, "utf8");
      for (const re of forbidden) {
        assert(!re.test(txt), `Privacy leak (${re}) detected in ${path.relative(ROOT, full)}`);
      }
    }
  }
}
scanDir(ROOT);
console.log("PASS: 0 personal/student/private Drive data leaks across repository");
console.log("\nALL VERIFICATION CHECKS PASSED!");
