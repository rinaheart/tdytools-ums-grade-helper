import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src/core/ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");

// ============================================================================
// Pure-Node strict namespace-aware XML DOMParser shim (for Node unit tests;
// real Chromium DOMParser + DecompressionStream is verified separately)
// ============================================================================
function decodeXmlEntities(s) {
  if (!s || !s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, code) => {
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    if (code.startsWith("#x") || code.startsWith("#X")) return String.fromCodePoint(parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(parseInt(code.slice(1), 10));
    return m;
  });
}

class MiniXmlNode {
  constructor(tagName, localName, namespaceURI, attrs) {
    this.tagName = tagName;
    this.localName = localName;
    this.namespaceURI = namespaceURI;
    this.attributes = attrs;
    this.children = [];
    this._textParts = [];
    this._attrMap = new Map();
    for (const a of attrs) this._attrMap.set(a.name, a.value);
  }
  get textContent() {
    if (!this.children.length) return this._textParts.join("");
    let out = "";
    for (const p of this._textParts) out += p;
    for (const ch of this.children) out += ch.textContent;
    return out;
  }
  getAttribute(name) {
    return this._attrMap.has(name) ? this._attrMap.get(name) : null;
  }
  getAttributeNS(ns, localName) {
    for (const a of this.attributes) {
      if (a.localName === localName && a.namespaceURI === ns) return a.value;
    }
    return null;
  }
  getElementsByTagName(name) {
    const out = [];
    const stack = [...this.children].reverse();
    while (stack.length) {
      const n = stack.pop();
      if (name === "*" || n.tagName === name) out.push(n);
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
    return out;
  }
  getElementsByTagNameNS(ns, localName) {
    const out = [];
    const stack = [...this.children].reverse();
    while (stack.length) {
      const n = stack.pop();
      if ((ns === "*" || n.namespaceURI === ns) && (localName === "*" || n.localName === localName)) out.push(n);
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
    return out;
  }
}

class MiniDOMParser {
  parseFromString(xml) {
    const root = new MiniXmlNode("#document", "#document", null, []);
    const makeErr = () => {
      const errDoc = new MiniXmlNode("#document", "#document", null, []);
      const pe = new MiniXmlNode("parsererror", "parsererror", null, []);
      pe._textParts.push("XML parse error");
      errDoc.children.push(pe);
      return errDoc;
    };
    if (typeof xml !== "string" || !xml.trim()) return makeErr();
    const stack = [{ node: root, nsMap: { xml: "http://www.w3.org/XML/1998/namespace" } }];
    let i = 0;
    const len = xml.length;
    let sawRoot = false;
    while (i < len) {
      const lt = xml.indexOf("<", i);
      if (lt < 0) {
        const tail = xml.slice(i);
        if (tail && stack.length > 1) stack[stack.length - 1].node._textParts.push(decodeXmlEntities(tail));
        break;
      }
      if (lt > i && stack.length > 1) stack[stack.length - 1].node._textParts.push(decodeXmlEntities(xml.slice(i, lt)));
      if (xml.startsWith("<?", lt)) {
        const end = xml.indexOf("?>", lt + 2);
        if (end < 0) return makeErr();
        i = end + 2;
        continue;
      }
      if (xml.startsWith("<!--", lt)) {
        const end = xml.indexOf("-->", lt + 4);
        if (end < 0) return makeErr();
        i = end + 3;
        continue;
      }
      if (xml.charCodeAt(lt + 1) === 47) {
        const gt = xml.indexOf(">", lt + 2);
        if (gt < 0) return makeErr();
        const closeName = xml.slice(lt + 2, gt).trim();
        if (stack.length <= 1 || stack[stack.length - 1].node.tagName !== closeName) return makeErr();
        stack.pop();
        i = gt + 1;
        continue;
      }
      let j = lt + 1;
      while (j < len) {
        const ch = xml.charCodeAt(j);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 47 || ch === 62) break;
        j++;
      }
      const tagName = xml.slice(lt + 1, j);
      if (!tagName) return makeErr();
      const parentNs = stack[stack.length - 1].nsMap;
      let nsMap = parentNs;
      const rawAttrs = [];
      let selfClose = false;
      while (j < len) {
        while (j < len && (xml.charCodeAt(j) === 32 || xml.charCodeAt(j) === 9 || xml.charCodeAt(j) === 10 || xml.charCodeAt(j) === 13)) j++;
        if (j >= len) return makeErr();
        if (xml.charCodeAt(j) === 62) { j++; break; }
        if (xml.charCodeAt(j) === 47 && xml.charCodeAt(j + 1) === 62) { selfClose = true; j += 2; break; }
        const nameStart = j;
        while (j < len && xml.charCodeAt(j) !== 61 && xml.charCodeAt(j) !== 32 && xml.charCodeAt(j) !== 62) j++;
        const attrName = xml.slice(nameStart, j);
        while (j < len && (xml.charCodeAt(j) === 32 || xml.charCodeAt(j) === 9)) j++;
        if (xml.charCodeAt(j) !== 61) return makeErr();
        j++;
        while (j < len && (xml.charCodeAt(j) === 32 || xml.charCodeAt(j) === 9)) j++;
        const q = xml.charCodeAt(j);
        if (q !== 34 && q !== 39) return makeErr();
        j++;
        const valStart = j;
        const valEnd = xml.indexOf(q === 34 ? '"' : "'", valStart);
        if (valEnd < 0) return makeErr();
        const attrVal = decodeXmlEntities(xml.slice(valStart, valEnd));
        j = valEnd + 1;
        if (attrName === "xmlns") {
          if (nsMap === parentNs) nsMap = { ...parentNs };
          nsMap[""] = attrVal;
        } else if (attrName.startsWith("xmlns:")) {
          if (nsMap === parentNs) nsMap = { ...parentNs };
          nsMap[attrName.slice(6)] = attrVal;
        }
        rawAttrs.push([attrName, attrVal]);
      }
      const colonIdx = tagName.indexOf(":");
      const elPrefix = colonIdx >= 0 ? tagName.slice(0, colonIdx) : "";
      const elLocal = colonIdx >= 0 ? tagName.slice(colonIdx + 1) : tagName;
      const elNs = elPrefix ? nsMap[elPrefix] || null : nsMap[""] || null;
      const attrs = rawAttrs.map(([name, value]) => {
        const ci = name.indexOf(":");
        const ap = ci >= 0 ? name.slice(0, ci) : "";
        const al = ci >= 0 ? name.slice(ci + 1) : name;
        const ans = name === "xmlns" || ap === "xmlns"
          ? "http://www.w3.org/2000/xmlns/"
          : (ap ? nsMap[ap] || null : null);
        return { name, localName: al, namespaceURI: ans, value };
      });
      const node = new MiniXmlNode(tagName, elLocal, elNs, attrs);
      stack[stack.length - 1].node.children.push(node);
      sawRoot = true;
      if (!selfClose) stack.push({ node, nsMap });
      i = j;
    }
    if (!sawRoot || stack.length !== 1) return makeErr();
    return root;
  }
}

function extractParserHarness() {
  const mConst = coreSrc.match(/const MAX_XLSX_BYTES =[\s\S]*?const MAX_XLSX_CELLS = \d+;/);
  assert.ok(mConst, "Missing MAX_XLSX_* constants in core");
  const mFn = coreSrc.match(/  const parseXlsxBuffer = (async \([\s\S]*?\n  \});/);
  assert.ok(mFn, "Missing parseXlsxBuffer in core");
  const mNorm = coreSrc.match(/const normScore = (\([\s\S]*?\n\s*\});/);
  assert.ok(mNorm, "Missing normScore in core");

  const fn = vm.runInNewContext(`${mConst[0]}\n(${mFn[1]})`, {
    DOMParser: MiniDOMParser,
    DecompressionStream: globalThis.DecompressionStream,
    TextDecoder: globalThis.TextDecoder,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    Map,
    Set,
    Math,
    Number,
    String,
    Error,
    RegExp,
    Array,
    Object,
    Promise,
  });
  const normScore = vm.runInNewContext(`(${mNorm[1]})`);
  const parseXlsxBuffer = async (buf) => {
    const res = await fn(buf);
    return Array.from(res.matrix, (r) => Array.from(r));
  };
  return { parseXlsxBuffer, normScore };
}

const { parseXlsxBuffer, normScore } = extractParserHarness();

// ============================================================================
// Synthetic ZIP + RFC 1951 DEFLATE block builders (100% synthetic data)
// ============================================================================
const CRC_TBL = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TBL[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TBL[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Build a valid RFC 1951 Stored-block (BTYPE=00) raw DEFLATE stream (supports multi-chunk > 65535B)
function deflateStoredBlock(rawBuf, isFinal = true) {
  const parts = [];
  let off = 0;
  do {
    const chunkLen = Math.min(65535, rawBuf.length - off);
    const last = isFinal && off + chunkLen === rawBuf.length;
    const hdr = Buffer.alloc(5);
    hdr[0] = last ? 0x01 : 0x00; // BFINAL=last, BTYPE=00
    hdr.writeUInt16LE(chunkLen, 1);
    hdr.writeUInt16LE((~chunkLen) & 0xffff, 3);
    parts.push(hdr, rawBuf.subarray(off, off + chunkLen));
    off += chunkLen;
  } while (off < rawBuf.length);
  return Buffer.concat(parts);
}

// Build a valid multi-block RFC 1951 stream combining Stored (BTYPE=00) + Fixed (BTYPE=01) + Dynamic (BTYPE=10)
function deflateMultiBlock(rawBuf) {
  const split1 = Math.floor(rawBuf.length / 3);
  const split2 = Math.floor((rawBuf.length * 2) / 3);
  const p1 = rawBuf.subarray(0, split1);
  const p2 = rawBuf.subarray(split1, split2);
  const p3 = rawBuf.subarray(split2);

  // Block 1: Non-final Stored block (BTYPE=00, BFINAL=0)
  const b1 = deflateStoredBlock(p1, false);

  // Block 2: Non-final Fixed Huffman block (BTYPE=01, BFINAL=0) via Z_SYNC_FLUSH
  // Z_SYNC_FLUSH appends an empty stored block [0x00, 0x00, 0x00, 0xff, 0xff], keeping stream byte-aligned!
  const b2Fixed = zlib.deflateRawSync(p2, {
    strategy: zlib.constants.Z_FIXED,
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  });

  // Block 3: Final Dynamic Huffman block (BTYPE=10, BFINAL=1)
  const b3Dyn = zlib.deflateRawSync(p3, { level: 9 });
  assert.equal((b3Dyn[0] >> 1) & 3, 2, "Block 3 must be Dynamic Huffman (BTYPE=10)");
  assert.equal((b2Fixed[0] >> 1) & 3, 1, "Block 2 must be Fixed Huffman (BTYPE=01)");
  assert.equal((b1[0] >> 1) & 3, 0, "Block 1 must be Stored (BTYPE=00)");

  return Buffer.concat([b1, b2Fixed, b3Dyn]);
}

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const e of entries) {
    const rawName = Buffer.from(e.name, "utf8");
    const rawData = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8");
    const method = e.method ?? 8;
    const compData = e.rawCompressed
      ? Buffer.from(e.rawCompressed)
      : (method === 0 ? rawData : zlib.deflateRawSync(rawData));

    const realCrc = crc32(rawData);
    const cdCrc = (e.cdCrc ?? realCrc) >>> 0;
    const cdCompSize = (e.cdCompSize ?? compData.length) >>> 0;
    const cdUncompSize = (e.cdUncompSize ?? rawData.length) >>> 0;

    const useDD = Boolean(e.dataDescriptor);
    const gp = e.gp ?? (useDD ? 0x0808 : 0x0800);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(gp, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(useDD ? 0 : cdCrc, 14);
    lfh.writeUInt32LE(useDD ? 0 : cdCompSize, 18);
    lfh.writeUInt32LE(useDD ? 0 : cdUncompSize, 22);
    lfh.writeUInt16LE(rawName.length, 26);

    let ddBuf = Buffer.alloc(0);
    if (e.dataDescriptor === "withSig") {
      ddBuf = Buffer.alloc(16);
      ddBuf.writeUInt32LE(0x08074b50, 0);
      ddBuf.writeUInt32LE(cdCrc, 4);
      ddBuf.writeUInt32LE(cdCompSize, 8);
      ddBuf.writeUInt32LE(cdUncompSize, 12);
    } else if (e.dataDescriptor === "noSig") {
      ddBuf = Buffer.alloc(12);
      ddBuf.writeUInt32LE(cdCrc, 0);
      ddBuf.writeUInt32LE(cdCompSize, 4);
      ddBuf.writeUInt32LE(cdUncompSize, 8);
    }

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(gp, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(cdCrc, 16);
    cd.writeUInt32LE(cdCompSize, 20);
    cd.writeUInt32LE(cdUncompSize, 24);
    cd.writeUInt16LE(rawName.length, 28);
    cd.writeUInt32LE(offset >>> 0, 42);

    const localBlock = Buffer.concat([lfh, rawName, compData, ddBuf]);
    localParts.push(localBlock);
    cdParts.push(Buffer.concat([cd, rawName]));
    offset += localBlock.length;
  }
  const localSection = Buffer.concat(localParts);
  const cdSection = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSection.length >>> 0, 12);
  eocd.writeUInt32LE(localSection.length >>> 0, 16);
  const full = Buffer.concat([localSection, cdSection, eocd]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

const WB_XML =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  `<sheets><sheet name="QTHT" sheetId="1" r:id="rId1"/></sheets></workbook>`;

const RELS_XML =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `</Relationships>`;

// Rich repetitive synthetic XML so zlib selects Dynamic Huffman (BTYPE=10) naturally
const SHEET_XML =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
  `<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>HoTen</t></is></c><c r="C1" t="inlineStr"><is><t>QT1</t></is></c><c r="D1" t="inlineStr"><is><t>QT2</t></is></c></row>` +
  `<row r="2"><c r="A2" t="inlineStr"><is><t>SYN28001</t></is></c><c r="B2" t="inlineStr"><is><t>SYNTHETIC_STUDENT_AUD28_ONE</t></is></c><c r="C2"><v>8.555</v></c><c r="D2"><v>0</v></c></row>` +
  `<row r="3"><c r="A3" t="inlineStr"><is><t>SYN28002</t></is></c><c r="B3" t="inlineStr"><is><t>SYNTHETIC_STUDENT_AUD28_TWO</t></is></c><c r="C3"/><c r="D3"><v>7.5</v></c></row>` +
  `<row r="4"><c r="A4" t="inlineStr"><is><t>SYN28003</t></is></c><c r="B4" t="inlineStr"><is><t>SYNTHETIC_STUDENT_AUD28_THREE</t></is></c><c r="C4"><f>8+0.5</f><v>8.5</v></c><c r="D4"><v>9</v></c></row>` +
  `<row r="5"><c r="A5" t="inlineStr"><is><t>SYN28004</t></is></c><c r="B5" t="inlineStr"><is><t>SYNTHETIC_STUDENT_AUD28_FOUR</t></is></c><c r="C5"><v>6.75</v></c><c r="D5"><v>8.25</v></c></row>` +
  `</sheetData></worksheet>`;

function makeEntries(sheetOverrides = {}, wbOverrides = {}, relsOverrides = {}) {
  return [
    { name: "xl/workbook.xml", data: WB_XML, ...wbOverrides },
    { name: "xl/_rels/workbook.xml.rels", data: RELS_XML, ...relsOverrides },
    { name: "xl/worksheets/sheet1.xml", data: SHEET_XML, ...sheetOverrides },
  ];
}

function assertNoDataLeak(err) {
  assert.ok(!err.message.includes("SYN28001"), "Error must not leak MSSV");
  assert.ok(!err.message.includes("SYNTHETIC_STUDENT_AUD28"), "Error must not leak student name");
  assert.ok(!err.message.includes("<worksheet"), "Error must not leak XML content");
}

// ============================================================================
// 1. Adversarial REJECT cases: trailing bytes, concatenated stream, oversized cs
// ============================================================================
test("AUD-28 [P1-TrailingBytes]: rejects +0x00, +junk, +PK signature, +second DEFLATE stream, and oversized cs even when CRC32 & us match", async () => {
  const sheetBuf = Buffer.from(SHEET_XML, "utf8");
  const validDyn = zlib.deflateRawSync(sheetBuf, { level: 9 });
  const validFixed = zlib.deflateRawSync(sheetBuf, { strategy: zlib.constants.Z_FIXED });
  const validStored = deflateStoredBlock(sheetBuf, true);
  const secondStream = zlib.deflateRawSync(Buffer.from("<dummy>second</dummy>", "utf8"));

  // Verify the exact reproduction fact on Node: raw DecompressionStream alone ignores trailing bytes,
  // proving parseXlsxBuffer() rejects via our RFC 1951 boundary verifier (not runtime luck).
  {
    const ds = new DecompressionStream("deflate-raw");
    const w = ds.writable.getWriter();
    const rd = ds.readable.getReader();
    const wd = w.write(Buffer.concat([validDyn, Buffer.from([0x00])])).then(() => w.close());
    let n = 0;
    while (true) {
      const { value, done } = await rd.read();
      if (done) break;
      n += value.length;
    }
    await wd;
    assert.equal(n, sheetBuf.length, "Node 22 DecompressionStream baseline silently ignores trailing 0x00");
  }

  const trailingCases = [
    ["1 trailing 0x00 byte (Dynamic)", Buffer.concat([validDyn, Buffer.from([0x00])])],
    ["1 trailing 0x00 byte (Fixed)", Buffer.concat([validFixed, Buffer.from([0x00])])],
    ["1 trailing 0x00 byte (Stored BTYPE=00)", Buffer.concat([validStored, Buffer.from([0x00])])],
    ["multiple trailing junk bytes", Buffer.concat([validDyn, Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x41, 0x42])])],
    ["trailing ZIP local header signature PK\\x03\\x04", Buffer.concat([validDyn, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])])],
    ["concatenated second raw DEFLATE stream", Buffer.concat([validDyn, secondStream])],
    ["declared compressedSize larger than stream (padded zeros)", Buffer.concat([validDyn, Buffer.alloc(16, 0x00)])],
  ];

  for (const [label, payload] of trailingCases) {
    // Note: CD/LFH compressedSize is updated to payload.length, while uncompressedSize and CRC32 remain 100% VALID!
    const zip = buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: payload }));
    await assert.rejects(
      () => parseXlsxBuffer(zip),
      (err) => {
        assert.match(err.message, /d\u01b0 d\u1eef li\u1ec7u|trailing bytes/i, `Case "${label}" must report trailing bytes error, got: ${err.message}`);
        assert.doesNotMatch(err.message, /CRC32/i, `Case "${label}" must not misreport as CRC32`);
        assert.doesNotMatch(err.message, /c\u1eaft c\u1ee5t/i, `Case "${label}" must not misreport as truncated`);
        assertNoDataLeak(err);
        return true;
      }
    );
  }
});

