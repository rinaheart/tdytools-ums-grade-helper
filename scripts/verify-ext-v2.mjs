import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const ROOT = process.cwd();
const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const distDir = process.env.TDY_DIST_DIR ? path.resolve(ROOT, process.env.TDY_DIST_DIR) : path.join(ROOT, "dist");
const extDir = path.join(distDir, "extension-v2");

console.log("=== 1. EXT V2 MANIFEST & FILE ISOLATION AUDIT ===");
const manifestRaw = fs.readFileSync(path.join(extDir, "manifest.json"), "utf8");
assert(!manifestRaw.includes("__TDY_"), "Unresolved __TDY_ placeholder in v2 manifest.json");
const manifest = JSON.parse(manifestRaw);
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, pkgVer.version);
assert(manifest.name.length <= 75, "CWS name must be <= 75 chars");
assert(manifest.short_name.length <= 12, "CWS short_name must be <= 12 chars");
assert(manifest.description.length <= 132, "CWS description must be <= 132 chars");
assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "sidePanel"]);
assert.equal(manifest.host_permissions, undefined, "v2 Read-Only must not request host_permissions");
assert.equal(manifest.content_scripts, undefined, "v2 must not register static content_scripts");
assert.equal(manifest.externally_connectable, undefined, "v2 must not expose externally_connectable");
assert.equal(manifest.side_panel?.default_path, "sidepanel/index.html");
assert.equal(manifest.background?.type, "module");

const packedFiles = [];
(function walk(dir, base = "") {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = base ? base + "/" + name : name;
    if (fs.statSync(full).isDirectory()) walk(full, rel);
    else packedFiles.push(rel);
  }
})(extDir);
const expectedPackedFiles = [
  "background/sw.js",
  "content/extractor.js",
  "icons/icon128.png",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "manifest.json",
  "sidepanel/app.js",
  "sidepanel/index.html",
  "sidepanel/styles.css",
];
assert.deepEqual(packedFiles, expectedPackedFiles, `Unexpected v2 bundle files: ${packedFiles.join(", ")}`);

console.log("=== 2. EXT V2 SYNTAX, SECURITY & READ-ONLY AUDIT ===");
new vm.Script(fs.readFileSync(path.join(extDir, "content/extractor.js"), "utf8"));
execFileSync(process.execPath, ["--check", path.join(extDir, "background/sw.js")]);
execFileSync(process.execPath, ["--check", path.join(extDir, "sidepanel/app.js")]);

const forbiddenPatterns = [
  [/\.(innerHTML|outerHTML)\s*=/, "unsafe HTML sink"],
  [/\b(insertAdjacentHTML|document\.write|eval)\s*\(/, "unsafe DOM/code execution sink"],
  [/\bnew\s+Function\s*\(/, "Function constructor"],
  [/SaveMiddleCoureMarkConfig|SubmitCourseMarks|buildMarkInputPayload/, "write endpoint/payload reference"],
  [/method\s*:\s*["']POST["']/i, "HTTP POST method"],
  [/\blocalStorage\b|\bchrome\.storage\b/, "persistent browser storage"],
  [/__TDY_PREVIEW_/, "preview hook leak"],
  [/world\s*:\s*["']MAIN["']/, "MAIN world injection"],
];

for (const rel of packedFiles) {
  if (!/\.(js|html|css)$/i.test(rel)) continue;
  const content = fs.readFileSync(path.join(extDir, rel), "utf8");
  for (const [re, label] of forbiddenPatterns) {
    assert(!re.test(content), `Forbidden ${label} found in v2/${rel}`);
  }
  const urls = content.match(/https?:\/\/[^\s"'<>)]+/g) || [];
  for (const rawUrl of urls) {
    const cleanedUrl = rawUrl.replace(/[.,;:!?]+$/, "");
    assert.equal(
      new URL(cleanedUrl).origin,
      "https://cd.huemed-univ.edu.vn",
      `Unexpected external URL in v2/${rel}: ${cleanedUrl}`
    );
  }
}

console.log("=== 3. EXT V2 DETERMINISTIC ZIP AUDIT ===");
const zipName = `TdyTools-UMS-Grade-Helper-v2-readonly-${pkgVer.file_tag}.zip`;
const zipPath = path.join(distDir, zipName);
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
  assert.equal(zipBuf.readUInt32LE(cdPos), 0x02014b50);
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

  assert.equal(cdTime, 0x0000, `Non-deterministic DOS time on ${entryName}`);
  assert.equal(cdDate, 0x0021, `Non-deterministic DOS date on ${entryName}`);
  assert.equal(zipBuf.readUInt32LE(lfhOffset), 0x04034b50);
  const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
  const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
  const compSlice = zipBuf.subarray(lfhOffset + 30 + lfhNameLen + lfhExtraLen, lfhOffset + 30 + lfhNameLen + lfhExtraLen + cdCompSize);
  const inflated = method === 8 ? zlib.inflateRawSync(compSlice) : compSlice;
  assert.equal(inflated.length, cdUncompSize);
  assert.equal(calcCrc32(inflated), cdCrc);
  assert.equal(Buffer.compare(inflated, fs.readFileSync(path.join(extDir, entryName))), 0);
  zipEntries.push(entryName);
}
assert.deepEqual(zipEntries, expectedPackedFiles);

const sha = crypto.createHash("sha256").update(zipBuf).digest("hex");
console.log(`PASS: Extension v2.0 Phase A verified (${zipBuf.length} bytes, sha256=${sha})`);
