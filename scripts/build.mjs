import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const coreTemplate = fs.readFileSync(path.join(ROOT, "src/core/ums-grade-helper.js"), "utf8");

const distDir = process.env.TDY_DIST_DIR ? path.resolve(ROOT, process.env.TDY_DIST_DIR) : path.join(ROOT, "dist");
const extDir = path.join(distDir, "extension");
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(path.join(extDir, "icons"), { recursive: true });

// --- Pure-Node ZIP creator (works identically on Windows, macOS, Linux without external zip binary) ---
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function createZip(sourceDir, outZipPath) {
  // Fixed valid DOS timestamp: 1980-01-01 00:00:00 (mtime=0x0000, mdate=(0<<9)|(1<<5)|1=0x0021)
  const FIXED_DOS_TIME = 0x0000;
  const FIXED_DOS_DATE = 0x0021;
  const entries = [];
  function walk(dir, relBase = "") {
    const names = fs.readdirSync(dir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const full = path.join(dir, name);
      const rel = relBase ? relBase + "/" + name : name;
      if (fs.statSync(full).isDirectory()) walk(full, rel);
      else entries.push({ rel, data: fs.readFileSync(full) });
    }
  }
  walk(sourceDir);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { rel, data } of entries) {
    const nameBuf = Buffer.from(rel, "utf8");
    const crc = crc32(data);
    const comp = zlib.deflateRawSync(data, { level: 9 });

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(FIXED_DOS_TIME, 10);
    lh.writeUInt16LE(FIXED_DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(FIXED_DOS_TIME, 12);
    ch.writeUInt16LE(FIXED_DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + comp.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outZipPath, Buffer.concat([...localParts, centralBuf, eocd]));
}

function findTerser() {
  const localBin = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "terser.cmd" : "terser");
  if (fs.existsSync(localBin)) return localBin;
  return "terser";
}

// 1. Build Chrome Extension (MV3)
const extContentJs = coreTemplate
  .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name)
  .replaceAll("__TDY_TITLE_PREFIX__", "TdyTools - UMS Grade Helper")
  .replaceAll("__TDY_ENABLE_MARK_VIEW__", "true")
  .replaceAll("__TDY_ENABLE_DEPT_SYNC__", "true");

fs.writeFileSync(path.join(extDir, "content.js"), extContentJs, "utf8");
fs.copyFileSync(path.join(ROOT, "src/adapters/extension/background.js"), path.join(extDir, "background.js"));

const manifestRaw = fs
  .readFileSync(path.join(ROOT, "src/adapters/extension/manifest.template.json"), "utf8")
  .replaceAll("__TDY_VERSION__", pkgVer.version)
  .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name);
fs.writeFileSync(path.join(extDir, "manifest.json"), manifestRaw, "utf8");

for (const icon of ["icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
  fs.copyFileSync(path.join(ROOT, "src/adapters/extension/icons", icon), path.join(extDir, "icons", icon));
}

const zipName = `TdyTools-UMS-Grade-Helper-${pkgVer.file_tag}.zip`;
const zipPath = path.join(distDir, zipName);
createZip(extDir, zipPath);
console.log(`[BUILD] Chrome Extension ZIP: dist/${zipName} (${fs.statSync(zipPath).size} bytes)`);

// 2. Build Bookmarklet (single-line ASCII-only + automatic CSS class minification for extra feature headroom)
const BM_CLS_MAP = [
  ["tdy-btn-primary", "t-bp"], ["tdy-btn-success", "t-bs"], ["tdy-btn-danger", "t-bd"], ["tdy-btn-warn", "t-bw"],
  ["tdy-btn-sm", "t-bm"], ["tdy-btn-xs", "t-bx"], ["tdy-note-info", "t-ni"], ["tdy-note-warn", "t-nw"],
  ["tdy-note-err", "t-ne"], ["tdy-note-ok", "t-no"], ["tdy-brand-svg", "t-lg"], ["tdy-title-row", "t-tr"],
  ["tdy-sec-title", "t-st"], ["tdy-tbl-wrap", "t-tw"], ["tdy-chk-lbl", "t-cl"], ["tdy-step-num", "t-sn"],
  ["tdy-step-sep", "t-ss"], ["tdy-kpi-grid", "t-kg"], ["tdy-kpi-lbl", "t-kl"], ["tdy-kpi-val", "t-kv"],
  ["tdy-prog-track", "t-pt"], ["tdy-prog-fill", "t-pf"], ["tdy-dz-badge", "t-db"], ["tdy-muted-it", "t-mi"],
  ["tdy-between", "t-bt"], ["tdy-stepper", "t-sp"], ["tdy-chip-on", "t-co"], ["tdy-head-l", "t-hl"],
  ["tdy-head-r", "t-hr"], ["tdy-grid-2", "t-g2"]
];
let bmSrc = coreTemplate
  .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name)
  .replaceAll("__TDY_TITLE_PREFIX__", "\u2705 TdyTools - UMS Grade Helper")
  .replaceAll("__TDY_ENABLE_MARK_VIEW__", "false")
  .replaceAll("__TDY_ENABLE_DEPT_SYNC__", "false")
  .replace('.replace(/~/g, ".tdy-")', '.replace(/~/g, ".t-")');