// ============================================================================
// 2. Adversarial REJECT cases: truncated DEFLATE streams & invalid RFC 1951 syntax
// ============================================================================
test("AUD-28 [P1-Truncated & Syntax]: rejects truncated DEFLATE (-1B missing EOB, -5B mid-stream, 0B, truncated stored block) and bad RFC 1951 blocks", async () => {
  const sheetBuf = Buffer.from(SHEET_XML, "utf8");
  const validDyn = zlib.deflateRawSync(sheetBuf, { level: 9 });
  const validStored = deflateStoredBlock(sheetBuf, true);

  // 2a. Truncated by 1 byte (missing final EOB symbol — Node 22 DecompressionStream silently accepts this!)
  const trunc1 = validDyn.subarray(0, validDyn.length - 1);
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: trunc1 }))),
    (err) => {
      assert.match(err.message, /c\u1eaft c\u1ee5t/i, `Expected truncated error, got: ${err.message}`);
      assert.doesNotMatch(err.message, /trailing bytes|CRC32/i);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2b. Truncated mid-stream (-12 bytes)
  const trunc12 = validDyn.subarray(0, Math.max(1, validDyn.length - 12));
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: trunc12 }))),
    (err) => {
      assert.match(err.message, /c\u1eaft c\u1ee5t/i, `Expected truncated error, got: ${err.message}`);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2c. Empty 0-byte compressed stream for DEFLATE entry
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: Buffer.alloc(0) }))),
    (err) => {
      assert.match(err.message, /c\u1eaft c\u1ee5t/i, `Expected truncated error, got: ${err.message}`);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2d. Truncated Stored block (BTYPE=00 missing last 2 payload bytes)
  const truncStored = validStored.subarray(0, validStored.length - 2);
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: truncStored }))),
    (err) => {
      assert.match(err.message, /c\u1eaft c\u1ee5t/i, `Expected truncated error, got: ${err.message}`);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2e. Reserved block type BTYPE=11 (0b00000111)
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: Buffer.from([0x07, 0x00]) }))),
    (err) => {
      assert.match(err.message, /ZIP deflate l\u1ed7i/i);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2f. Stored block with corrupt NLEN (LEN ^ NLEN !== 0xffff)
  const badStored = Buffer.from(validStored);
  badStored[3] ^= 0xff;
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: badStored }))),
    (err) => {
      assert.match(err.message, /ZIP deflate l\u1ed7i/i);
      assertNoDataLeak(err);
      return true;
    }
  );

  // 2g. Valid DEFLATE boundary with wrong CRC32 -> distinctly reports CRC32 error (not truncated, not trailing)
  const badCrc = (crc32(sheetBuf) ^ 0x00000001) >>> 0;
  await assert.rejects(
    () => parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: validDyn, cdCrc: badCrc }))),
    (err) => {
      assert.match(err.message, /CRC32/i);
      assert.doesNotMatch(err.message, /c\u1eaft c\u1ee5t|trailing bytes/i);
      assertNoDataLeak(err);
      return true;
    }
  );
});

