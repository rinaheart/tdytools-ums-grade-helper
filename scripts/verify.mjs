import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = process.cwd();
const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const distDir = path.join(ROOT, "dist");
const extDir = path.join(distDir, "extension");

console.log("=== 1. MANIFEST V3 & EXTENSION AUDIT ===");
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, pkgVer.version);
assert.equal(manifest.version_name, pkgVer.version_name);
assert(manifest.name.length <= 75, "CWS name must be <= 75 chars");
assert(manifest.short_name.length <= 12, "CWS short_name must be <= 12 chars");
assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
assert.equal(manifest.host_permissions, undefined, "Should not request host_permissions when activeTab suffices");
for (const icon of ["icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
  assert(fs.existsSync(path.join(extDir, "icons", icon)), `Missing ${icon}`);
}
new vm.Script(fs.readFileSync(path.join(extDir, "background.js"), "utf8"));
new vm.Script(fs.readFileSync(path.join(extDir, "content.js"), "utf8"));
const zipPath = path.join(distDir, `TdyTools-UMS-Grade-Helper-${pkgVer.file_tag}.zip`);
assert(fs.existsSync(zipPath) && fs.statSync(zipPath).size > 5000, "Extension ZIP missing or too small");
console.log("PASS: Manifest V3, icons, syntax, and ZIP verified");

console.log("=== 2. BOOKMARKLET STATIC & SYNTAX AUDIT ===");
const bmPath = path.join(distDir, `NhapDiem_${pkgVer.file_tag}_Bookmarklet.js`);
const bm = fs.readFileSync(bmPath, "utf8");
assert(bm.startsWith("javascript:"), "Must start with javascript:");
assert(!/[\r\n]/.test(bm), "Must be single line");
assert(!/%[0-9A-Fa-f]{2}/.test(bm), "Must have 0 %XX sequences");
assert(!/[^\x20-\x7E]/.test(bm), "Must be pure printable ASCII");
assert(bm.length < 65536, `Bookmarklet length ${bm.length} exceeds 64KB safety limit`);
new vm.Script(bm.slice("javascript:".length));
console.log(`PASS: Bookmarklet OK (${bm.length} chars, 1 line, 0 %XX, 0 non-ASCII)`);

console.log("=== 3. CORE LOGIC REGRESSION AUDIT ===");
const coreSrc = fs.readFileSync(path.join(extDir, "content.js"), "utf8");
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
assert(coreSrc.includes('status = "zero_conflict"'), "Missing zero_conflict warning status");
assert(coreSrc.includes("const noChanges = cntNew + cntOverwrite === 0;"), "Missing noChanges save-button lock");
assert(coreSrc.includes("const changedCols = activeCols.filter"), "Missing changedCols POST filter");
assert(coreSrc.includes("const excelRowNum = rIdx + 1 + (st.skippedHeader ? 1 : 0);"), "Missing exact Excel row numbering");
console.log("PASS: Core regression checks (including 16:00 zero_conflict, noChanges lock, Excel row number) passed");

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
