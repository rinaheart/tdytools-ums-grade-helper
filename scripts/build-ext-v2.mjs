import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import * as esbuild from "esbuild";

const ROOT = path.resolve(process.cwd());
const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
const distDir = process.env.TDY_DIST_DIR ? path.resolve(ROOT, process.env.TDY_DIST_DIR) : path.join(ROOT, "dist");

function resolveCanonicalAncestor(targetPath) {
  let cur = path.resolve(targetPath);
  const tail = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) return path.resolve(cur, ...tail);
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  return path.resolve(fs.realpathSync(cur), ...tail);
}

function assertSafeDistDir(dir) {
  const resolved = path.resolve(dir);
  const canonical = resolveCanonicalAncestor(resolved);
  const rawTmp = path.resolve(os.tmpdir());
  const realTmp = fs.existsSync(rawTmp) ? fs.realpathSync(rawTmp) : rawTmp;
  const expectedResolved =
    resolved === rawTmp || resolved.startsWith(rawTmp + path.sep)
      ? path.join(realTmp, path.relative(rawTmp, resolved))
      : resolved;
  if (canonical !== expectedResolved) {
    throw new Error(`Refusing symlinked TDY_DIST_DIR: "${resolved}" -> "${canonical}"`);
  }

  const realRoot = fs.realpathSync(ROOT);
  const realHome = fs.existsSync(os.homedir()) ? fs.realpathSync(os.homedir()) : path.resolve(os.homedir());
  const relToRoot = path.relative(canonical, realRoot);
  const isRootOrAncestor = relToRoot === "" || (!relToRoot.startsWith("..") && !path.isAbsolute(relToRoot));
  if (canonical === path.parse(canonical).root || canonical === realHome || isRootOrAncestor) {
    throw new Error(`Refusing unsafe TDY_DIST_DIR: "${canonical}"`);
  }
  return canonical;
}

const safeDistDir = assertSafeDistDir(distDir);
const extDir = path.join(safeDistDir, "extension-v2");
const zipName = `TdyTools-UMS-Grade-Helper-v2-readonly-${pkgVer.file_tag}.zip`;
const zipPath = path.join(safeDistDir, zipName);

// Only clean v2 outputs so frozen v1 artifacts in dist/ remain untouched.
fs.mkdirSync(safeDistDir, { recursive: true });
try {
  if (fs.lstatSync(extDir).isSymbolicLink()) {
    throw new Error(`Refusing to remove symlinked output directory: "${extDir}"`);
  }
} catch (err) {
  if (err?.code !== "ENOENT") throw err;
}
fs.rmSync(extDir, { recursive: true, force: true });
for (const name of fs.readdirSync(safeDistDir)) {
  if (/^TdyTools-UMS-Grade-Helper-v2-readonly-.*\.zip$/.test(name)) {
    const candidate = path.join(safeDistDir, name);
    if (fs.lstatSync(candidate).isSymbolicLink()) {
      throw new Error(`Refusing to unlink symlinked ZIP: "${candidate}"`);
    }
    fs.unlinkSync(candidate);
  }
}

fs.mkdirSync(path.join(extDir, "background"), { recursive: true });
fs.mkdirSync(path.join(extDir, "content"), { recursive: true });
fs.mkdirSync(path.join(extDir, "sidepanel"), { recursive: true });
fs.mkdirSync(path.join(extDir, "icons"), { recursive: true });

const commonBuild = {
  bundle: true,
  platform: "browser",
  target: ["chrome116"],
  minify: false,
  sourcemap: false,
};

await esbuild.build({
  ...commonBuild,
  entryPoints: [path.join(ROOT, "src/extension-v2/content/extractor.js")],
  format: "iife",
  outfile: path.join(extDir, "content/extractor.js"),
});

await esbuild.build({
  ...commonBuild,
  entryPoints: [path.join(ROOT, "src/extension-v2/background/sw.js")],
  format: "esm",
  outfile: path.join(extDir, "background/sw.js"),
});

await esbuild.build({
  ...commonBuild,
  entryPoints: [path.join(ROOT, "src/extension-v2/sidepanel/app.js")],
  format: "esm",
  outfile: path.join(extDir, "sidepanel/app.js"),
});

fs.copyFileSync(
  path.join(ROOT, "src/extension-v2/sidepanel/index.html"),
  path.join(extDir, "sidepanel/index.html")
);
fs.copyFileSync(
  path.join(ROOT, "src/extension-v2/sidepanel/styles.css"),
  path.join(extDir, "sidepanel/styles.css")
);
for (const icon of ["icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
  fs.copyFileSync(
    path.join(ROOT, "src/adapters/extension/icons", icon),
    path.join(extDir, "icons", icon)
  );
}

const manifestRaw = fs
  .readFileSync(path.join(ROOT, "src/extension-v2/manifest.template.json"), "utf8")
  .replaceAll("__TDY_VERSION__", pkgVer.version)
  .replaceAll("__TDY_VERSION_NAME__", pkgVer.version_name);
fs.writeFileSync(path.join(extDir, "manifest.json"), manifestRaw, "utf8");

// Pure-Node deterministic ZIP matching scripts/build.mjs (fixed DOS epoch timestamp, sorted entries).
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

createZip(extDir, zipPath);
console.log(`[BUILD v2] Extension ZIP: dist/${zipName} (${fs.statSync(zipPath).size} bytes)`);
