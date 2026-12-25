import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src/core/ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");

function sha256Buf(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function sha256File(filePath) {
  return sha256Buf(fs.readFileSync(filePath));
}

function parseZipEntries(zipBuf) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const calcCrc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const eocdPos = zipBuf.length - 22;
  assert.equal(zipBuf.readUInt32LE(eocdPos), 0x06054b50, "Invalid ZIP EOCD signature");
  const count = zipBuf.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuf.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
  assert.equal(cdOffset + cdSize, eocdPos, "Inconsistent ZIP central directory bounds");

  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(zipBuf.readUInt32LE(pos), 0x02014b50, "Invalid central directory header signature");
    const method = zipBuf.readUInt16LE(pos + 10);
    const dosTime = zipBuf.readUInt16LE(pos + 12);
    const dosDate = zipBuf.readUInt16LE(pos + 14);
    const crc = zipBuf.readUInt32LE(pos + 16);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const uncompSize = zipBuf.readUInt32LE(pos + 24);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commLen = zipBuf.readUInt16LE(pos + 32);
    const lfhOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commLen;

    assert.equal(zipBuf.readUInt32LE(lfhOffset), 0x04034b50, `Invalid local header for ${name}`);
    const lfhNameLen = zipBuf.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = zipBuf.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const comp = zipBuf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? zlib.inflateRawSync(comp) : comp;
    assert.equal(data.length, uncompSize, `Uncompressed length mismatch for ${name}`);
    assert.equal(calcCrc32(data), crc, `CRC32 mismatch for ${name}`);

    entries.push({ name, method, dosTime, dosDate, crc, compSize, uncompSize, data });
  }
  return entries;
}

