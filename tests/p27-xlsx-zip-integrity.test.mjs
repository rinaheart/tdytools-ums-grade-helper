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
// real browser DOMParser + DecompressionStream is verified separately in Chromium)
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

// Extract real parseXlsxBuffer + normScore + constants from src/core/ums-grade-helper.js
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
// Synthetic ZIP / XLSX builder with fine-grained control over CRC32, LFH, CD,
// Data Descriptor (16-byte with sig / 12-byte without sig / malformed / missing),
// Extra fields (0x7075, 0x0001, 0x5455, truncated), raw filename bytes, and spans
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

function makeExtraBlock(headerId, payloadBuf) {
  const b = Buffer.alloc(4 + payloadBuf.length);
  b.writeUInt16LE(headerId, 0);
  b.writeUInt16LE(payloadBuf.length, 2);
  payloadBuf.copy(b, 4);
  return b;
}

function makeUnicodeExtra0x7075(rawNameBuf, unicodeStr, opts = {}) {
  const version = opts.version ?? 1;
  const nameCrc = opts.nameCrc ?? crc32(rawNameBuf);
  const utf8Bytes = opts.rawUnicodeBytes ? Buffer.from(opts.rawUnicodeBytes) : Buffer.from(unicodeStr, "utf8");
  const payload = Buffer.alloc(5 + utf8Bytes.length);
  payload.writeUInt8(version, 0);
  payload.writeUInt32LE(nameCrc >>> 0, 1);
  utf8Bytes.copy(payload, 5);
  return makeExtraBlock(0x7075, payload);
}

