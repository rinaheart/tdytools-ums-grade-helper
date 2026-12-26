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
// real Headless Chromium DOMParser + DecompressionStream is verified separately)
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
      let p = lt + 1;
      let inQ = "";
      while (p < len) {
        const ch = xml[p];
        if (inQ) {
          if (ch === inQ) inQ = "";
        } else if (ch === '"' || ch === "'") {
          inQ = ch;
        } else if (ch === ">") {
          break;
        }
        p++;
      }
      if (p >= len) return makeErr();
      let rawTag = xml.slice(lt + 1, p).trim();
      const selfClose = rawTag.endsWith("/");
      if (selfClose) rawTag = rawTag.slice(0, -1).trim();
      const sp = rawTag.search(/\s/);
      const tagName = sp < 0 ? rawTag : rawTag.slice(0, sp);
      if (!tagName) return makeErr();
      const attrSrc = sp < 0 ? "" : rawTag.slice(sp + 1);
      const rawAttrs = [];
      const attrRx = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let am;
      while ((am = attrRx.exec(attrSrc))) {
        rawAttrs.push({ name: am[1], value: decodeXmlEntities(am[2] !== undefined ? am[2] : am[3]) });
      }
      const parentNs = stack[stack.length - 1].nsMap;
      const nsMap = { ...parentNs };
      for (const a of rawAttrs) {
        if (a.name === "xmlns") nsMap[""] = a.value;
        else if (a.name.startsWith("xmlns:")) nsMap[a.name.slice(6)] = a.value;
      }
      const colon = tagName.indexOf(":");
      const prefix = colon > 0 ? tagName.slice(0, colon) : "";
      const localName = colon > 0 ? tagName.slice(colon + 1) : tagName;
      const nsUri = prefix ? nsMap[prefix] || null : nsMap[""] || null;
      const attrs = rawAttrs.map((a) => {
        const ac = a.name.indexOf(":");
        if (ac > 0 && !a.name.startsWith("xmlns:")) {
          const ap = a.name.slice(0, ac);
          return { name: a.name, localName: a.name.slice(ac + 1), namespaceURI: nsMap[ap] || null, value: a.value };
        }
        return { name: a.name, localName: a.name, namespaceURI: null, value: a.value };
      });
      const node = new MiniXmlNode(tagName, localName, nsUri, attrs);
      stack[stack.length - 1].node.children.push(node);
      if (stack.length === 1) sawRoot = true;
      if (!selfClose) stack.push({ node, nsMap });
      i = p + 1;
    }
    if (!sawRoot || stack.length !== 1) return makeErr();
    return root;
  }
}

function loadParseXlsxBuffer() {
  const mConst = coreSrc.match(/const MAX_XLSX_BYTES =[\s\S]*?const MAX_XLSX_CELLS = \d+;/);
  assert.ok(mConst, "Could not locate MAX_XLSX_* constants");
  const mFn = coreSrc.match(/  const parseXlsxBuffer = (async \([\s\S]*?\n  \});/);
  assert.ok(mFn, "Could not locate parseXlsxBuffer in ums-grade-helper.js");
  const fn = vm.runInNewContext(`${mConst[0]}\n(${mFn[1]})`, {
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int32Array,
    DataView,
    ArrayBuffer,
    Map,
    Set,
    Error,
    Math,
    Number,
    String,
    Array,
    Object,
    Promise,
    RegExp,
    TextDecoder: globalThis.TextDecoder,
    DecompressionStream: globalThis.DecompressionStream,
    DOMParser: MiniDOMParser
  });
  return async (buf) => {
    const res = await fn(buf);
    return Array.from(res.matrix, (r) => Array.from(r));
  };
}

const parseXlsxBuffer = loadParseXlsxBuffer();

// ============================================================================
// Pure-Node ZIP + RFC 1951 bit-level Huffman fixture builder (100% synthetic)
// ============================================================================
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

class BitWriter {
  constructor() {
    this.bytes = [];
    this.cur = 0;
    this.bits = 0;
  }
  writeBits(val, n) {
    for (let i = 0; i < n; i++) {
      this.cur |= ((val >>> i) & 1) << this.bits;
      this.bits++;
      if (this.bits === 8) {
        this.bytes.push(this.cur);
        this.cur = 0;
        this.bits = 0;
      }
    }
  }
  writeRevBits(val, n) {
    for (let i = n - 1; i >= 0; i--) this.writeBits((val >>> i) & 1, 1);
  }
  alignByte() {
    if (this.bits > 0) {
      this.bytes.push(this.cur);
      this.cur = 0;
      this.bits = 0;
    }
  }
  writeBytes(buf) {
    this.alignByte();
    for (const b of buf) this.bytes.push(b);
  }
  finish() {
    this.alignByte();
    return Buffer.from(this.bytes);
  }
}

