import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import zlib from "node:zlib";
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
const expectedPackedFiles = [
  "background.js",
  "content.js",
  "icons/icon128.png",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "manifest.json"
];
assert.deepEqual(
  packedFiles,
  expectedPackedFiles,
  `Unexpected files in dist/extension: ${packedFiles.join(", ")}`
);

// Inspect actual ZIP binary: EOCD, central directory, local headers, DOS timestamps, CRC32, and inflated bytes
const zipName = `TdyTools-UMS-Grade-Helper-${pkgVer.file_tag}.zip`;
const zipPath = path.join(distDir, zipName);
assert(fs.existsSync(zipPath) && fs.statSync(zipPath).size > 5000, "Extension ZIP missing or too small");
const zipBuf = fs.readFileSync(zipPath);
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}
function calcCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const eocdPos = zipBuf.length - 22;
assert.equal(zipBuf.readUInt32LE(eocdPos), 0x06054b50, "ZIP EOCD signature invalid");
const cdCount = zipBuf.readUInt16LE(eocdPos + 10);
const cdSize = zipBuf.readUInt32LE(eocdPos + 12);
const cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
assert.equal(cdCount, expectedPackedFiles.length, "ZIP entry count mismatch");
assert.equal(cdOffset + cdSize, eocdPos, "ZIP central directory bounds inconsistent");

const zipEntries = [];
let cdPos = cdOffset;
for (let i = 0; i < cdCount; i++) {
  assert.equal(zipBuf.readUInt32LE(cdPos), 0x02014b50, `Central directory signature invalid at entry ${i}`);
  const method = zipBuf.readUInt16LE(cdPos + 10);
  const cdTime = zipBuf.readUInt16LE(cdPos + 12);
  const cdDate = zipBuf.readUInt16LE(cdPos + 14);
  const cdCrc = zipBuf.readUInt32LE(cdPos + 16);
  const cdCompSize = zipBuf.readUInt32LE(cdPos + 20);
  const cdUncompSize = zipBuf.readUInt32LE(cdPos + 24);
  const nameLen = zipBuf.readUInt16LE(cdPos + 28);
  const extraLen = zipBuf.readUInt16LE(cdPos + 30);
  const commLen = zipBuf.readUInt16LE(cdPos + 32);
  const lfhOffset = zipBuf.readUInt32LE(cdPos + 42);
  const entryName = zipBuf.subarray(cdPos + 46, cdPos + 46 + nameLen).toString("utf8");
  cdPos += 46 + nameLen + extraLen + commLen;

  assert(!entryName.startsWith("/") && !entryName.includes(".."), `Unsafe ZIP entry path: ${entryName}`);
  assert.equal(cdTime, 0x0000, `Non-deterministic DOS time on ZIP entry ${entryName}`);
  assert.equal(cdDate, 0x0021, `Non-deterministic DOS date on ZIP entry ${entryName}`);

  assert.equal(zipBuf.readUInt32LE(lfhOffset), 0x04034b50, `Local header signature invalid for ${entryName}`);
  assert.equal(zipBuf.readUInt16LE(lfhOffset + 8), method, `Local/CD method mismatch for ${entryName}`);
  assert.equal(zipBuf.readUInt16LE(lfhOffset + 10), cdTime, `Local/CD time mismatch for ${entryName}`);
  assert.equal(zipBuf.readUInt16LE(lfhOffset + 12), cdDate, `Local/CD date mismatch for ${entryName}`);
  assert.equal(zipBuf.readUInt32LE(lfhOffset + 14), cdCrc, `Local/CD CRC32 mismatch for ${entryName}`);
  assert.equal(zipBuf.readUInt32LE(lfhOffset + 18), cdCompSize, `Local/CD compressed size mismatch for ${entryName}`);
  assert.equal(zipBuf.readUInt32LE(lfhOffset + 22), cdUncompSize, `Local/CD uncompressed size mismatch for ${entryName}`);
  const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
  const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
  const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
  const compSlice = zipBuf.subarray(dataStart, dataStart + cdCompSize);
  const inflated = method === 8 ? zlib.inflateRawSync(compSlice) : compSlice;
  assert.equal(inflated.length, cdUncompSize, `Inflated size mismatch for ${entryName}`);
  assert.equal(calcCrc32(inflated), cdCrc, `CRC32 verification failed for ${entryName}`);
  const expectedBytes = fs.readFileSync(path.join(extDir, entryName));
  assert.equal(Buffer.compare(inflated, expectedBytes), 0, `Extracted ZIP bytes differ from dist/extension/${entryName}`);
  zipEntries.push(entryName);
}
assert.deepEqual(zipEntries, expectedPackedFiles, `ZIP entry order/list mismatch: ${zipEntries.join(", ")}`);
const zipSha = crypto.createHash("sha256").update(zipBuf).digest("hex");
console.log(`PASS: Manifest V3, CWS version/limits, icons, release isolation, syntax, and ZIP extraction verified (${zipBuf.length} bytes, sha256=${zipSha})`);