// ============================================================================
// AUD-25 Phase 5: Residual CSS shorthand fixes
// ============================================================================
test("AUD-25 [CSS]: course group title and Ghép cột điểm use valid CSS properties with zero invalid font:... inherit shorthands", () => {
  assert.equal(coreSrc.includes("font:700 13px/1.3 inherit"), false, "Legacy invalid font:700 13px/1.3 inherit must be removed");
  assert.equal(/font\s*:\s*[^;"']+\binherit\b/.test(coreSrc), false, "No invalid font:... inherit shorthand may exist anywhere in core");

  assert.ok(
    coreSrc.includes('const titleEl = mkEl("div", "font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a"'),
    "Course group titleEl must use valid CSS font-* properties"
  );
  assert.ok(
    coreSrc.includes('const mapTitle = mkEl("div", "font-weight:700;font-size:13px;line-height:1.3;font-family:inherit;color:#0f172a"'),
    "Ghép cột điểm mapTitle must use valid CSS font-* properties"
  );
});

// ============================================================================
// AUD-25 Phase 2: Dependency & Node runtime pinning
// ============================================================================
test("AUD-25 [Pinning]: .node-version, exact package.json versions, package-lock.json, and CI/release workflows are aligned", () => {
  const nodeVerPath = path.join(ROOT, ".node-version");
  assert.ok(fs.existsSync(nodeVerPath), "Missing .node-version");
  const pinnedNode = fs.readFileSync(nodeVerPath, "utf8").trim();
  assert.match(pinnedNode, /^\d+\.\d+\.\d+$/, ".node-version must specify an exact semver Node version");

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.ok(pkg.devDependencies?.terser, "Missing terser in devDependencies");
  assert.equal(/^[\^~]/.test(pkg.devDependencies.terser), false, "terser version must be pinned without ^ or ~");
  assert.equal(/^[\^~]/.test(pkg.dependencies.express), false, "express version must be pinned without ^ or ~");

  const lockPath = path.join(ROOT, "package-lock.json");
  assert.ok(fs.existsSync(lockPath), "Missing package-lock.json");
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  assert.equal(lock.packages?.["node_modules/terser"]?.version, pkg.devDependencies.terser, "Lockfile terser version must match package.json");
  assert.equal(lock.packages?.["node_modules/express"]?.version, pkg.dependencies.express, "Lockfile express version must match package.json");

  const ciYml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const relYml = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
  assert.ok(ciYml.includes('node-version-file: ".node-version"'), "ci.yml must use node-version-file .node-version");
  assert.ok(ciYml.includes("npm ci"), "ci.yml must use npm ci");
  assert.equal(/\bnpm install\b/.test(ciYml), false, "ci.yml must not use unpinned npm install");
  assert.ok(relYml.includes('node-version-file: ".node-version"'), "release.yml must use node-version-file .node-version");
  assert.ok(relYml.includes("npm ci"), "release.yml must use npm ci");
});

// ============================================================================
// AUD-25 Phases 3, 4 & 8: Deterministic Build #1/#2, ZIP integrity, and docs/ vs dist/ parity
// ============================================================================
test("AUD-25 [Reproducibility & SSOT]: two clean builds produce identical Bookmarklet & ZIP SHA-256, docs/ matches dist/ byte-for-byte, and dev build leaves docs/ untouched", () => {
  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  const bmName = `NhapDiem_${ver.file_tag}_Bookmarklet.js`;
  const zipName = `TdyTools-UMS-Grade-Helper-${ver.file_tag}.zip`;
  const docsBmPath = path.join(ROOT, "docs", bmName);
  const latestPath = path.join(ROOT, "docs/latest.json");

  assert.ok(fs.existsSync(docsBmPath), `Missing docs/${bmName}`);
  const latestBefore = sha256File(latestPath);
  const docsBmBefore = sha256File(docsBmPath);

  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), "tdy-aud25-build-"));
  const distBmPath = path.join(tmpDist, bmName);
  const distZipPath = path.join(tmpDist, zipName);
  let bm2Buf;
  let bm2Sha;
  let zip2Buf;

  try {
    // Build #1 (isolated output directory to avoid racing with parallel test files)
    execFileSync("node", ["scripts/build.mjs"], {
      cwd: ROOT,
      env: { ...process.env, TDY_DIST_DIR: tmpDist },
      stdio: "pipe"
    });
    const bm1Buf = fs.readFileSync(distBmPath);
    const zip1Buf = fs.readFileSync(distZipPath);
    const bm1Sha = sha256Buf(bm1Buf);
    const zip1Sha = sha256Buf(zip1Buf);

    assert.equal(sha256File(latestPath), latestBefore, "Default build #1 must not modify docs/latest.json");
    assert.equal(sha256File(docsBmPath), docsBmBefore, "Default build #1 must not modify docs/ Bookmarklet");

    // Build #2
    execFileSync("node", ["scripts/build.mjs"], {
      cwd: ROOT,
      env: { ...process.env, TDY_DIST_DIR: tmpDist },
      stdio: "pipe"
    });
    bm2Buf = fs.readFileSync(distBmPath);
    zip2Buf = fs.readFileSync(distZipPath);
    bm2Sha = sha256Buf(bm2Buf);
    const zip2Sha = sha256Buf(zip2Buf);

    assert.equal(bm2Sha, bm1Sha, "Bookmarklet SHA-256 must be identical across repeated builds");
    assert.equal(Buffer.compare(bm2Buf, bm1Buf), 0, "Bookmarklet bytes must be identical across repeated builds");
    assert.equal(zip2Sha, zip1Sha, "Extension ZIP SHA-256 must be identical across repeated builds");
    assert.equal(Buffer.compare(zip2Buf, zip1Buf), 0, "Extension ZIP bytes must be identical across repeated builds");
    assert.equal(sha256File(latestPath), latestBefore, "Default build #2 must not modify docs/latest.json");
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }

  // Single Source of Truth: docs/ Bookmarklet === dist/ Bookmarklet byte-for-byte
  const docsBmBuf = fs.readFileSync(docsBmPath);
  assert.equal(Buffer.compare(bm2Buf, docsBmBuf), 0, `docs/${bmName} must match dist/${bmName} byte-for-byte`);
  assert.equal(sha256Buf(docsBmBuf), bm2Sha, `docs/${bmName} SHA-256 must match dist/${bmName}`);

  // No stale Bookmarklet files in docs/ and docs/latest.json matches version.json
  const docsBms = fs.readdirSync(path.join(ROOT, "docs")).filter((n) => /^NhapDiem_v.+_Bookmarklet\.js$/.test(n));
  assert.deepEqual(docsBms, [bmName], `docs/ must contain only the current Bookmarklet (${bmName})`);
  const latest = JSON.parse(fs.readFileSync(latestPath, "utf8"));
  assert.equal(latest.version, ver.version);
  assert.equal(latest.file_tag, ver.file_tag);
  assert.equal(latest.artifacts.bookmarklet_js, bmName);
  assert.equal(latest.artifacts.extension_zip, zipName);

  // ZIP structure, timestamps, extraction & MV3 permission audit
  const entries = parseZipEntries(zip2Buf);
  const expectedNames = [
    "background.js",
    "content.js",
    "icons/icon128.png",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "manifest.json"
  ];
  assert.deepEqual(entries.map((e) => e.name), expectedNames, "ZIP must contain exact 7 allowed extension files in sorted order");
  for (const e of entries) {
    assert.equal(e.dosTime, 0x0000, `Expected fixed DOS time 0x0000 on ${e.name}`);
    assert.equal(e.dosDate, 0x0021, `Expected fixed DOS date 0x0021 (1980-01-01) on ${e.name}`);
    assert.equal(e.name.startsWith("/"), false, `No absolute paths allowed in ZIP (${e.name})`);
  }
  const manifestEntry = entries.find((e) => e.name === "manifest.json");
  const manifest = JSON.parse(manifestEntry.data.toString("utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
  assert.equal(manifest.host_permissions, undefined);
});