// ============================================================================
// 3. Valid PASS cases: Stored/Fixed/Dynamic/Multi-block/Multi-chunk/DD/STORE/XLSX
// ============================================================================
test("AUD-28 [Valid RFC 1951]: accepts Stored (00), Fixed Huffman (01), Dynamic Huffman (10), Multi-block (00+01+10), and Multi-chunk (>280KB) streams", async () => {
  const sheetBuf = Buffer.from(SHEET_XML, "utf8");
  const storedDefl = deflateStoredBlock(sheetBuf, true);
  const fixedDefl = zlib.deflateRawSync(sheetBuf, { strategy: zlib.constants.Z_FIXED });
  const dynDefl = zlib.deflateRawSync(sheetBuf, { level: 9 });
  const multiDefl = deflateMultiBlock(sheetBuf);

  assert.equal((storedDefl[0] >> 1) & 3, 0, "Expected BTYPE=00 Stored");
  assert.equal((fixedDefl[0] >> 1) & 3, 1, "Expected BTYPE=01 Fixed");
  assert.equal((dynDefl[0] >> 1) & 3, 2, "Expected BTYPE=10 Dynamic");

  for (const [label, comp] of [
    ["Stored BTYPE=00", storedDefl],
    ["Fixed Huffman BTYPE=01", fixedDefl],
    ["Dynamic Huffman BTYPE=10", dynDefl],
    ["Multi-block (00+01+10)", multiDefl],
  ]) {
    const rows = await parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: sheetBuf, rawCompressed: comp })));
    assert.equal(rows.length, 5, `Row count mismatch for ${label}`);
    assert.equal(rows[1][0], "SYN28001");
    assert.equal(rows[1][2], "8.555");
    assert.equal(rows[1][3], "0");
    assert.equal(rows[2][2], "");
    assert.equal(rows[3][2], "8.5");
  }

  // Multi-chunk output stream (> 280 KB XML, 3,000 rows, multi-block dynamic Huffman)
  const bigRows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>QT1</t></is></c></row>'];
  for (let r = 2; r <= 3000; r++) {
    bigRows.push(`<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>SYN${String(r).padStart(5, "0")}</t></is></c><c r="B${r}"><v>${((r % 10) + 0.125)}</v></c></row>`);
  }
  const bigXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${bigRows.join("")}</sheetData></worksheet>`;
  assert.ok(Buffer.byteLength(bigXml, "utf8") > 280 * 1024);

  const bigRowsOut = await parseXlsxBuffer(buildZip(makeEntries({ method: 8, data: bigXml })));
  assert.equal(bigRowsOut.length, 3000);
  assert.deepEqual(bigRowsOut[2999], ["SYN03000", "0.125"]);
});

test("AUD-28 [Compat]: preserves sharedStrings, inlineStr, cached formulas, empty vs 0, 8.555, Data Descriptor (with/without sig), and STORE", async () => {
  const ssXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">` +
    `<si><t>MSSV</t></si><si><t>QT1</t></si><si><t>QT2</t></si><si><t>SYN28901</t></si>` +
    `</sst>`;
  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
    `<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><f>8.5+0.055</f><v>8.555</v></c><c r="C2"><v>0</v></c></row>` +
    `<row r="3"><c r="A3" t="inlineStr"><is><t>SYN28902</t></is></c><c r="B3"/><c r="C3"><v>7.25</v></c></row>` +
    `</sheetData></worksheet>`;

  // Mixed STORE + DEFLATE + Data Descriptor (withSig & noSig)
  const zip = buildZip([
    { name: "xl/workbook.xml", data: WB_XML, method: 8, dataDescriptor: "withSig" },
    { name: "xl/_rels/workbook.xml.rels", data: RELS_XML, method: 8, dataDescriptor: "noSig" },
    { name: "xl/sharedStrings.xml", data: ssXml, method: 0 },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml, method: 8, dataDescriptor: "withSig" },
  ]);
  const rows = await parseXlsxBuffer(zip);
  assert.deepEqual(rows, [
    ["MSSV", "QT1", "QT2"],
    ["SYN28901", "8.555", "0"],
    ["SYN28902", "", "7.25"],
  ]);
  assert.equal(normScore(rows[1][1]).val, "8.555");
  assert.equal(normScore(rows[1][1]).multiDec, true);
  assert.equal(normScore(rows[1][2]).val, "0");
  assert.equal(normScore(rows[1][2]).empty, false);
  assert.equal(normScore(rows[2][1]).val, "");
  assert.equal(normScore(rows[2][1]).empty, true);

  // Also verify Data Descriptor + trailing byte is REJECTED (even when DD & CD agree on oversized cs!)
  const badDdPayload = Buffer.concat([zlib.deflateRawSync(Buffer.from(sheetXml, "utf8")), Buffer.from([0x00])]);
  const badDdZip = buildZip([
    { name: "xl/workbook.xml", data: WB_XML, method: 8, dataDescriptor: "withSig" },
    { name: "xl/_rels/workbook.xml.rels", data: RELS_XML, method: 8, dataDescriptor: "noSig" },
    { name: "xl/sharedStrings.xml", data: ssXml, method: 0 },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml, method: 8, rawCompressed: badDdPayload, dataDescriptor: "withSig" },
  ]);
  await assert.rejects(() => parseXlsxBuffer(badDdZip), /d\u01b0 d\u1eef li\u1ec7u|trailing bytes/i);
});