const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function canonicalCodes(lens) {
  const max = Math.max(0, ...lens);
  const blCount = new Array(max + 1).fill(0);
  for (const l of lens) if (l > 0) blCount[l]++;
  const nextCode = new Array(max + 1).fill(0);
  let code = 0;
  for (let bits = 1; bits <= max; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  return lens.map((l) => (l === 0 ? null : { code: nextCode[l]++, len: l }));
}

// Build a complete canonical Huffman code-length array (length <= maxBits) for a given list of active symbols
function buildCompleteLengths(tableSize, activeSymbols, maxBits = 15) {
  const syms = [...new Set(activeSymbols)].sort((a, b) => a - b);
  assert(syms.length >= 2, "Need >=2 active symbols for a complete tree");
  // Kraft-complete binary tree via depth splitting (leaves sum 2^-len = 1)
  const depths = [1, 1];
  while (depths.length < syms.length) {
    const d = depths.shift();
    assert(d + 1 <= maxBits, `Exceeded maxBits=${maxBits}`);
    depths.push(d + 1, d + 1);
  }
  const lens = new Array(tableSize).fill(0);
  for (let i = 0; i < syms.length; i++) lens[syms[i]] = depths[i];
  return lens;
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];

function encodeLengthSym(len) {
  if (len === 258) return { sym: 285, extraBits: 0, extraVal: 0 };
  for (let i = 0; i < 28; i++) {
    const extraBits = i >= 4 ? (i - 4) >> 2 : 0;
    const maxLen = LEN_BASE[i] + ((1 << extraBits) - 1);
    if (len >= LEN_BASE[i] && len <= maxLen) {
      return { sym: 257 + i, extraBits, extraVal: len - LEN_BASE[i] };
    }
  }
  throw new Error("Invalid match len: " + len);
}

function encodeDistSym(dist) {
  for (let i = 0; i < 30; i++) {
    const extraBits = i >= 4 ? (i - 2) >> 1 : 0;
    const maxDist = DIST_BASE[i] + ((1 << extraBits) - 1);
    if (dist >= DIST_BASE[i] && dist <= maxDist) {
      return { sym: i, extraBits, extraVal: dist - DIST_BASE[i] };
    }
  }
  throw new Error("Invalid match dist: " + dist);
}

// Tokenize plaintext with optional LZ77 back-references so dynamic blocks exercise real distance decoding
function tokenizePayload(buf, { useMatches = false, forceDistSym = null, maxDist = 32768 } = {}) {
  const tokens = [];
  if (!useMatches) {
    for (const b of buf) tokens.push({ type: "lit", sym: b });
    return tokens;
  }
  // Simple deterministic greedy matcher finding matches of length 3..64
  let i = 0;
  let usedAnyMatch = false;
  while (i < buf.length) {
    let bestLen = 0;
    let bestDist = 0;
    const start = Math.max(0, i - maxDist);
    if (forceDistSym !== null) {
      const targetDist = DIST_BASE[forceDistSym];
      if (i >= targetDist) {
        let l = 0;
        while (l < 32 && i + l < buf.length && buf[i + l] === buf[i - targetDist + l]) l++;
        if (l >= 3) {
          bestLen = l;
          bestDist = targetDist;
        }
      }
    } else {
      for (let j = i - 1; j >= start && i - j <= 1024; j--) {
        if (buf[j] !== buf[i]) continue;
        let l = 1;
        while (l < 64 && i + l < buf.length && buf[j + l] === buf[i + l]) l++;
        if (l >= 3 && l > bestLen) {
          bestLen = l;
          bestDist = i - j;
          if (bestLen >= 32) break;
        }
      }
    }
    if (bestLen >= 3) {
      tokens.push({ type: "match", len: bestLen, dist: bestDist });
      i += bestLen;
      usedAnyMatch = true;
    } else {
      tokens.push({ type: "lit", sym: buf[i++] });
    }
  }
  assert(usedAnyMatch, "Expected at least one LZ77 match in payload");
  return tokens;
}

// Build a custom Dynamic Huffman raw DEFLATE block with exact control over HLIT, HDIST, distLens, clLens, and emitted tokens
function encodeDynamicBlock(tokens, {
  hlit = null,
  distLens,
  bfinal = true,
  bw = new BitWriter(),
  overrideLitLens = null,
  overrideClLens = null,
  rawClOps = null,
  injectInvalidDistCode = null, // { sym, rawBits, rawLen }
  omitEob = false
}) {
  const usedLit = new Set([256]);
  for (const t of tokens) {
    if (t.type === "lit") usedLit.add(t.sym);
    else if (t.type === "match") usedLit.add(encodeLengthSym(t.len).sym);
    else if (t.type === "rawSym") usedLit.add(t.sym);
  }
  const minHlit = Math.max(257, Math.max(...usedLit) + 1);
  const actualHlit = hlit !== null ? hlit : Math.min(286, minHlit);
  const hdist = distLens.length;

  const litLens = overrideLitLens || buildCompleteLengths(actualHlit, [...usedLit], 15);
  const allLens = [...litLens, ...distLens];

  let clOps;
  if (rawClOps) {
    clOps = rawClOps;
  } else {
    clOps = allLens.map((l) => ({ sym: l }));
  }
  const usedClSyms = [...new Set(clOps.map((op) => op.sym))];
  const clLens = overrideClLens || buildCompleteLengths(19, usedClSyms.length >= 2 ? usedClSyms : [usedClSyms[0], usedClSyms[0] === 0 ? 1 : 0], 7);
  let hclen = 4;
  for (let i = 18; i >= 4; i--) {
    if (clLens[CL_ORDER[i]] > 0) {
      hclen = i + 1;
      break;
    }
  }

  const clCodes = canonicalCodes(clLens);
  const litCodes = canonicalCodes(litLens);
  const distCodes = canonicalCodes(distLens);

  bw.writeBits(bfinal ? 1 : 0, 1);
  bw.writeBits(2, 2); // BTYPE=10
  bw.writeBits(actualHlit - 257, 5);
  bw.writeBits(hdist - 1, 5);
  bw.writeBits(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) bw.writeBits(clLens[CL_ORDER[i]], 3);

  for (const op of clOps) {
    const c = clCodes[op.sym];
    if (c) bw.writeRevBits(c.code, c.len);
    else bw.writeBits(0, 1); // fallback for intentionally malformed trees
    if (op.extraBits) bw.writeBits(op.extraVal, op.extraBits);
  }

  for (const t of tokens) {
    if (t.type === "lit") {
      const c = litCodes[t.sym];
      bw.writeRevBits(c.code, c.len);
    } else if (t.type === "match") {
      const le = encodeLengthSym(t.len);
      const lc = litCodes[le.sym];
      bw.writeRevBits(lc.code, lc.len);
      if (le.extraBits) bw.writeBits(le.extraVal, le.extraBits);
      if (t.forceRawDistBits) {
        bw.writeRevBits(t.forceRawDistBits.code, t.forceRawDistBits.len);
      } else if (t.forceDistSym !== undefined) {
        const dc = distCodes[t.forceDistSym];
        bw.writeRevBits(dc.code, dc.len);
      } else {
        const de = encodeDistSym(t.dist);
        const dc = distCodes[de.sym];
        assert(dc, `Distance symbol ${de.sym} missing in distLens`);
        bw.writeRevBits(dc.code, dc.len);
        if (de.extraBits) bw.writeBits(de.extraVal, de.extraBits);
      }
    } else if (t.type === "rawSym") {
      const lc = litCodes[t.sym];
      if (lc) bw.writeRevBits(lc.code, lc.len);
    }
  }

  if (injectInvalidDistCode) {
    const lc = litCodes[257];
    bw.writeRevBits(lc.code, lc.len);
    if (injectInvalidDistCode.rawLen) {
      bw.writeRevBits(injectInvalidDistCode.rawBits, injectInvalidDistCode.rawLen);
    } else {
      const dc = distCodes[injectInvalidDistCode.sym];
      assert(dc, `Missing code for injected distance symbol ${injectInvalidDistCode.sym}`);
      bw.writeRevBits(dc.code, dc.len);
    }
  }

  if (!omitEob && litCodes[256]) {
    bw.writeRevBits(litCodes[256].code, litCodes[256].len);
  }
  return bw;
}

// Fixed Huffman encoder allowing intentional emission of reserved symbols 286/287 or distance 30/31
function encodeFixedWithReserved({ emitLitSym = null, emitDistSym = null }) {
  const bw = new BitWriter();
  bw.writeBits(1, 1); // BFINAL=1
  bw.writeBits(1, 2); // BTYPE=01 (Fixed)
  const writeFixedLit = (sym) => {
    if (sym <= 143) bw.writeRevBits(0x30 + sym, 8);
    else if (sym <= 255) bw.writeRevBits(0x190 + (sym - 144), 9);
    else if (sym <= 279) bw.writeRevBits(sym - 256, 7);
    else bw.writeRevBits(0xc0 + (sym - 280), 8);
  };
  // Emit a few valid literals first ("<w")
  writeFixedLit(60);
  writeFixedLit(119);
  if (emitLitSym !== null) {
    writeFixedLit(emitLitSym); // 286 or 287
  }
  if (emitDistSym !== null) {
    writeFixedLit(257); // valid length=3
    bw.writeRevBits(emitDistSym, 5); // 5-bit fixed distance code: 30 or 31
  }
  writeFixedLit(256); // EOB
  return bw.finish();
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const flags = 0x0800;
    const method = e.method ?? 8;
    const crc = (e.crc ?? crc32(e.raw)) >>> 0;
    const cs = e.comp.length;
    const us = e.us ?? e.raw.length;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(cs, 18);
    lfh.writeUInt32LE(us, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(cs, 20);
    cdh.writeUInt32LE(us, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    locals.push(lfh, e.comp);
    centrals.push(cdh);
    offset += lfh.length + e.comp.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

const WB_XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="AUD29" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "utf8"
);
const RELS_XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "utf8"
);

// Synthetic worksheet with repeating substrings (natural LZ77 matches) & synthetic scores 8.555 and 0
const SHEET_XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>KT1</t></is></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>29S001</t></is></c><c r="B2"><v>8.555</v></c></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>29S002</t></is></c><c r="B3"><v>0</v></c></row>' +
    "</sheetData></worksheet>",
  "utf8"
);

function makeXlsxForSheet(sheetComp, { raw = SHEET_XML, crc = null, us = null } = {}) {
  const buf = buildZip([
    { name: "xl/workbook.xml", raw: WB_XML, comp: zlib.deflateRawSync(WB_XML), method: 8 },
    { name: "xl/_rels/workbook.xml.rels", raw: RELS_XML, comp: zlib.deflateRawSync(RELS_XML), method: 8 },
    { name: "xl/worksheets/sheet1.xml", raw, comp: sheetComp, method: 8, crc: crc ?? crc32(raw), us: us ?? raw.length }
  ]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function assertNoDataLeak(msg) {
  assert(!/29S001|29S002|8\.555|<worksheet|<sheetData|inlineStr/i.test(msg), `Sensitive XML/student data leaked in error: ${msg}`);
}

function tryZlibInflate(comp) {
  try {
    return { ok: true, out: zlib.inflateRawSync(comp) };
  } catch (e) {
    return { ok: false, err: e.message };
  }
}

// ============================================================================
// TEST 1 — Section 3.1: Valid RFC 1951 Dynamic Huffman cases (HDIST 1..32)
// ============================================================================
test("AUD-29 [3.1 Valid HDIST 1-32]: accepts HDIST 30/31/32 (reserved len=0 or len>0 unused), single-code dist tree, empty dist tree, and cross-boundary repeat 16", async () => {
  const matchTokens = tokenizePayload(SHEET_XML, { useMatches: true });
  const usedDists = [...new Set(matchTokens.filter((t) => t.type === "match").map((t) => encodeDistSym(t.dist).sym))];
  const litOnlyTokens = tokenizePayload(SHEET_XML, { useMatches: false });

  // 1. HDIST = 30 (all used distance symbols in 0..29)
  const dLens30 = buildCompleteLengths(30, usedDists, 15);
  const comp30 = encodeDynamicBlock(matchTokens, { distLens: dLens30 }).finish();
  const z30 = tryZlibInflate(comp30);
  assert.equal(z30.ok, true, "zlib should accept valid HDIST=30");
  assert.equal(Buffer.compare(z30.out, SHEET_XML), 0, "zlib output must match SHEET_XML for HDIST=30");
  const rows30 = await parseXlsxBuffer(makeXlsxForSheet(comp30));
  assert.deepEqual(rows30, [["MSSV", "KT1"], ["29S001", "8.555"], ["29S002", "0"]]);

  // 2. HDIST = 31, reserved symbol 30 has code length 0
  const dLens31Zero = [...dLens30, 0];
  const comp31Zero = encodeDynamicBlock(matchTokens, { distLens: dLens31Zero }).finish();
  const z31Zero = tryZlibInflate(comp31Zero);
  assert.equal(z31Zero.ok, false, "node:zlib without PKZIP_BUG_WORKAROUND rejects HDIST=31");
  assert.match(z31Zero.err, /too many length or distance symbols/i);
  const rows31Zero = await parseXlsxBuffer(makeXlsxForSheet(comp31Zero));
  assert.deepEqual(rows31Zero, rows30);

  // 3. HDIST = 32, reserved symbols 30 and 31 have code length 0
  const dLens32Zero = [...dLens30, 0, 0];
  const comp32Zero = encodeDynamicBlock(matchTokens, { distLens: dLens32Zero }).finish();
  const z32Zero = tryZlibInflate(comp32Zero);
  assert.equal(z32Zero.ok, false, "node:zlib without PKZIP_BUG_WORKAROUND rejects HDIST=32");
  const rows32Zero = await parseXlsxBuffer(makeXlsxForSheet(comp32Zero));
  assert.deepEqual(rows32Zero, rows30);

  // 4a. HDIST = 31, reserved symbol 30 has NON-ZERO code length (>0) in tree, NOT used in compressed data
  const dLens31NonZero = buildCompleteLengths(31, [...usedDists, 30], 15);
  assert(dLens31NonZero[30] > 0, "Reserved symbol 30 must have non-zero code length");
  const comp31NonZero = encodeDynamicBlock(matchTokens, { distLens: dLens31NonZero }).finish();
  assert.equal(tryZlibInflate(comp31NonZero).ok, false);
  const rows31NonZero = await parseXlsxBuffer(makeXlsxForSheet(comp31NonZero));
  assert.deepEqual(rows31NonZero, rows30);

  // 4b. HDIST = 32, reserved symbols 30 AND 31 BOTH have NON-ZERO code lengths (>0), NOT used in compressed data
  const dLens32NonZero = buildCompleteLengths(32, [...usedDists, 30, 31], 15);
  assert(dLens32NonZero[30] > 0 && dLens32NonZero[31] > 0, "Reserved symbols 30 and 31 must have non-zero lengths");
  const comp32NonZero = encodeDynamicBlock(matchTokens, { distLens: dLens32NonZero }).finish();
  assert.equal(tryZlibInflate(comp32NonZero).ok, false);
  const rows32NonZero = await parseXlsxBuffer(makeXlsxForSheet(comp32NonZero));
  assert.deepEqual(rows32NonZero, rows30);

  // 5a. Distance tree with ONLY ONE symbol of length 1 (HDIST = 1, distLens = [1], actually using dist=1 RLE match!)
  const rleSheet = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>KT1</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>29S001</t></is></c><c r="B2"><v>8.555</v></c></row>' +
      "<!-- aaaaa -->" +
      "</sheetData></worksheet>",
    "utf8"
  );
  const rleTokens = tokenizePayload(rleSheet, { useMatches: true, forceDistSym: 0 });
  const compSingleDist1 = encodeDynamicBlock(rleTokens, { distLens: [1] }).finish();
  const zSingle1 = tryZlibInflate(compSingleDist1);
  assert.equal(zSingle1.ok, true, "zlib should accept single-symbol dist tree [1]");
  assert.equal(Buffer.compare(zSingle1.out, rleSheet), 0);
  const rowsSingle1 = await parseXlsxBuffer(makeXlsxForSheet(compSingleDist1, { raw: rleSheet }));
  assert.deepEqual(rowsSingle1, [["MSSV", "KT1"], ["29S001", "8.555"]]);

  // 5b. Distance tree with ONLY ONE symbol of length 1 AND HDIST = 31 (sym 0 len=1, syms 1..30 len=0)
  const dLens31Single = [1, ...new Array(30).fill(0)];
  const compSingleDist31 = encodeDynamicBlock(rleTokens, { distLens: dLens31Single }).finish();
  assert.equal(tryZlibInflate(compSingleDist31).ok, false);
  const rowsSingle31 = await parseXlsxBuffer(makeXlsxForSheet(compSingleDist31, { raw: rleSheet }));
  assert.deepEqual(rowsSingle31, rowsSingle1);

  // 6a. Empty distance tree in literal-only block (HDIST = 1, distLens = [0])
  const compEmptyDist1 = encodeDynamicBlock(litOnlyTokens, { distLens: [0] }).finish();
  const zEmpty1 = tryZlibInflate(compEmptyDist1);
  assert.equal(zEmpty1.ok, true, "zlib should accept empty distance tree [0] for literal-only block");
  assert.equal(Buffer.compare(zEmpty1.out, SHEET_XML), 0);
  const rowsEmpty1 = await parseXlsxBuffer(makeXlsxForSheet(compEmptyDist1));
  assert.deepEqual(rowsEmpty1, rows30);

  // 6b. Empty distance tree in literal-only block with HDIST = 32 (all 32 distance lengths = 0)
  const compEmptyDist32 = encodeDynamicBlock(litOnlyTokens, { distLens: new Array(32).fill(0) }).finish();
  assert.equal(tryZlibInflate(compEmptyDist32).ok, false);
  const rowsEmpty32 = await parseXlsxBuffer(makeXlsxForSheet(compEmptyDist32));
  assert.deepEqual(rowsEmpty32, rows30);

  // 7. Repeat code 16 crossing the HLIT -> HDIST boundary (explicitly allowed by RFC 1951 §3.2.7)
  // HLIT = 258 has litLens[257] = 0; repeat code 16 (rep = 3 + 1 = 4) crosses HLIT -> HDIST to fill distLens = [0, 0, 0, 0]
  const litLensCross = buildCompleteLengths(258, [...new Set(litOnlyTokens.map((t) => t.sym)), 256], 15);
  assert.equal(litLensCross[257], 0);
  const crossOps = [
    ...litLensCross.map((l) => ({ sym: l })),
    { sym: 16, extraBits: 2, extraVal: 1 } // repeat previous length (0) 3+1=4 times across HLIT->HDIST
  ];
  const compCross = encodeDynamicBlock(litOnlyTokens, {
    hlit: 258,
    distLens: [0, 0, 0, 0],
    overrideLitLens: litLensCross,
    rawClOps: crossOps
  }).finish();
  const zCross = tryZlibInflate(compCross);
  assert.equal(zCross.ok, true, "zlib should accept repeat code 16 crossing HLIT->HDIST boundary");
  assert.equal(Buffer.compare(zCross.out, SHEET_XML), 0);
  const rowsCross = await parseXlsxBuffer(makeXlsxForSheet(compCross));
  assert.deepEqual(rowsCross, rows30);
});

// ============================================================================
// TEST 2 — Streaming >32 KiB ring buffer, multi-block, & integrity on HDIST 31/32
// ============================================================================
test("AUD-29 [3.1 Streaming & Safeguards on HDIST 31/32]: handles >40KiB ring-buffer wrap & multi-block while enforcing trailing bytes, truncation, CRC32, and quota", async () => {
  // Build a >40 KiB synthetic worksheet (so the 32 KiB sliding window wraps around cleanly!)
  const bigRows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>KT1</t></is></c></row>'];
  for (let i = 0; i < 450; i++) {
    const id = "29B" + String(1000 + i);
    const val = i === 0 ? "8.555" : i === 1 ? "0" : "7.5";
    bigRows.push(`<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${id}</t></is></c><c r="B${i + 2}"><v>${val}</v></c></row>`);
  }
  const bigXml = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      bigRows.join("") +
      "</sheetData></worksheet>",
    "utf8"
  );
  assert(bigXml.length > 40000, `Expected >40 KiB XML, got ${bigXml.length}`);

  // Multi-block: Block 1 = Stored (first 10 KiB), Block 2 = Dynamic HDIST=32 (remaining >30 KiB with matches crossing 32 KiB boundary)
  const split = 10000;
  const part1 = bigXml.subarray(0, split);
  const part2 = bigXml.subarray(split);
  const p2Tokens = tokenizePayload(part2, { useMatches: true });
  const p2Dists = [...new Set(p2Tokens.filter((t) => t.type === "match").map((t) => encodeDistSym(t.dist).sym))];
  const dLens32Big = buildCompleteLengths(32, [...p2Dists, 30, 31], 15);

  const bw = new BitWriter();
  // Block 1: Stored (BFINAL=0, BTYPE=00)
  bw.writeBits(0, 1);
  bw.writeBits(0, 2);
  bw.alignByte();
  const nlen = (~part1.length) & 0xffff;
  bw.writeBytes(Buffer.from([part1.length & 0xff, part1.length >>> 8, nlen & 0xff, nlen >>> 8]));
  bw.writeBytes(part1);
  // Block 2: Dynamic HDIST=32 (BFINAL=1, BTYPE=10)
  encodeDynamicBlock(p2Tokens, { distLens: dLens32Big, bfinal: true, bw });
  const compBig = bw.finish();

  assert.equal(tryZlibInflate(compBig).ok, false, "zlib rejects Block 2 HDIST=32");
  const parsedBig = await parseXlsxBuffer(makeXlsxForSheet(compBig, { raw: bigXml }));
  assert.equal(parsedBig.length, 451);
  assert.deepEqual(parsedBig[1], ["29B1000", "8.555"]);
  assert.deepEqual(parsedBig[2], ["29B1001", "0"]);
  assert.deepEqual(parsedBig[450], ["29B1449", "7.5"]);

  // Safeguards must still hold on HDIST=32 streams:
  const matchTokens = tokenizePayload(SHEET_XML, { useMatches: true });
  const usedDists = [...new Set(matchTokens.filter((t) => t.type === "match").map((t) => encodeDistSym(t.dist).sym))];
  const dLens32 = buildCompleteLengths(32, [...usedDists, 30, 31], 15);
  const valid32 = encodeDynamicBlock(matchTokens, { distLens: dLens32 }).finish();

  // (a) HDIST=32 + trailing 0x00 -> ZIP deflate dư dữ liệu (trailing bytes)
  await assert.rejects(
    () => parseXlsxBuffer(makeXlsxForSheet(Buffer.concat([valid32, Buffer.from([0x00])]))),
    (e) => {
      assert.match(e.message, /XLSX: ZIP deflate dư dữ liệu \(trailing bytes\): xl\/worksheets\/sheet1\.xml/);
      assertNoDataLeak(e.message);
      return true;
    }
  );

  // (b) HDIST=32 truncated -1B -> ZIP deflate cắt cụt
  await assert.rejects(
    () => parseXlsxBuffer(makeXlsxForSheet(valid32.subarray(0, valid32.length - 1))),
    (e) => {
      assert.match(e.message, /XLSX: ZIP deflate cắt cụt: xl\/worksheets\/sheet1\.xml/);
      assertNoDataLeak(e.message);
      return true;
    }
  );

  // (c) HDIST=32 with bad CRC32 -> ZIP CRC32 sai
  await assert.rejects(
    () => parseXlsxBuffer(makeXlsxForSheet(valid32, { crc: (crc32(SHEET_XML) ^ 1) >>> 0 })),
    (e) => {
      assert.match(e.message, /XLSX: ZIP CRC32 sai: xl\/worksheets\/sheet1\.xml/);
      assertNoDataLeak(e.message);
      return true;
    }
  );

  // (d) HDIST=32 zip bomb (claiming small us=100 but expanding past MAX_XML_BYTES=20 MiB mid-stream!)
  const bombTokens = [{ type: "lit", sym: 65 }];
  // 81,500 * 258 = 21,027,000 bytes > 20 MiB (20,971,520 bytes)
  for (let i = 0; i < 81500; i++) bombTokens.push({ type: "match", len: 258, dist: 1 });
  const bombComp = encodeDynamicBlock(bombTokens, { distLens: buildCompleteLengths(32, [0, 30, 31], 15) }).finish();
  await assert.rejects(
    () => parseXlsxBuffer(makeXlsxForSheet(bombComp, { raw: Buffer.from("A".repeat(100)), us: 100 })),
    (e) => {
      assert.match(e.message, /XLSX: XML vượt giới hạn an toàn\./);
      assertNoDataLeak(e.message);
      return true;
    }
  );
});

// ============================================================================
// TEST 3 — Section 3.2: Invalid Reserved Distance Symbols 30 & 31 decoded in stream
// ============================================================================
test("AUD-29 [3.2 Reserved Distance Symbols 30-31]: rejects when symbol 30 or 31 is actually decoded in Dynamic or Fixed blocks with general DEFLATE error and zero leak", async () => {
  const matchTokens = tokenizePayload(SHEET_XML, { useMatches: true });
  const usedDists = [...new Set(matchTokens.filter((t) => t.type === "match").map((t) => encodeDistSym(t.dist).sym))];

  const assertGeneralDeflateReject = async (label, comp) => {
    // Reference zlib must also reject
    assert.equal(tryZlibInflate(comp).ok, false, `${label}: reference zlib should also reject`);
    await assert.rejects(
      () => parseXlsxBuffer(makeXlsxForSheet(comp)),
      (e) => {
        assert.match(e.message, /XLSX: ZIP deflate lỗi: xl\/worksheets\/sheet1\.xml/, `${label}: unexpected error: ${e.message}`);
        assert(!/CRC32|trailing bytes|cắt cụt/i.test(e.message), `${label}: must not misclassify reserved symbol as CRC32/trailing/truncation: ${e.message}`);
        assertNoDataLeak(e.message);
        return true;
      }
    );
  };

  // 1. Dynamic HDIST=31: emits reserved distance symbol 30 after valid length symbol 257
  const dLens31 = buildCompleteLengths(31, [...usedDists, 30], 15);
  const compEmit30 = encodeDynamicBlock(matchTokens, {
    distLens: dLens31,
    injectInvalidDistCode: { sym: 30 }
  }).finish();
  await assertGeneralDeflateReject("Dynamic HDIST=31 emit sym 30", compEmit30);

  // 2. Dynamic HDIST=32: emits reserved distance symbol 31 after valid length symbol 257
  const dLens32 = buildCompleteLengths(32, [...usedDists, 30, 31], 15);
  const compEmit31 = encodeDynamicBlock(matchTokens, {
    distLens: dLens32,
    injectInvalidDistCode: { sym: 31 }
  }).finish();
  await assertGeneralDeflateReject("Dynamic HDIST=32 emit sym 31", compEmit31);

  // 3. Dynamic HDIST=32: reserved distance symbol 30 emitted immediately after valid length symbol 257 on minimal prefix
  const compEmit30Mid = encodeDynamicBlock([{ type: "lit", sym: 60 }, { type: "lit", sym: 119 }], {
    hlit: 258,
    distLens: buildCompleteLengths(32, [0, 30, 31], 15),
    overrideLitLens: buildCompleteLengths(258, [60, 119, 256, 257], 15),
    injectInvalidDistCode: { sym: 30 }
  }).finish();
  await assertGeneralDeflateReject("Dynamic HDIST=32 emit sym 30 after len 257", compEmit30Mid);

  // 4. Fixed Huffman (BTYPE=01): emits reserved distance symbol 30 and 31 after valid length symbol 257
  await assertGeneralDeflateReject("Fixed BTYPE=01 emit dist sym 30", encodeFixedWithReserved({ emitDistSym: 30 }));
  await assertGeneralDeflateReject("Fixed BTYPE=01 emit dist sym 31", encodeFixedWithReserved({ emitDistSym: 31 }));
});

// ============================================================================
// TEST 4 — Section 3.3: Malformed Huffman trees, repeat codes, EOB, 286/287
// ============================================================================
test("AUD-29 [3.3 Huffman Malformed Cases]: rejects oversubscribed/incomplete trees, bad repeat 16/17/18, missing EOB 256, and literal symbols 286-287 with zero leak", async () => {
  const litOnlyTokens = tokenizePayload(SHEET_XML, { useMatches: false });

  const assertDeflateRejected = async (label, comp) => {
    const z = tryZlibInflate(comp);
    assert.equal(z.ok, false, `${label}: reference zlib expected to reject`);
    await assert.rejects(
      () => parseXlsxBuffer(makeXlsxForSheet(comp)),
      (e) => {
        assert.match(e.message, /XLSX: ZIP deflate lỗi: xl\/worksheets\/sheet1\.xml/, `${label}: unexpected error: ${e.message}`);
        assert(!/CRC32|trailing bytes|cắt cụt/i.test(e.message), `${label}: misclassified error: ${e.message}`);
        assertNoDataLeak(e.message);
        return true;
      }
    );
  };

  // Helper to build raw dynamic header with arbitrary clLens & body bits
  function rawDynHeader({ hlit = 257, hdist = 1, clLens, clBitsFn }) {
    let hclen = 4;
    for (let i = 18; i >= 4; i--) if (clLens[CL_ORDER[i]] > 0) { hclen = i + 1; break; }
    const bw = new BitWriter();
    bw.writeBits(1, 1); // BFINAL=1
    bw.writeBits(2, 2); // BTYPE=10
    bw.writeBits(hlit - 257, 5);
    bw.writeBits(hdist - 1, 5);
    bw.writeBits(hclen - 4, 4);
    for (let i = 0; i < hclen; i++) bw.writeBits(clLens[CL_ORDER[i]], 3);
    if (clBitsFn) clBitsFn(bw);
    // Append a few zero bytes so parser fails on Huffman structure, never on premature EOF truncation
    bw.writeBytes(Buffer.alloc(16, 0));
    return bw.finish();
  }

  // 1. Oversubscribed code-length tree (3 symbols of length 1 -> 3 * 2^-1 > 1)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[1] = 1; cl[2] = 1;
    await assertDeflateRejected("Oversubscribed code-length tree", rawDynHeader({ clLens: cl }));
  }

  // 2a. Incomplete code-length tree (single symbol of length 1 -> left = 1 > 0, forbidden for CODES!)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1;
    await assertDeflateRejected("Incomplete code-length tree (max=1)", rawDynHeader({ clLens: cl }));
  }

  // 2b. Incomplete code-length tree (2 symbols of length 2 -> left = 2 > 0)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 2; cl[1] = 2;
    await assertDeflateRejected("Incomplete code-length tree (max=2)", rawDynHeader({ clLens: cl }));
  }

  // 3. Oversubscribed literal/length tree (3 symbols of length 1)
  {
    const badLit = new Array(257).fill(0);
    badLit[65] = 1; badLit[66] = 1; badLit[256] = 1;
    const comp = encodeDynamicBlock([], { hlit: 257, distLens: [0], overrideLitLens: badLit, omitEob: true }).finish();
    await assertDeflateRejected("Oversubscribed literal/length tree", Buffer.concat([comp, Buffer.alloc(4)]));
  }

  // 4a. Invalid incomplete literal/length tree (2 symbols of length 2 -> left = 2 > 0)
  {
    const badLit = new Array(257).fill(0);
    badLit[65] = 2; badLit[256] = 2;
    const comp = encodeDynamicBlock([], { hlit: 257, distLens: [0], overrideLitLens: badLit }).finish();
    await assertDeflateRejected("Invalid incomplete literal/length tree (2x len=2)", comp);
  }

  // 4b. Invalid incomplete literal/length tree (1 symbol EOB=256 of length 2 -> max=2 != 1)
  {
    const badLit = new Array(257).fill(0);
    badLit[256] = 2;
    const comp = encodeDynamicBlock([], { hlit: 257, distLens: [0], overrideLitLens: badLit }).finish();
    await assertDeflateRejected("Invalid incomplete literal/length tree (1x len=2)", comp);
  }

  // 5a. Oversubscribed distance tree ([1, 1, 1])
  {
    const comp = encodeDynamicBlock(litOnlyTokens, { distLens: [1, 1, 1] }).finish();
    await assertDeflateRejected("Oversubscribed distance tree [1,1,1]", comp);
  }

  // 5b. Invalid incomplete distance tree ([2, 2], max=2, left=2)
  {
    const comp = encodeDynamicBlock(litOnlyTokens, { distLens: [2, 2] }).finish();
    await assertDeflateRejected("Invalid incomplete distance tree [2,2]", comp);
  }

  // 5c. Single-symbol distance tree [1] receiving unused code bit 1 in compressed data
  {
    const comp = encodeDynamicBlock([{ type: "lit", sym: 60 }, { type: "lit", sym: 119 }], {
      hlit: 258,
      distLens: [1],
      overrideLitLens: buildCompleteLengths(258, [60, 119, 256, 257], 15),
      injectInvalidDistCode: { rawBits: 1, rawLen: 1 } // unused bit '1' in 1-code distance tree!
    }).finish();
    await assertDeflateRejected("Single-symbol distance tree unused code bit 1", comp);
  }

  // 5d. Empty distance tree [0] receiving a length/distance match in compressed data
  {
    const comp = encodeDynamicBlock([{ type: "lit", sym: 60 }, { type: "lit", sym: 119 }, { type: "rawSym", sym: 257 }], {
      hlit: 258,
      distLens: [0],
      overrideLitLens: buildCompleteLengths(258, [60, 119, 256, 257], 15)
    }).finish();
    await assertDeflateRejected("Empty distance tree with length match", comp);
  }

  // 6. Repeat code 16 when no previous code length exists (idx === 0)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[16] = 1; // complete CL tree: 0 -> bit 0, 16 -> bit 1
    const comp = rawDynHeader({
      hlit: 257,
      hdist: 1,
      clLens: cl,
      clBitsFn: (bw) => {
        bw.writeRevBits(1, 1); // sym 16 at idx=0!
        bw.writeBits(0, 2);    // repeat count 3
      }
    });
    await assertDeflateRejected("Repeat code 16 at idx=0", comp);
  }

  // 7a. Repeat code 16 overflowing HLIT + HDIST (257 + 1 = 258)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[16] = 1; // 0 -> bit 0, 16 -> bit 1
    const comp = rawDynHeader({
      hlit: 257,
      hdist: 1,
      clLens: cl,
      clBitsFn: (bw) => {
        for (let i = 0; i < 257; i++) bw.writeRevBits(0, 1); // fill 257 zeros
        bw.writeRevBits(1, 1); // sym 16 (min repeat = 3) -> 257 + 3 = 260 > 258!
        bw.writeBits(0, 2);
      }
    });
    await assertDeflateRejected("Repeat code 16 overflowing HLIT+HDIST", comp);
  }

  // 7b. Repeat code 17 overflowing HLIT + HDIST
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[17] = 1;
    const comp = rawDynHeader({
      hlit: 257,
      hdist: 1,
      clLens: cl,
      clBitsFn: (bw) => {
        for (let i = 0; i < 256; i++) bw.writeRevBits(0, 1); // fill 256 zeros
        bw.writeRevBits(1, 1); // sym 17 (min repeat = 3) -> 256 + 3 = 259 > 258!
        bw.writeBits(0, 3);
      }
    });
    await assertDeflateRejected("Repeat code 17 overflowing HLIT+HDIST", comp);
  }

  // 7c. Repeat code 18 overflowing HLIT + HDIST
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[18] = 1;
    const comp = rawDynHeader({
      hlit: 257,
      hdist: 1,
      clLens: cl,
      clBitsFn: (bw) => {
        for (let i = 0; i < 250; i++) bw.writeRevBits(0, 1); // fill 250 zeros
        bw.writeRevBits(1, 1); // sym 18 (min repeat = 11) -> 250 + 11 = 261 > 258!
        bw.writeBits(0, 7);
      }
    });
    await assertDeflateRejected("Repeat code 18 overflowing HLIT+HDIST", comp);
  }

  // 8. Dynamic literal/length tree missing EOB symbol 256 (complete tree of 65 & 66 only)
  {
    const noEobLit = new Array(257).fill(0);
    noEobLit[65] = 1; noEobLit[66] = 1;
    const comp = encodeDynamicBlock([], { hlit: 257, distLens: [0], overrideLitLens: noEobLit, omitEob: true }).finish();
    await assertDeflateRejected("Dynamic tree missing EOB 256", Buffer.concat([comp, Buffer.alloc(4)]));
  }

  // 9a. Dynamic header declaring HLIT = 287 or HLIT = 288 (invalid per RFC 1951 §3.2.7: HLIT max 286)
  {
    const cl = new Array(19).fill(0);
    cl[0] = 1; cl[1] = 1;
    await assertDeflateRejected("Dynamic HLIT=287", rawDynHeader({ hlit: 287, hdist: 1, clLens: cl }));
    await assertDeflateRejected("Dynamic HLIT=288", rawDynHeader({ hlit: 288, hdist: 1, clLens: cl }));
  }

  // 9b. Fixed Huffman (BTYPE=01) actually emitting reserved literal/length symbols 286 or 287
  await assertDeflateRejected("Fixed BTYPE=01 emit literal/length sym 286", encodeFixedWithReserved({ emitLitSym: 286 }));
  await assertDeflateRejected("Fixed BTYPE=01 emit literal/length sym 287", encodeFixedWithReserved({ emitLitSym: 287 }));
});