console.log("=== 2. BOOKMARKLET STATIC, SYNTAX & ARTIFACT PARITY AUDIT ===");
const bmName = `NhapDiem_${pkgVer.file_tag}_Bookmarklet.js`;
const bmPath = path.join(distDir, bmName);
const bmBuf = fs.readFileSync(bmPath);
const bm = bmBuf.toString("utf8");
assert(bm.startsWith("javascript:"), "Must start with javascript:");
assert(!bm.includes("__TDY_"), "Unresolved __TDY_ placeholder in bookmarklet");
assert(!/[\r\n]/.test(bm), "Must be single line");
assert(!/%[0-9A-Fa-f]{2}/.test(bm), "Must have 0 %XX sequences");
assert(!/[^\x20-\x7E]/.test(bm), "Must be pure printable ASCII");
assert(bm.length < 65536, `Bookmarklet length ${bm.length} exceeds 64KB safety limit`);
new vm.Script(bm.slice("javascript:".length));
const deflateMatch = bm.match(/atob\("([A-Za-z0-9+/=]+)"\)/);
if (deflateMatch) {
  const innerJs = zlib.inflateSync(Buffer.from(deflateMatch[1], "base64")).toString("utf8");
  assert(!innerJs.includes("__TDY_"), "Unresolved __TDY_ placeholder inside deflated bookmarklet");
  new vm.Script(innerJs);
}

// Single Source of Truth: docs/ published Bookmarklet & docs/latest.json must match dist/ & version.json
const docsDir = path.join(ROOT, "docs");
const docsBmPath = path.join(docsDir, bmName);
assert(fs.existsSync(docsBmPath), `Missing published Bookmarklet in docs/: docs/${bmName} (run npm run sync:docs)`);
const docsBmBuf = fs.readFileSync(docsBmPath);
const distBmSha = crypto.createHash("sha256").update(bmBuf).digest("hex");
const docsBmSha = crypto.createHash("sha256").update(docsBmBuf).digest("hex");
assert.equal(Buffer.compare(bmBuf, docsBmBuf), 0, `Artifact drift detected: docs/${bmName} (${docsBmSha}) !== dist/${bmName} (${distBmSha})`);
assert.equal(docsBmSha, distBmSha, `SHA-256 mismatch between docs/ and dist/ Bookmarklet`);

const staleDocsBms = fs.readdirSync(docsDir).filter((n) => /^NhapDiem_v.+_Bookmarklet\.js$/.test(n) && n !== bmName);
assert.deepEqual(staleDocsBms, [], `Stale Bookmarklet files found in docs/: ${staleDocsBms.join(", ")}`);

const latestJson = JSON.parse(fs.readFileSync(path.join(docsDir, "latest.json"), "utf8"));
assert.equal(latestJson.version, pkgVer.version, "docs/latest.json version mismatch with version.json");
assert.equal(latestJson.version_name, pkgVer.version_name, "docs/latest.json version_name mismatch with version.json");
assert.equal(latestJson.file_tag, pkgVer.file_tag, "docs/latest.json file_tag mismatch with version.json");
assert.equal(latestJson.artifacts?.extension_zip, zipName, "docs/latest.json extension_zip mismatch");
assert.equal(latestJson.artifacts?.bookmarklet_js, bmName, "docs/latest.json bookmarklet_js mismatch");
console.log(`PASS: Bookmarklet OK (${bm.length} chars, 1 line, 0 %XX, 0 non-ASCII, sha256=${distBmSha}) & docs/ byte-for-byte parity verified`);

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
assert(
  coreSrc.includes("MAX_XLSX_BYTES") &&
    coreSrc.includes("MAX_XML_BYTES") &&
    coreSrc.includes("MAX_XLSX_TOTAL_XML_BYTES") &&
    coreSrc.includes("MAX_XLSX_COLS") &&
    coreSrc.includes("MAX_XLSX_ROWS") &&
    coreSrc.includes("MAX_XLSX_CELLS"),
  "Missing XLSX/ZIP resource safety limits"
);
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
assert(coreSrc.includes("xl/workbook.xml") && coreSrc.includes("xl/_rels/workbook.xml.rels"), "Missing OOXML workbook relationship worksheet resolver");
assert(
  coreSrc.includes("0xedb88320") &&
    coreSrc.includes("0x08074b50") &&
    coreSrc.includes('new TextDecoder("utf-8", { fatal: true })') &&
    coreSrc.includes("0x7075") &&
    coreSrc.includes("verifyDeflateBoundary") &&
    coreSrc.includes("trailing bytes") &&
    coreSrc.includes("hdist > 32") &&
    coreSrc.includes("ds > 29"),
  "Missing AUD-27/AUD-28/AUD-29 ZIP integrity checks (incremental CRC32, Data Descriptor, fatal UTF-8 filename, 0x7075 extra, RFC 1951 DEFLATE boundary & HDIST 1-32)"
);
assert(!coreSrc.includes("num.toFixed(2)"), "Premature toFixed(2) rounding must not exist in XLSX parser");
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
assert(!/font\s*:\s*[^;"']+\binherit\b/.test(coreSrc), "Invalid CSS font shorthand with inherit keyword found in content.js");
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