for (const [longCls, shortCls] of BM_CLS_MAP) {
  const shortSuffix = shortCls.slice(2);
  const longSuffix = longCls.slice(4);
  bmSrc = bmSrc.replaceAll(longCls, shortCls).replaceAll("~" + longSuffix, "~" + shortSuffix);
}
bmSrc = bmSrc.replace(/(?<!#)(tdy-)(?!nhapdiem-overlay|ums-theme)/g, "t-");
const bmTmpPath = path.join(distDir, "_bookmarklet_src.tmp.js");
fs.writeFileSync(bmTmpPath, bmSrc, "utf8");

const minified = execFileSync(findTerser(), [
  bmTmpPath,
  "--compress",
  "passes=3,ecma=2020,dead_code=true,drop_console=true",
  "--mangle",
  "--format",
  "ascii_only=true"
], { encoding: "utf8" }).replace(/[\r\n]+/g, "");
fs.unlinkSync(bmTmpPath);

const bmName = `NhapDiem_${pkgVer.file_tag}_Bookmarklet.js`;
const bmPath = path.join(distDir, bmName);
fs.writeFileSync(bmPath, "javascript:" + minified, "utf8");
console.log(`[BUILD] Bookmarklet: dist/${bmName} (${("javascript:" + minified).length} chars)`);

// 3. Sync docs/ published Bookmarklet ONLY when explicitly requested via --sync-docs
if (process.argv.includes("--sync-docs")) {
  const docsDir = path.join(ROOT, "docs");
  for (const name of fs.readdirSync(docsDir)) {
    if (/^NhapDiem_v.+_Bookmarklet\.js$/.test(name) && name !== bmName) {
      fs.unlinkSync(path.join(docsDir, name));
      console.log(`[BUILD] Removed stale docs/${name}`);
    }
  }
  fs.copyFileSync(bmPath, path.join(docsDir, bmName));
  console.log(`[BUILD] Synced docs/${bmName} from dist/${bmName}`);
} else {
  console.log("[BUILD] Skipped docs/ Bookmarklet sync (pass --sync-docs for explicit artifact sync)");
}

// 4. Sync docs/latest.json ONLY when explicitly requested via --sync-latest
if (process.argv.includes("--sync-latest")) {
  const latestJson = {
    product: pkgVer.product_name,
    version: pkgVer.version,
    version_name: pkgVer.version_name,
    file_tag: pkgVer.file_tag,
    updated_at: pkgVer.updated_at,
    artifacts: {
      extension_zip: zipName,
      bookmarklet_js: bmName
    }
  };
  fs.writeFileSync(path.join(ROOT, "docs/latest.json"), JSON.stringify(latestJson, null, 2) + "\n", "utf8");
  console.log("[BUILD] Updated docs/latest.json");
} else {
  console.log("[BUILD] Skipped docs/latest.json (pass --sync-latest for release metadata sync)");
}
