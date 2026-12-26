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

// 2. Build Bookmarklet (single-line ASCII-only + deterministic single-pass CSS class minification)
const PRESERVED_IDS = new Set(["nhapdiem-overlay", "ums-theme"]);
let bmSrc = coreTemplate
  .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name)
  .replaceAll("__TDY_TITLE_PREFIX__", "\u2705 TdyTools - UMS Grade Helper")
  .replaceAll("__TDY_ENABLE_MARK_VIEW__", "false")
  .replaceAll("__TDY_ENABLE_DEPT_SYNC__", "false")
  .replace('.replace(/~/g, ".tdy-")', '.replace(/~/g, ".t-")');
const clsFreq = new Map();
for (const m of bmSrc.matchAll(/(?<!#)\btdy-([a-z0-9_-]+)|~([a-z0-9_-]+)/g)) {
  const suf = m[1] || m[2];
  if (PRESERVED_IDS.has(suf)) continue;
  clsFreq.set(suf, (clsFreq.get(suf) || 0) + 1);
}
const ALPHA = "abcdefghijklmnopqrstuvwxyz0123456789";
const shortCode = (idx) =>
  idx < ALPHA.length
    ? ALPHA[idx]
    : ALPHA[Math.floor((idx - ALPHA.length) / ALPHA.length)] + ALPHA[(idx - ALPHA.length) % ALPHA.length];
const clsMap = new Map();
[...clsFreq.entries()]
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  .forEach(([suf], idx) => clsMap.set(suf, shortCode(idx)));
bmSrc = bmSrc.replace(/(?<!#)\btdy-([a-z0-9_-]+)|~([a-z0-9_-]+)/g, (full, tSuf, tildeSuf) => {
  const suf = tSuf || tildeSuf;
  if (PRESERVED_IDS.has(suf)) return full;
  const code = clsMap.get(suf);
  return tSuf ? "t-" + code : "~" + code;
});

// Lossless deterministic substring-dictionary compression for Bookmarklet string literals only
// (Touches ONLY double-quoted expression literals; atomic escape-safe tokenization + 1:1 round-trip check; zero behavior/security change)
function compressBookmarkletUnicodeStrings(src) {
  const anchor = "(async () => {";
  const anchorIdx = src.indexOf(anchor);
  if (anchorIdx < 0) return src;
  const scanStart = anchorIdx + anchor.length;

  const toAsciiEsc = (s) =>
    s.replace(/[^\x00-\x7f]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));

  // Tokenize safely to find double-quoted expression string literals (skipping comments, regexes, and other strings)
  const candidates = [];
  let i = scanStart;
  const len = src.length;
  let lastSig = "{";
  while (i < len) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl < 0 ? len : nl + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? len : end + 2;
      continue;
    }
    if (ch === "/" && /[(=,:[!&|?{};\n+]/.test(lastSig)) {
      // Skip JS regex literal (respecting [...] character classes and escapes)
      i++;
      let inClass = false;
      while (i < len && src[i] !== "\n") {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "[") inClass = true;
        else if (src[i] === "]") inClass = false;
        else if (src[i] === "/" && !inClass) { i++; break; }
        i++;
      }
      while (i < len && /[a-z]/i.test(src[i])) i++;
      lastSig = "r";
      continue;
    }
    if (ch === "'" || ch === "`") {
      const q = ch;
      i++;
      while (i < len && src[i] !== q) {
        if (src[i] === "\\") i += 2;
        else i++;
      }
      i++;
      lastSig = "s";
      continue;
    }
    if (ch === '"') {
      const start = i;
      i++;
      while (i < len && src[i] !== '"' && src[i] !== "\n") {
        if (src[i] === "\\") i += 2;
        else i++;
      }
      const end = i + 1;
      i = end;
      lastSig = "s";
      const lit = src.slice(start, end);
      if (lit.length < 8 || lit.includes("\n") || lit.includes("\r") || lit.includes("~") || lit.includes("^")) continue;
      // Check surrounding tokens to guarantee expression position (not object key / case label)
      let p = start - 1;
      while (p >= 0 && /\s/.test(src[p])) p--;
      let n = end;
      while (n < len && /\s/.test(src[n])) n++;
      const prevCh = src[p] || "";
      const nextCh = src[n] || "";
      if (nextCh === ":") continue;
      if (!/[(=,+?:[\n]/.test(prevCh) && !/(?:return|throw)$/.test(src.slice(Math.max(0, p - 6), p + 1))) continue;
      candidates.push({ start, end, body: toAsciiEsc(lit.slice(1, -1)) });
      continue;
    }
    if (!/\s/.test(ch)) lastSig = ch;
    i++;
  }

  if (!candidates.length) return src;
  const ATOM_RX = /\\u[0-9a-fA-F]{4}|[~^].|\\.|./g;
  // 87 safe printable ASCII codes (excludes space, ", ', %, \, ^, ~, `)
  const CODES = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$&()*+,-./:;<=>?@[]_{}|";
  const CLEN = CODES.length;
  let tokenStreams = candidates.map((c) => c.body.match(ATOM_RX) || []);
  const dictWords = [];

  for (let step = 0; step < CLEN * 2; step++) {
    const counts = new Map();
    const subTokLens = new Map();
    for (const toks of tokenStreams) {
      for (let a = 0; a < toks.length; a++) {
        if (toks[a][0] === "~" || toks[a][0] === "^") continue;
        let sub = "";
        for (let b = a; b < Math.min(toks.length, a + 24); b++) {
          const t = toks[b];
          if (t[0] === "~" || t[0] === "^") break;
          sub += t;
          if (sub.length < 4 || sub.length > 44) continue;
          counts.set(sub, (counts.get(sub) || 0) + 1);
          if (!subTokLens.has(sub)) subTokLens.set(sub, b - a + 1);
        }
      }
    }
    let best = null;
    let bestNet = 0;
    for (const [sub, cnt] of counts) {
      if (cnt < 2) continue;
      const net = cnt * (sub.length - 2) - (sub.length + 1);
      if (net > bestNet || (net === bestNet && best && sub < best)) {
        bestNet = net;
        best = sub;
      }
    }
    if (!best || bestNet <= 4) break;
    const code = (step < CLEN ? "~" : "^") + CODES[step % CLEN];
    const kLen = subTokLens.get(best);
    dictWords.push(best);
    // Replace strictly on atomic token boundaries so JS escape sequences are never split
    tokenStreams = tokenStreams.map((toks) => {
      const next = [];
      for (let a = 0; a < toks.length; ) {
        if (a + kLen <= toks.length && toks[a][0] !== "~" && toks[a][0] !== "^") {
          let matchStr = "";
          for (let j = 0; j < kLen; j++) matchStr += toks[a + j];
          if (matchStr === best) {
            next.push(code);
            a += kLen;
            continue;
          }
        }
        next.push(toks[a++]);
      }
      return next;
    });
  }
  if (!dictWords.length) return src;

  const expandCheck = (s) =>
    s.replace(/([~^])(.)/g, (_, p, ch) => {
      const ci = CODES.indexOf(ch);
      const idx = (p === "~" ? 0 : CLEN) + ci;
      if (ci < 0 || idx >= dictWords.length) throw new Error("Invalid compression code: " + p + ch);
      return dictWords[idx];
    });

  let out = "";
  let cursor = 0;
  for (let idx = 0; idx < candidates.length; idx++) {
    const c = candidates[idx];
    const compBody = tokenStreams[idx].join("");
    if (compBody === c.body || compBody.length + 3 >= c.body.length) continue;
    if (expandCheck(compBody) !== c.body) throw new Error("Lossless string compression round-trip mismatch");
    out += src.slice(cursor, c.start) + `__TDY_S("${compBody}")`;
    cursor = c.end;
  }
  out += src.slice(cursor);

  const helper =
    `const __TDY_D="${dictWords.join("~")}".split("~");` +
    `const __TDY_S=s=>s.replace(/([~^])(.)/g,(_,p,c)=>__TDY_D[(p>"^"?0:${CLEN})+"${CODES}".indexOf(c)]);`;
  const insPos = out.indexOf(anchor) + anchor.length;
  return out.slice(0, insPos) + helper + out.slice(insPos);
}

bmSrc = compressBookmarkletUnicodeStrings(bmSrc);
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