function buildZipCustom(entries, zipOpts = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const e of entries) {
    const rawName = e.rawNameBytes ? Buffer.from(e.rawNameBytes) : Buffer.from(e.name, "utf8");
    const lfhName = e.lfhRawNameBytes ? Buffer.from(e.lfhRawNameBytes) : rawName;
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
    const defaultGp = useDD ? 0x0008 : 0x0000;
    const cdGp = e.cdGp ?? e.gp ?? defaultGp;
    const lfhGp = e.lfhGp ?? e.gp ?? defaultGp;

    const lfhCrc = (e.lfhCrc ?? (useDD ? 0 : cdCrc)) >>> 0;
    const lfhCompSize = (e.lfhCompSize ?? (useDD ? 0 : cdCompSize)) >>> 0;
    const lfhUncompSize = (e.lfhUncompSize ?? (useDD ? 0 : cdUncompSize)) >>> 0;

    const lfhExtra = e.lfhExtra ? Buffer.from(e.lfhExtra) : Buffer.alloc(0);
    const cdExtra = e.cdExtra ? Buffer.from(e.cdExtra) : Buffer.alloc(0);
    const cdComment = e.cdComment ? Buffer.from(e.cdComment) : Buffer.alloc(0);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(e.lfhSig ?? 0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(lfhGp, 6);
    lfh.writeUInt16LE(e.lfhMethod ?? method, 8);
    lfh.writeUInt32LE(lfhCrc, 14);
    lfh.writeUInt32LE(lfhCompSize, 18);
    lfh.writeUInt32LE(lfhUncompSize, 22);
    lfh.writeUInt16LE(e.lfhNameLen ?? lfhName.length, 26);
    lfh.writeUInt16LE(e.lfhExtraLen ?? lfhExtra.length, 28);

    // Optional Data Descriptor appended immediately after compressed data
    let ddBuf = Buffer.alloc(0);
    if (e.dataDescriptor === "withSig") {
      ddBuf = Buffer.alloc(16);
      ddBuf.writeUInt32LE(e.ddSig ?? 0x08074b50, 0);
      ddBuf.writeUInt32LE((e.ddCrc ?? cdCrc) >>> 0, 4);
      ddBuf.writeUInt32LE((e.ddCompSize ?? cdCompSize) >>> 0, 8);
      ddBuf.writeUInt32LE((e.ddUncompSize ?? cdUncompSize) >>> 0, 12);
    } else if (e.dataDescriptor === "noSig") {
      ddBuf = Buffer.alloc(12);
      ddBuf.writeUInt32LE((e.ddCrc ?? cdCrc) >>> 0, 0);
      ddBuf.writeUInt32LE((e.ddCompSize ?? cdCompSize) >>> 0, 4);
      ddBuf.writeUInt32LE((e.ddUncompSize ?? cdUncompSize) >>> 0, 8);
    } else if (Buffer.isBuffer(e.dataDescriptor)) {
      ddBuf = e.dataDescriptor;
    }

    const thisLfhOffset = e.lfhOffsetOverride ?? offset;
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(e.cdSig ?? 0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(cdGp, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(cdCrc, 16);
    cd.writeUInt32LE(cdCompSize, 20);
    cd.writeUInt32LE(cdUncompSize, 24);
    cd.writeUInt16LE(rawName.length, 28);
    cd.writeUInt16LE(cdExtra.length, 30);
    cd.writeUInt16LE(cdComment.length, 32);
    cd.writeUInt32LE(thisLfhOffset >>> 0, 42);
    cdParts.push(Buffer.concat([cd, rawName, cdExtra, cdComment]));

    if (!e.skipLocalWrite) {
      const localBlock = Buffer.concat([lfh, lfhName, lfhExtra, compData, ddBuf]);
      localParts.push(localBlock);
      offset += localBlock.length;
    }
  }

  let localSection = Buffer.concat(localParts);
  if (typeof zipOpts.truncateLocalTo === "number") {
    localSection = localSection.subarray(0, zipOpts.truncateLocalTo);
  }
  const cdSection = Buffer.concat(cdParts);
  const cdOffset = zipOpts.cdOffsetOverride ?? localSection.length;
  const cdSize = zipOpts.cdSizeOverride ?? cdSection.length;
  const cdCount = zipOpts.cdCountOverride ?? entries.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(zipOpts.eocdSig ?? 0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(cdCount, 8);
  eocd.writeUInt16LE(cdCount, 10);
  eocd.writeUInt32LE(cdSize >>> 0, 12);
  eocd.writeUInt32LE(cdOffset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  const full = Buffer.concat([localSection, cdSection, eocd]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

const DEFAULT_WB =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  `<sheets><sheet name="BangDiem" sheetId="1" r:id="rId1"/></sheets></workbook>`;

function makeRels(target = "worksheets/sheet1.xml") {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/>` +
    `</Relationships>`
  );
}

const DEFAULT_SHEET =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
  `<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>HoTen</t></is></c><c r="C1" t="inlineStr"><is><t>QT1</t></is></c></row>` +
  `<row r="2"><c r="A2" t="inlineStr"><is><t>SYN27001</t></is></c><c r="B2" t="inlineStr"><is><t>SYNTHETIC_STUDENT_ALPHA</t></is></c><c r="C2"><v>8.555</v></c></row>` +
  `<row r="3"><c r="A3" t="inlineStr"><is><t>SYN27002</t></is></c><c r="B3" t="inlineStr"><is><t>SYNTHETIC_STUDENT_BETA</t></is></c><c r="C3"><v>0</v></c></row>` +
  `</sheetData></worksheet>`;

function baseEntries(overrides = {}) {
  return [
    { name: "xl/workbook.xml", data: DEFAULT_WB, ...(overrides.wb || {}) },
    { name: "xl/_rels/workbook.xml.rels", data: makeRels(overrides.target || "worksheets/sheet1.xml"), ...(overrides.rels || {}) },
    { name: overrides.sheetPath || "xl/worksheets/sheet1.xml", data: overrides.sheetXml || DEFAULT_SHEET, ...(overrides.sheet || {}) },
  ];
}

// ============================================================================
// 1. P1 — Incremental CRC32 verification (STORE, DEFLATE, multi-chunk, mismatch)
// ============================================================================
test("AUD-27 [P1-CRC32]: valid STORE and valid DEFLATE (incl. multi-chunk >200KB XML) pass incremental CRC32", async () => {
  // Valid STORE
  const storeBuf = buildZipCustom(baseEntries({ wb: { method: 0 }, rels: { method: 0 }, sheet: { method: 0 } }));
  const storeRows = await parseXlsxBuffer(storeBuf);
  assert.deepEqual(storeRows, [
    ["MSSV", "HoTen", "QT1"],
    ["SYN27001", "SYNTHETIC_STUDENT_ALPHA", "8.555"],
    ["SYN27002", "SYNTHETIC_STUDENT_BETA", "0"],
  ]);

  // Valid DEFLATE (multi-chunk XML > 280KB to prove incremental chunked CRC32 accumulation)
  const bigRows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>QT1</t></is></c></row>'];
  for (let r = 2; r <= 3000; r++) {
    const id = `SYN${String(r).padStart(5, "0")}`;
    const score = ((r % 10) + 0.25).toString();
    bigRows.push(`<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>${id}</t></is></c><c r="B${r}"><v>${score}</v></c></row>`);
  }
  const bigSheetXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${bigRows.join("")}</sheetData></worksheet>`;
  assert.ok(Buffer.byteLength(bigSheetXml, "utf8") > 280 * 1024, "Multi-chunk test XML must exceed 280KB");

  const deflateBuf = buildZipCustom(baseEntries({ sheetXml: bigSheetXml, sheet: { method: 8 } }));
  const deflateRows = await parseXlsxBuffer(deflateBuf);
  assert.equal(deflateRows.length, 3000);
  assert.deepEqual(deflateRows[0], ["MSSV", "QT1"]);
  assert.deepEqual(deflateRows[2999], ["SYN03000", "0.25"]);
});

test("AUD-27 [P1-CRC32]: rejects CRC32 mismatch on STORE, DEFLATE, multi-chunk DEFLATE, and workbook XML with zero data leak", async () => {
  // 1a. STORE: flipped byte in payload with identical length, CD/LFH keep original CRC
  const rawSheet = Buffer.from(DEFAULT_SHEET, "utf8");
  const realCrc = crc32(rawSheet);
  const tamperedRaw = Buffer.from(rawSheet);
  const idxScore = tamperedRaw.indexOf("8.555");
  assert.ok(idxScore > 0);
  tamperedRaw[idxScore] = "9".charCodeAt(0); // same byte length, different CRC32
  const storeTampered = buildZipCustom(
    baseEntries({
      sheet: {
        method: 0,
        data: rawSheet,
        rawCompressed: tamperedRaw,
        cdCrc: realCrc,
        lfhCrc: realCrc,
        cdCompSize: rawSheet.length,
        cdUncompSize: rawSheet.length,
      },
    })
  );
  await assert.rejects(() => parseXlsxBuffer(storeTampered), (err) => {
    assert.match(err.message, /CRC32/i);
    assert.ok(!err.message.includes("SYNTHETIC_STUDENT_ALPHA"), "Must not leak student/XML data");
    assert.ok(!err.message.includes("SYN27001"), "Must not leak MSSV");
    return true;
  });

  // 1b. DEFLATE: valid deflate payload of exact same uncompressed length, wrong CRC32 in CD/LFH
  const wrongCrc = (realCrc ^ 0x00000001) >>> 0;
  const deflateBadCrc = buildZipCustom(
    baseEntries({
      sheet: { method: 8, cdCrc: wrongCrc, lfhCrc: wrongCrc },
    })
  );
  await assert.rejects(() => parseXlsxBuffer(deflateBadCrc), (err) => {
    assert.match(err.message, /CRC32/i);
    assert.ok(!err.message.includes("SYNTHETIC_STUDENT_ALPHA"));
    assert.ok(!err.message.includes("<worksheet"));
    return true;
  });

  // 1c. Multi-chunk DEFLATE (> 220KB XML) with single-bit CRC32 mismatch at end
  const rows = [];
  for (let r = 1; r <= 2000; r++) {
    rows.push(`<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>SYN${r}</t></is></c><c r="B${r}"><v>7.5</v></c></row>`);
  }
  const bigXml = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`;
  const bigBadCrc = (crc32(Buffer.from(bigXml, "utf8")) ^ 0x80000000) >>> 0;
  const multiChunkBad = buildZipCustom(baseEntries({ sheetXml: bigXml, sheet: { method: 8, cdCrc: bigBadCrc, lfhCrc: bigBadCrc } }));
  await assert.rejects(() => parseXlsxBuffer(multiChunkBad), /CRC32/i);

  // 1d. Central Directory CRC wrong on xl/workbook.xml itself
  const wbWrongCrc = (crc32(Buffer.from(DEFAULT_WB, "utf8")) ^ 0xdeadbeef) >>> 0;
  const wbBad = buildZipCustom(baseEntries({ wb: { method: 8, cdCrc: wbWrongCrc, lfhCrc: wbWrongCrc } }));
  await assert.rejects(() => parseXlsxBuffer(wbBad), /CRC32/i);
});

// ============================================================================
// 2. P1 — Data Descriptor (bit 3 = 0x0008) with & without 0x08074b50 signature
// ============================================================================
test("AUD-27 [P1-DataDescriptor]: accepts valid Data Descriptor both WITH (16B) and WITHOUT (12B) signature 0x08074b50", async () => {
  // With 0x08074b50 signature (16 bytes), LFH crc/cs/us = 0, bit 3 set
  const ddWithSig = buildZipCustom(
    baseEntries({
      wb: { method: 8, dataDescriptor: "withSig" },
      rels: { method: 8, dataDescriptor: "withSig" },
      sheet: { method: 8, dataDescriptor: "withSig" },
    })
  );
  const rowsSig = await parseXlsxBuffer(ddWithSig);
  assert.equal(rowsSig.length, 3);
  assert.equal(rowsSig[1][0], "SYN27001");
  assert.equal(rowsSig[1][2], "8.555");

  // Without signature (12 bytes), LFH crc/cs/us = 0, bit 3 set (mixed STORE + DEFLATE)
  const ddNoSig = buildZipCustom(
    baseEntries({
      wb: { method: 0, dataDescriptor: "noSig" },
      rels: { method: 8, dataDescriptor: "noSig" },
      sheet: { method: 8, dataDescriptor: "noSig" },
    })
  );
  const rowsNoSig = await parseXlsxBuffer(ddNoSig);
  assert.equal(rowsNoSig.length, 3);
  assert.equal(rowsNoSig[2][0], "SYN27002");
  assert.equal(rowsNoSig[2][2], "0");
});

test("AUD-27 [P1-DataDescriptor]: rejects wrong CRC/compSize/uncompSize, truncated/missing DD, and LFH/CD bit-3 mismatch", async () => {
  const sheetRaw = Buffer.from(DEFAULT_SHEET, "utf8");
  const sheetDeflated = zlib.deflateRawSync(sheetRaw);
  const sheetCrc = crc32(sheetRaw);

  // Wrong CRC in Data Descriptor (16-byte)
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { dataDescriptor: "withSig", ddCrc: (sheetCrc ^ 1) >>> 0 } }))),
    /Data Descriptor/i
  );

  // Wrong compressed size in Data Descriptor
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { dataDescriptor: "withSig", ddCompSize: sheetDeflated.length + 1 } }))),
    /Data Descriptor/i
  );

  // Wrong uncompressed size in Data Descriptor (12-byte)
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { dataDescriptor: "noSig", ddUncompSize: sheetRaw.length + 1 } }))),
    /Data Descriptor/i
  );

  // Missing Data Descriptor when bit 3 is set (0 bytes written after compressed data on last entry)
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { gp: 0x0008, lfhCrc: 0, lfhCompSize: 0, lfhUncompSize: 0 } }))),
    /Data Descriptor/i
  );

  // Truncated Data Descriptor (only 8 bytes written before cdOffset)
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { gp: 0x0008, lfhCrc: 0, lfhCompSize: 0, lfhUncompSize: 0, dataDescriptor: Buffer.alloc(8) } }))),
    /Data Descriptor/i
  );

  // LFH/CD bit-3 flag mismatch: CD sets bit 3, LFH does not
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { dataDescriptor: "withSig", cdGp: 0x0008, lfhGp: 0x0000 } }))),
    /LFH\/CD/i
  );

  // LFH/CD bit-3 flag mismatch: LFH sets bit 3, CD does not
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdGp: 0x0000, lfhGp: 0x0008 } }))),
    /LFH\/CD/i
  );

  // Bit 3 set, LFH has non-zero mismatched size/CRC
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { dataDescriptor: "withSig", lfhUncompSize: 12345 } }))),
    /LFH\/CD/i
  );
});

// ============================================================================
// 3. P2 — Entry overlap, LFH overlap, DD overlap, and CD boundary validation
// ============================================================================
test("AUD-27 [P2-Boundaries]: rejects entry overlap, LFH overlap, DD overlapping next LFH, and out-of-bounds spans", async () => {
  // 3a. Local Header overlap: two distinct entries pointing to the exact same LFH offset
  const wbBytes = Buffer.from(DEFAULT_WB, "utf8");
  const wbDefl = zlib.deflateRawSync(wbBytes);
  const wbCrc = crc32(wbBytes);
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([
          { name: "xl/workbook.xml", data: wbBytes },
          { name: "xl/_rels/workbook.xml.rels", data: makeRels() },
          { name: "xl/worksheets/sheet1.xml", data: DEFAULT_SHEET },
          // Craft alias entry pointing to offset 0 (overlaps xl/workbook.xml LFH!)
          {
            name: "xl/workbook.xml", // exact same rawName so LFH name matches — wait use distinct name via skip?
            // Use a second entry with distinct name whose lfhOffsetOverride = 0 will fail LFH/CD name check first;
            // To specifically trigger span overlap (two valid LFH headers overlapping), embed entry B inside entry A's STORE payload!
            skipLocalWrite: true,
            lfhOffsetOverride: 0,
            data: wbBytes,
            rawCompressed: wbDefl,
            cdCrc: wbCrc,
          },
        ])
      ),
    /trùng|chồng lấn|LFH/i
  );

  // 3b. True Entry Overlap: Entry 2's valid LFH is embedded INSIDE Entry 1's STORE payload!
  const innerName = Buffer.from("xl/worksheets/sheet1.xml", "utf8");
  const innerRaw = Buffer.from(DEFAULT_SHEET, "utf8");
  const innerComp = zlib.deflateRawSync(innerRaw);
  const innerCrc = crc32(innerRaw);
  const innerLfh = Buffer.alloc(30);
  innerLfh.writeUInt32LE(0x04034b50, 0);
  innerLfh.writeUInt16LE(20, 4);
  innerLfh.writeUInt16LE(0, 6);
  innerLfh.writeUInt16LE(8, 8);
  innerLfh.writeUInt32LE(innerCrc, 14);
  innerLfh.writeUInt32LE(innerComp.length, 18);
  innerLfh.writeUInt32LE(innerRaw.length, 22);
  innerLfh.writeUInt16LE(innerName.length, 26);
  innerLfh.writeUInt16LE(0, 28);
  const embeddedSheetRecord = Buffer.concat([innerLfh, innerName, innerComp]);

  // Outer unused STORE entry holds embeddedSheetRecord as its payload; Entry 2 points directly into it!
  const outerName = "xl/unused_container.bin";
  const outerLfhSize = 30 + Buffer.byteLength(outerName, "utf8");
  const entryOverlapZip = buildZipCustom([
    { name: outerName, method: 0, data: embeddedSheetRecord },
    {
      name: "xl/worksheets/sheet1.xml",
      method: 8,
      data: innerRaw,
      rawCompressed: innerComp,
      cdCrc: innerCrc,
      skipLocalWrite: true,
      lfhOffsetOverride: outerLfhSize, // starts inside outer's compressed payload!
    },
    { name: "xl/workbook.xml", data: DEFAULT_WB },
    { name: "xl/_rels/workbook.xml.rels", data: makeRels() },
  ]);
  await assert.rejects(() => parseXlsxBuffer(entryOverlapZip), /chồng lấn/i);

  // 3c. Data Descriptor overlapping next entry's LFH:
  // Construct Entry 1 with bit 3 + valid 16-byte DD, but place Entry 2's LFH inside Entry 1's DD span
  // Specifically, put Entry 1 with payload whose trailing 12 bytes are a valid no-sig DD, OR craft Entry 2 starting at ddOff + 4:
  // Even cleaner: Entry 1 has STORE data = [pad, nextEntryLfh+data], wait — let's make Entry 1 have DD (16 bytes),
  // and place a valid Entry 2 right at `entry1.ddOff`? If Entry 2's LFH starts at `ddOff`, its signature is 0x04034b50,
  // whereas if Entry 1's CRC == 0x04034b50 (or Entry 1 uses STORE with DD overlapping Entry 2 via extra field)!
  // Cleanest exact test: Entry 1 has `dataDescriptor: "withSig"` (16 bytes: [0x08074b50, crc, cs, us]),
  // AND Entry 2's LFH sits at `outerLfhSize` inside a STORE payload? Better yet: Entry 1's `lfhExtra` contains Entry 2's entire LFH+data!
  const ddOverlapOuterName = "xl/dd_holder.bin";
  const ddOuterLfhSize = 30 + Buffer.byteLength(ddOverlapOuterName, "utf8");
  // Embed a valid TLV extra field (headerId 0x9999) inside Entry 1's LFH extra containing Entry 2's valid LFH+data!
  const holderExtra = makeExtraBlock(0x9999, embeddedSheetRecord);
  const lfhExtraOverlapZip = buildZipCustom([
    { name: ddOverlapOuterName, method: 0, data: Buffer.from("ok"), lfhExtra: holderExtra },
    {
      name: "xl/worksheets/sheet1.xml",
      method: 8,
      data: innerRaw,
      rawCompressed: innerComp,
      cdCrc: innerCrc,
      skipLocalWrite: true,
      lfhOffsetOverride: ddOuterLfhSize + 4, // starts inside Entry 1's LFH extra header!
    },
    { name: "xl/workbook.xml", data: DEFAULT_WB },
    { name: "xl/_rels/workbook.xml.rels", data: makeRels() },
  ]);
  await assert.rejects(() => parseXlsxBuffer(lfhExtraOverlapZip), /chồng lấn/i);

  // 3d. Data Descriptor overlapping next entry directly:
  // Entry 1 has bit 3 set, followed by 12-byte DD where Entry 2's LFH starts at `ddOff` (no gap) AND Entry 1's DD is checked first.
  // Make Entry 1's `ddOff + 16` extend past `entry2LfhOffset` by crafting Entry 2 at `ddOff + 4`?
  // Wait: if Entry 1 has 16-byte DD `[0x08074b50, crc, cs, us]`, we can craft a synthetic entry whose LFH sits at `ddOff + 12` if `us === 0x04034b50`,
  // OR craft a 2-entry archive where Entry 1 has `dataDescriptor: "withSig"` (ends at ddOff + 16) and Entry 0's payload overlaps Entry 1's DD!
  // Let's craft Entry 0 (STORE) whose payload contains BOTH Entry 1 (with DD) + 12 bytes, while Entry 1's DD extends into Entry 2's space:
  // Even simpler: Entry 0 (STORE) payload = [Entry 1 LFH + Entry 1 comp + Entry 1 16-byte DD]; Entry 1's span [lfh1, dd1End] overlaps Entry 0's span [0, end0]!
  const e1Name = Buffer.from("xl/workbook.xml", "utf8");
  const e1Raw = Buffer.from(DEFAULT_WB, "utf8");
  const e1Comp = zlib.deflateRawSync(e1Raw);
  const e1Crc = crc32(e1Raw);
  const e1Lfh = Buffer.alloc(30);
  e1Lfh.writeUInt32LE(0x04034b50, 0);
  e1Lfh.writeUInt16LE(20, 4);
  e1Lfh.writeUInt16LE(0x0008, 6);
  e1Lfh.writeUInt16LE(8, 8);
  e1Lfh.writeUInt16LE(e1Name.length, 26);
  const e1Dd = Buffer.alloc(16);
  e1Dd.writeUInt32LE(0x08074b50, 0);
  e1Dd.writeUInt32LE(e1Crc, 4);
  e1Dd.writeUInt32LE(e1Comp.length, 8);
  e1Dd.writeUInt32LE(e1Raw.length, 12);
  const e1Total = Buffer.concat([e1Lfh, e1Name, e1Comp, e1Dd]);
  const ddOverlapZip = buildZipCustom([
    { name: "xl/outer_pad.bin", method: 0, data: e1Total },
    {
      name: "xl/workbook.xml",
      method: 8,
      gp: 0x0008,
      data: e1Raw,
      rawCompressed: e1Comp,
      cdCrc: e1Crc,
      skipLocalWrite: true,
      lfhOffsetOverride: 30 + Buffer.byteLength("xl/outer_pad.bin", "utf8"),
    },
    { name: "xl/_rels/workbook.xml.rels", data: makeRels() },
    { name: "xl/worksheets/sheet1.xml", data: DEFAULT_SHEET },
  ]);
  await assert.rejects(() => parseXlsxBuffer(ddOverlapZip), /chồng lấn/i);

  // 3e. Entry out-of-bounds: compressed data extends past cdOffset
  const oobZip = buildZipCustom(
    baseEntries({ sheet: { method: 0, cdCompSize: Buffer.byteLength(DEFAULT_SHEET, "utf8") + 64, lfhCompSize: Buffer.byteLength(DEFAULT_SHEET, "utf8") + 64 } })
  );
  await assert.rejects(() => parseXlsxBuffer(oobZip), /metadata|biên|LFH/i);
});

// ============================================================================
// 4. P2 — Filename encoding (bit 11 UTF-8 vs 7-bit ASCII), fatal decode,
//         LFH/CD raw name parity, Extra Field TLV, 0x7075 Unicode Path, 0x0001 ZIP64
// ============================================================================
test("AUD-27 [P2-Encoding]: accepts valid UTF-8 filename with bit 11, ASCII without bit 11, benign extra 0x5455, and valid 0x7075", async () => {
  // Valid UTF-8 worksheet path WITH bit 11 (0x0800) set + valid 0x7075 Unicode Path + benign 0x5455 extra
  const utf8Path = "xl/worksheets/bảng_điểm.xml";
  const rawUtf8Bytes = Buffer.from(utf8Path, "utf8");
  const unicodeExtra = makeUnicodeExtra0x7075(rawUtf8Bytes, utf8Path);
  const benignTimestampExtra = makeExtraBlock(0x5455, Buffer.from([0x01, 0x10, 0x20, 0x30, 0x40]));
  const combinedExtra = Buffer.concat([benignTimestampExtra, unicodeExtra]);

  const validUtf8Zip = buildZipCustom(
    baseEntries({
      target: "worksheets/bảng_điểm.xml",
      sheetPath: utf8Path,
      wb: { gp: 0x0000, cdExtra: benignTimestampExtra, lfhExtra: benignTimestampExtra }, // ASCII without bit 11 (Excel standard)
      rels: { gp: 0x0000 },
      sheet: { gp: 0x0800, cdExtra: combinedExtra, lfhExtra: combinedExtra }, // UTF-8 with bit 11 + valid 0x7075
    })
  );
  const rows = await parseXlsxBuffer(validUtf8Zip);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], "SYN27001");
  assert.equal(rows[1][2], "8.555");
});

test("AUD-27 [P2-Encoding]: rejects invalid UTF-8 (fatal), non-ASCII without bit 11, control/backslash chars, LFH/CD name mismatch, and bad extra fields", async () => {
  // 4a. Invalid UTF-8 byte sequence WITH bit 11 set (must fail fatally, never silently decode U+FFFD)
  const invalidUtf8Bytes = Buffer.from([0x78, 0x6c, 0x2f, 0xff, 0xfe, 0x2e, 0x78, 0x6d, 0x6c]);
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([
          ...baseEntries(),
          { name: "ignored", rawNameBytes: invalidUtf8Bytes, gp: 0x0800, data: "<x/>" },
        ])
      ),
    /encoding/i
  );

  // 4b. Non-ASCII bytes WITHOUT bit 11 set (CP437 / ambiguous legacy encoding)
  const cp437Bytes = Buffer.from([0x78, 0x6c, 0x2f, 0x62, 0xe9, 0x2e, 0x78, 0x6d, 0x6c]);
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([
          ...baseEntries(),
          { name: "ignored", rawNameBytes: cp437Bytes, gp: 0x0000, data: "<x/>" },
        ])
      ),
    /encoding/i
  );

  // 4c. Valid UTF-8 bytes WITHOUT bit 11 set must ALSO be rejected (bit 11 required for non-ASCII)
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom(
          baseEntries({
            target: "worksheets/bảng_điểm.xml",
            sheetPath: "xl/worksheets/bảng_điểm.xml",
            sheet: { gp: 0x0000 },
          })
        )
      ),
    /encoding/i
  );

  // 4d. Backslash or control character in filename
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([...baseEntries(), { name: "xl\\evil.xml", data: "<x/>" }])
      ),
    /encoding/i
  );
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([...baseEntries(), { name: "ignored", rawNameBytes: Buffer.from("xl/bad\x01.xml"), data: "<x/>" }])
      ),
    /encoding/i
  );

  // 4e. LFH vs CD bit 11 mismatch
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdGp: 0x0800, lfhGp: 0x0000 } }))),
    /LFH\/CD/i
  );

  // 4f. LFH raw filename bytes differ from CD raw filename bytes (same length)
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom(
          baseEntries({
            sheet: { lfhRawNameBytes: Buffer.from("xl/worksheets/sheet9.xml", "utf8") },
          })
        )
      ),
    /LFH\/CD/i
  );

  // 4g. Info-ZIP Unicode Path Extra Field (0x7075) spoofed name (mismatch vs entry name)
  const sheetNameBytes = Buffer.from("xl/worksheets/sheet1.xml", "utf8");
  const spoofed0x7075 = makeUnicodeExtra0x7075(sheetNameBytes, "xl/worksheets/spoofed.xml");
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdExtra: spoofed0x7075 } }))),
    /Unicode extra/i
  );

  // 4h. Info-ZIP 0x7075 with bad CRC32 of raw name
  const badCrc0x7075 = makeUnicodeExtra0x7075(sheetNameBytes, "xl/worksheets/sheet1.xml", { nameCrc: 0x12345678 });
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdExtra: badCrc0x7075 } }))),
    /Unicode extra/i
  );

  // 4i. Info-ZIP 0x7075 with invalid UTF-8 payload
  const badUtf80x7075 = makeUnicodeExtra0x7075(sheetNameBytes, "", { rawUnicodeBytes: [0xff, 0xfe] });
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { lfhExtra: badUtf80x7075 } }))),
    /Unicode extra/i
  );

  // 4j. Truncated extra field TLV (header declares 20 bytes, only 4 bytes present)
  const truncExtra = Buffer.from([0x55, 0x54, 0x14, 0x00, 0x01, 0x02, 0x03, 0x04]);
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdExtra: truncExtra } }))),
    /extra field/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { lfhExtra: truncExtra } }))),
    /extra field/i
  );

  // 4k. ZIP64 extra field (0x0001) in CD or LFH
  const zip64Extra = makeExtraBlock(0x0001, Buffer.alloc(16));
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { cdExtra: zip64Extra } }))),
    /ZIP64/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries({ sheet: { lfhExtra: zip64Extra } }))),
    /ZIP64/i
  );
});

// ============================================================================
// 5. Duplicate entries, malformed ZIP metadata, and backward compatibility
// ============================================================================
test("AUD-27 [Metadata & Compat]: rejects duplicate entries & malformed CD/EOCD, preserves Excel sharedStrings/formulas/empty-vs-0/normScore", async () => {
  // Duplicate entry (case-insensitive)
  await assert.rejects(
    () =>
      parseXlsxBuffer(
        buildZipCustom([...baseEntries(), { name: "XL/WORKSHEETS/SHEET1.XML", data: DEFAULT_SHEET }])
      ),
    /trùng/i
  );

  // Malformed EOCD (bad signature)
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries(), { eocdSig: 0x06054b51 })),
    /EOCD/i
  );

  // Malformed CD: cdOffset > eocd
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries(), { cdOffsetOverride: 999999 })),
    /Central Directory/i
  );

  // Malformed CD: cdSize truncated / misaligned
  await assert.rejects(
    () => parseXlsxBuffer(buildZipCustom(baseEntries(), { cdSizeOverride: 10 })),
    /CD/i
  );

  // Backward compatibility: Excel-style sharedStrings + cached formula + empty vs explicit 0 + raw 8.555 + Data Descriptor
  const ssXml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">` +
    `<si><t>MSSV</t></si><si><t>QT1</t></si><si><t>QT2</t></si><si><t>SYN27999</t></si>` +
    `</sst>`;
  const compatSheet =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
    `<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><f>8.5+0.055</f><v>8.555</v></c><c r="C2"><v>0</v></c></row>` +
    `<row r="3"><c r="A3" t="inlineStr"><is><t>SYN27998</t></is></c><c r="B3"/><c r="C3"><v>7.25</v></c></row>` +
    `</sheetData></worksheet>`;
  const compatZip = buildZipCustom([
    { name: "xl/workbook.xml", data: DEFAULT_WB, dataDescriptor: "withSig" },
    { name: "xl/_rels/workbook.xml.rels", data: makeRels(), dataDescriptor: "noSig" },
    { name: "xl/sharedStrings.xml", data: ssXml, method: 0 },
    { name: "xl/worksheets/sheet1.xml", data: compatSheet, dataDescriptor: "withSig" },
  ]);
  const rows = await parseXlsxBuffer(compatZip);
  assert.deepEqual(rows, [
    ["MSSV", "QT1", "QT2"],
    ["SYN27999", "8.555", "0"],
    ["SYN27998", "", "7.25"],
  ]);
  assert.equal(normScore(rows[1][1]).val, "8.555");
  assert.equal(normScore(rows[1][1]).multiDec, true);
  assert.equal(normScore(rows[1][2]).val, "0");
  assert.equal(normScore(rows[1][2]).empty, false);
  assert.equal(normScore(rows[2][1]).val, "");
  assert.equal(normScore(rows[2][1]).empty, true);
});