// ============================================================================
// TEST 5 — Section 4: Structured node:zlib cross-check matrix
// ============================================================================
test("AUD-29 [4. Zlib Cross-Check]: matches node:zlib on all HDIST<=30 cases and documents RFC 1951 §3.2.7 divergence on HDIST 31-32", async () => {
  const matchTokens = tokenizePayload(SHEET_XML, { useMatches: true });
  const usedDists = [...new Set(matchTokens.filter((t) => t.type === "match").map((t) => encodeDistSym(t.dist).sym))];
  const litOnlyTokens = tokenizePayload(SHEET_XML, { useMatches: false });

  const matrix = [
    { name: "HDIST=1 empty dist (literal-only)", comp: encodeDynamicBlock(litOnlyTokens, { distLens: [0] }).finish(), expectZlib: true, expectParser: true },
    { name: "HDIST=30 complete dist", comp: encodeDynamicBlock(matchTokens, { distLens: buildCompleteLengths(30, usedDists, 15) }).finish(), expectZlib: true, expectParser: true },
    { name: "HDIST=31 res30=0 (RFC valid, zlib ndist>30 rejects)", comp: encodeDynamicBlock(matchTokens, { distLens: [...buildCompleteLengths(30, usedDists, 15), 0] }).finish(), expectZlib: false, expectParser: true },
    { name: "HDIST=32 res30,31=0 (RFC valid, zlib ndist>30 rejects)", comp: encodeDynamicBlock(matchTokens, { distLens: [...buildCompleteLengths(30, usedDists, 15), 0, 0] }).finish(), expectZlib: false, expectParser: true },
    { name: "HDIST=32 res30,31>0 unused (RFC valid, zlib ndist>30 rejects)", comp: encodeDynamicBlock(matchTokens, { distLens: buildCompleteLengths(32, [...usedDists, 30, 31], 15) }).finish(), expectZlib: false, expectParser: true },
    { name: "HDIST=32 res31 emitted (RFC invalid, both reject)", comp: encodeDynamicBlock(matchTokens, { distLens: buildCompleteLengths(32, [...usedDists, 30, 31], 15), injectInvalidDistCode: { sym: 31 } }).finish(), expectZlib: false, expectParser: false },
    { name: "Fixed dist sym 30 emitted (RFC invalid, both reject)", comp: encodeFixedWithReserved({ emitDistSym: 30 }), expectZlib: false, expectParser: false }
  ];

  for (const row of matrix) {
    const z = tryZlibInflate(row.comp);
    assert.equal(z.ok, row.expectZlib, `${row.name}: unexpected zlib result (${z.err || "OK"})`);
    if (z.ok) {
      assert.equal(Buffer.compare(z.out, SHEET_XML), 0, `${row.name}: zlib inflated output mismatch`);
    }
    if (row.expectParser) {
      const parsed = await parseXlsxBuffer(makeXlsxForSheet(row.comp));
      assert.deepEqual(parsed, [["MSSV", "KT1"], ["29S001", "8.555"], ["29S002", "0"]], `${row.name}: parser rows mismatch`);
    } else {
      await assert.rejects(() => parseXlsxBuffer(makeXlsxForSheet(row.comp)), /XLSX: ZIP deflate lỗi:/);
    }
  }
});
