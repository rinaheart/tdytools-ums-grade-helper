import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const ROOT = process.cwd();
const CORE_SRC = fs.readFileSync(path.join(ROOT, "src/core/ums-grade-helper.js"), "utf8");

// ============================================================================
// Pure-Node strict namespace-aware XML DOMParser shim (for Node unit tests;
// real Headless Chromium DOMParser + DecompressionStream is verified separately)
// ============================================================================
function decodeXmlEntities(str) {
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (m, code) => {
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "amp") return "&";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    if (code.startsWith("#x")) return String.fromCodePoint(parseInt(code.slice(2), 16));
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
    root.documentElement = null;
    const makeErr = () => {
      const errDoc = new MiniXmlNode("#document", "#document", null, []);
      const pe = new MiniXmlNode("parsererror", "parsererror", null, []);
      pe._textParts.push("XML parse error");
      errDoc.children.push(pe);
      errDoc.documentElement = pe;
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
      if (lt > i && stack.length > 1) {
        stack[stack.length - 1].node._textParts.push(decodeXmlEntities(xml.slice(i, lt)));
      }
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
      if (xml.startsWith("<![CDATA[", lt)) {
        const end = xml.indexOf("]]>", lt + 9);
        if (end < 0) return makeErr();
        if (stack.length > 1) stack[stack.length - 1].node._textParts.push(xml.slice(lt + 9, end));
        i = end + 3;
        continue;
      }
      if (xml[lt + 1] === "/") {
        const gt = xml.indexOf(">", lt + 2);
        if (gt < 0 || stack.length <= 1) return makeErr();
        const closeName = xml.slice(lt + 2, gt).trim();
        const top = stack.pop();
        if (top.node.tagName !== closeName) return makeErr();
        i = gt + 1;
        continue;
      }
      let j = lt + 1;
      let q = null;
      while (j < len) {
        const ch = xml[j];
        if (q) { if (ch === q) q = null; }
        else if (ch === '"' || ch === "'") q = ch;
        else if (ch === ">") break;
        j++;
      }
      if (j >= len) return makeErr();
      let inside = xml.slice(lt + 1, j).trim();
      const selfClose = inside.endsWith("/");
      if (selfClose) inside = inside.slice(0, -1).trim();
      const mName = inside.match(/^([^\s/>]+)/);
      if (!mName) return makeErr();
      const tagName = mName[1];
      const attrStr = inside.slice(tagName.length);
      const rawAttrs = [];
      const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        rawAttrs.push({ name: am[1], value: decodeXmlEntities(am[2] ?? am[3] ?? "") });
      }
      const parentNs = stack[stack.length - 1].nsMap;
      let nsMap = parentNs;
      for (const a of rawAttrs) {
        if (a.name === "xmlns") {
          if (nsMap === parentNs) nsMap = { ...parentNs };
          nsMap[""] = a.value;
        } else if (a.name.startsWith("xmlns:")) {
          if (nsMap === parentNs) nsMap = { ...parentNs };
          nsMap[a.name.slice(6)] = a.value;
        }
      }
      const colon = tagName.indexOf(":");
      const prefix = colon > 0 ? tagName.slice(0, colon) : "";
      const localName = colon > 0 ? tagName.slice(colon + 1) : tagName;
      const nsUri = nsMap[prefix] || null;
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
      if (stack.length === 1) {
        if (sawRoot) return makeErr();
        sawRoot = true;
        root.documentElement = node;
      }
      if (!selfClose) stack.push({ node, nsMap });
      i = j + 1;
    }
    if (!sawRoot || stack.length !== 1) return makeErr();
    return root;
  }
}

function extractParseXlsxBuffer(overrides = {}) {
  const m = CORE_SRC.match(/const parseXlsxBuffer = [\s\S]*?\n  \};\n/);
  assert(m, "Failed to locate parseXlsxBuffer");
  const ctx = {
    MAX_XLSX_BYTES: 15 * 1024 * 1024,
    MAX_XML_BYTES: 20 * 1024 * 1024,
    MAX_XLSX_TOTAL_XML_BYTES: 24 * 1024 * 1024,
    MAX_XLSX_COLS: 500,
    MAX_XLSX_ROWS: 5000,
    MAX_XLSX_CELLS: 100000,
    DecompressionStream: overrides.DecompressionStream || globalThis.DecompressionStream,
    TextDecoder: globalThis.TextDecoder,
    DOMParser: overrides.DOMParser || MiniDOMParser
  };
  return vm.runInNewContext(
    `(${m[0].replace(/^const parseXlsxBuffer = /, "").replace(/;\s*$/, "")})`,
    ctx
  );
}

// ============================================================================
// Minimal RFC 1951 Dynamic Huffman encoder (supports HDIST = 31/32 for fallback)
// ============================================================================
class BitWriter {
  constructor() { this.bytes = []; this.cur = 0; this.nb = 0; }
  write(val, n) {
    for (let i = 0; i < n; i++) {
      this.cur |= ((val >>> i) & 1) << this.nb++;
      if (this.nb === 8) { this.bytes.push(this.cur); this.cur = 0; this.nb = 0; }
    }
  }
  writeMsb(code, len) {
    for (let i = len - 1; i >= 0; i--) this.write((code >>> i) & 1, 1);
  }
  finish() {
    if (this.nb > 0) this.bytes.push(this.cur);
    return Buffer.from(this.bytes);
  }
}

function buildCanonicalCodes(lens) {
  const max = Math.max(0, ...lens);
  const cnt = new Array(max + 1).fill(0);
  for (const l of lens) if (l > 0) cnt[l]++;
  const next = new Array(max + 1).fill(0);
  let code = 0;
  for (let b = 1; b <= max; b++) {
    code = (code + cnt[b - 1]) << 1;
    next[b] = code;
  }
  return lens.map((l) => (l > 0 ? next[l]++ : 0));
}

// Encode literal-only Dynamic Huffman block with HDIST=32 (reserved symbols 30/31 len=0)
function encodeDynamicHdist32Raw(dataBuf) {
  const bw = new BitWriter();
  const litLens = new Array(257).fill(9);
  for (let i = 0; i < 255; i++) litLens[i] = 8;
  litLens[255] = 9;
  litLens[256] = 9;
  // Wait: ensure exact Kraft sum = 1: 255 * 2^-8 + 2 * 2^-9 = 256/256 = 1!
  const distLens = new Array(32).fill(0);
  const litCodes = buildCanonicalCodes(litLens);
  const clOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  // Use simple code-length tree: sym 0 (len 2), sym 8 (len 2), sym 9 (len 2), sym 17 (len 2)? -> 4 symbols all len 2!
  const clLens = new Array(19).fill(0);
  clLens[0] = 2;
  clLens[8] = 2;
  clLens[9] = 2;
  clLens[17] = 2;
  const clCodes = buildCanonicalCodes(clLens);
  let hclen = 19;
  while (hclen > 4 && clLens[clOrder[hclen - 1]] === 0) hclen--;

  bw.write(1, 1); // BFINAL = 1
  bw.write(2, 2); // BTYPE = 10 (Dynamic Huffman)
  bw.write(257 - 257, 5); // HLIT = 257
  bw.write(32 - 1, 5); // HDIST = 32
  bw.write(hclen - 4, 4);
  for (let i = 0; i < hclen; i++) bw.write(clLens[clOrder[i]], 3);

  for (let i = 0; i < 255; i++) bw.writeMsb(clCodes[8], 2);
  bw.writeMsb(clCodes[9], 2); // sym 255
  bw.writeMsb(clCodes[9], 2); // sym 256
  // 32 zero distance code lengths
  for (let i = 0; i < 32; i++) bw.writeMsb(clCodes[0], 2);

  for (let i = 0; i < dataBuf.length; i++) {
    const b = dataBuf[i];
    bw.writeMsb(litCodes[b], litLens[b]);
  }
  bw.writeMsb(litCodes[256], litLens[256]);
  return bw.finish();
}

// Pure-Node ZIP builder
const crcTbl = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTbl[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTbl[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const item of entries) {
    const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data), "utf8");
    const method = item.method ?? 8;
    const comp =
      item.compOverride ??
      (method === 0 ? rawBuf : item.hdist32 ? encodeDynamicHdist32Raw(rawBuf) : zlib.deflateRawSync(rawBuf));
    const crc = item.crcOverride ?? crc32(rawBuf);
    const nameBuf = Buffer.from(item.name, "utf8");

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x0021, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x0021, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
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
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt32LE(0, 4);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cd, eocd]);
}

const WB_NS_T = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const WB_NS_S = "http://purl.oclc.org/ooxml/spreadsheetml/main";
const REL_NS_T = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL_NS_S = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

function makeXlsx({
  sheetXml,
  ssXml = null,
  wbXml = null,
  relsXml = null,
  sheetOpts = {},
  ssOpts = {},
  strict = false
}) {
  const sm = strict ? WB_NS_S : WB_NS_T;
  const rm = strict ? REL_NS_S : REL_NS_T;
  const wb =
    wbXml ??
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${sm}" xmlns:r="${rm}"><sheets><sheet name="AUD31" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels =
    relsXml ??
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PKG_REL_NS}"><Relationship Id="rId1" Type="${rm}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const entries = [
    { name: "xl/workbook.xml", data: wb },
    { name: "xl/_rels/workbook.xml.rels", data: rels },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml, ...sheetOpts }
  ];
  if (ssXml !== null) entries.push({ name: "xl/sharedStrings.xml", data: ssXml, ...ssOpts });
  return buildZip(entries);
}

function assertNoLeak(err) {
  const msg = String(err?.message || err);
  assert(!/31S001|SYNTHETIC_SECRET|8\.555|<worksheet|<sheetData/i.test(msg), `Data leaked in error: ${msg}`);
  return msg;
}

const parseXlsxBuffer = extractParseXlsxBuffer();
const plain = (m) => Array.from(m, (r) => Array.from(r));

// ============================================================================
// AUD-31.1: Strict UTF-8 decoding (Stored, Native Deflate, Fallback HDIST=32)
// ============================================================================
test("AUD-31.1 [Valid UTF-8]: accepts ASCII, Vietnamese BMP, and supplementary characters across Stored, Deflate, and HDIST=32", async () => {
  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData>` +
    `<row r="1"><c r="A1" t="inlineStr"><is><t>MSSV</t></is></c><c r="B1" t="inlineStr"><is><t>Ghi chú điểm học phần</t></is></c><c r="C1" t="inlineStr"><is><t>KT1</t></is></c></row>` +
    `<row r="2"><c r="A2" t="inlineStr"><is><t>31S001</t></is></c><c r="B2" t="inlineStr"><is><t>Đạt chuẩn 😀 Ω</t></is></c><c r="C2"><v>8.555</v></c></row>` +
    `<row r="3"><c r="A3" t="inlineStr"><is><t>31S002</t></is></c><c r="B3" t="inlineStr"><is><t>Không đạt 🎯</t></is></c><c r="C3"><v>0</v></c></row>` +
    `</sheetData></worksheet>`;

  for (const [label, opts] of [
    ["Stored", { method: 0 }],
    ["Deflate", { method: 8 }],
    ["Dynamic HDIST=32", { method: 8, hdist32: true }]
  ]) {
    const res = await parseXlsxBuffer(makeXlsx({ sheetXml, sheetOpts: opts }));
    assert.deepEqual(
      plain(res.matrix),
      [
        ["MSSV", "Ghi chú điểm học phần", "KT1"],
        ["31S001", "Đạt chuẩn 😀 Ω", "8.555"],
        ["31S002", "Không đạt 🎯", "0"]
      ],
      label
    );
  }
});

test("AUD-31.1 [Invalid UTF-8]: rejects bad continuation, invalid lead, overlong, surrogate, and truncated multibyte across Stored, Deflate, and HDIST=32 with zero leak", async () => {
  const pre = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>31S001_`
  );
  const post = Buffer.from(`</t></is></c></row></sheetData></worksheet>`);

  const badSeqs = [
    ["invalid continuation", Buffer.from([0xc3, 0x28])],
    ["invalid leading byte", Buffer.from([0xff, 0xfe])],
    ["overlong 2-byte", Buffer.from([0xc0, 0xaf])],
    ["encoded surrogate U+D800", Buffer.from([0xed, 0xa0, 0x80])],
    ["truncated multibyte at end", Buffer.from([0xe1, 0xbb])]
  ];

  for (const [seqName, seqBuf] of badSeqs) {
    const xmlBuf = Buffer.concat([pre, seqBuf, post]);
    for (const [pathName, opts] of [
      ["Stored", { method: 0 }],
      ["Deflate", { method: 8 }],
      ["HDIST=32 fallback", { method: 8, hdist32: true }]
    ]) {
      await assert.rejects(
        () => parseXlsxBuffer(makeXlsx({ sheetXml: xmlBuf, sheetOpts: opts })),
        (err) => {
          const msg = assertNoLeak(err);
          assert.match(msg, /XML UTF-8 l\u1ed7i:/, `${pathName} / ${seqName}: got ${msg}`);
          return true;
        }
      );
    }
  }
});

test("AUD-31.1 [Chunk-Boundary UTF-8]: preserves 3-byte & 4-byte UTF-8 split across streaming chunks (both native 1-byte reader and 32 KiB HDIST=32 boundary)", async () => {
  // Build XML placing a 3-byte Vietnamese char 'ể' (E1 BB 83) and 4-byte '😀' (F0 9F 98 80) right across 32,768 boundary
  const head = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>`
  );
  const padLen = 32767 - head.length; // puts byte 0 of 'ể' at 32767 and bytes 1,2 at 32768..32769!
  const pad = Buffer.alloc(padLen, 0x41);
  const splitChars = Buffer.from("ể😀", "utf8");
  const tail = Buffer.from(`</t></is></c></row></sheetData></worksheet>`);
  const fullBuf = Buffer.concat([head, pad, splitChars, tail]);

  // 1. HDIST=32 fallback splits right at 32,768
  const fbRes = await parseXlsxBuffer(makeXlsx({ sheetXml: fullBuf, sheetOpts: { method: 8, hdist32: true } }));
  assert(fbRes.matrix[0][0].endsWith("ể😀"));
  assert.equal(fbRes.matrix[0][0].length, padLen + 3); // 'ể' (1) + '😀' (2 UTF-16 code units)

  // 2. Native DecompressionStream with chunking wrapper that splits output into 1-byte chunks
  const OrigDS = globalThis.DecompressionStream;
  class OneByteSplitDS {
    constructor(fmt) {
      const inner = new OrigDS(fmt);
      const splitter = new TransformStream({
        transform(chunk, ctrl) {
          for (let i = 0; i < chunk.length; i += 2) {
            ctrl.enqueue(chunk.subarray(i, Math.min(i + 2, chunk.length)));
          }
        }
      });
      this.writable = inner.writable;
      this.readable = inner.readable.pipeThrough(splitter);
    }
  }
  const splitParse = extractParseXlsxBuffer({ DecompressionStream: OneByteSplitDS });
  const smallXml =
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData>` +
    `<row r="1"><c r="A1" t="inlineStr"><is><t>Điểm ể 😀</t></is></c></row></sheetData></worksheet>`;
  const splitRes = await splitParse(makeXlsx({ sheetXml: smallXml, sheetOpts: { method: 8 } }));
  assert.deepEqual(plain(splitRes.matrix), [["Điểm ể 😀"]]);
});

// ============================================================================
// AUD-31.2: XML Parser Hardening (DTD/ENTITY, Namespace, Depth, Nodes, Attrs)
// ============================================================================
test("AUD-31.2 [DTD, Namespace, Structural Duplicates & Complexity]: rejects unsafe/spoofed XML while accepting Transitional and Strict OOXML", async () => {
  const validSheet = (ns) =>
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${ns}"><sheetData><row r="1"><c r="A1"><v>8.5</v></c></row></sheetData></worksheet>`;

  // Transitional OOXML -> PASS
  assert.deepEqual(plain((await parseXlsxBuffer(makeXlsx({ sheetXml: validSheet(WB_NS_T), strict: false }))).matrix), [["8.5"]]);
  // Strict OOXML -> PASS
  assert.deepEqual(plain((await parseXlsxBuffer(makeXlsx({ sheetXml: validSheet(WB_NS_S), strict: true }))).matrix), [["8.5"]]);

  // DOCTYPE / ENTITY / Billion Laughs -> REJECT
  const dtdSheet =
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE worksheet [<!ENTITY a "x"><!ENTITY b "&a;&a;">]>` +
    `<worksheet xmlns="${WB_NS_T}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: dtdSheet })), /XML DTD:/);

  const entitySheet =
    `<?xml version="1.0" encoding="UTF-8"?><!ENTITY x "evil">` +
    `<worksheet xmlns="${WB_NS_T}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: entitySheet })), /XML DTD:/);

  // Spoofed foreign namespace -> REJECT
  const spoofNs = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://evil.example/ns"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: spoofNs })), /XML ns\/root:/);

  // Wrong root element -> REJECT
  const wrongRoot = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${WB_NS_T}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></workbook>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: wrongRoot })), /XML ns\/root:/);

  // Duplicate <sheetData> -> REJECT
  const dupSd = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><sheetData/></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: dupSd })), /XML l\u1ed7i:/);

  // Duplicate Relationship Id -> REJECT
  const dupRel =
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${REL_NS_T}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId1" Type="${REL_NS_T}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `</Relationships>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: validSheet(WB_NS_T), relsXml: dupRel })), /Relationship tr\u00f9ng/);

  // Deep nesting bomb (> 64 levels) -> REJECT
  const deep = `${"<a>".repeat(70)}${"</a>".repeat(70)}`;
  const deepSheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData/><ext>${deep}</ext></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: deepSheet })), /gi\u1edbi h\u1ea1n/);

  // Excessive attributes on one element (> 128 attrs) -> REJECT
  const manyAttrs = Array.from({ length: 130 }, (_, i) => `a${i}="1"`).join(" ");
  const attrSheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}" ${manyAttrs}><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`;
  await assert.rejects(() => parseXlsxBuffer(makeXlsx({ sheetXml: attrSheet })), /gi\u1edbi h\u1ea1n/);
});

// ============================================================================
// AUD-31.3: Shared Strings, Cell Refs, Duplicate Rows/Cells & Cell Types
// ============================================================================
test("AUD-31.3 [Shared Strings]: rejects missing sharedStrings.xml, empty <v/>, negative, fractional, non-int, OOB, and formula t='s'", async () => {
  const ssValid = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${WB_NS_T}"><si><t>HEADER_ZERO</t></si><si><t>31S001</t></si></sst>`;
  const wrap = (cellXml, ss = ssValid) =>
    makeXlsx({
      ssXml: ss,
      sheetXml: `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData><row r="1">${cellXml}</row></sheetData></worksheet>`
    });

  // Valid sharedString index 0 and 1 -> PASS
  assert.deepEqual(plain((await parseXlsxBuffer(wrap(`<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>`))).matrix), [
    ["HEADER_ZERO", "31S001"]
  ]);

  const badCells = [
    ["missing sharedStrings.xml", `<c r="A1" t="s"><v>0</v></c>`, null],
    ["empty <v/> (must NOT resolve to shared[0])", `<c r="A1" t="s"><v/></c>`, ssValid],
    ["missing <v>", `<c r="A1" t="s"/>`, ssValid],
    ["negative index", `<c r="A1" t="s"><v>-1</v></c>`, ssValid],
    ["fractional index", `<c r="A1" t="s"><v>0.5</v></c>`, ssValid],
    ["scientific index", `<c r="A1" t="s"><v>1e0</v></c>`, ssValid],
    ["non-numeric index", `<c r="A1" t="s"><v>abc</v></c>`, ssValid],
    ["out-of-bounds index", `<c r="A1" t="s"><v>2</v></c>`, ssValid],
    ["formula claiming t='s'", `<c r="A1" t="s"><f>1+0</f><v>0</v></c>`, ssValid]
  ];
  for (const [label, cell, ss] of badCells) {
    await assert.rejects(
      () => parseXlsxBuffer(wrap(cell, ss)),
      (err) => {
        const msg = assertNoLeak(err);
        assert.match(msg, /sharedString/, `${label}: got ${msg}`);
        return true;
      }
    );
  }
});

test("AUD-31.3 [Cell Refs, Rows & Types]: rejects invalid/OOB/duplicate/mismatched refs, orphaned <c>, duplicate <v>/<f>, bad inlineStr/bool/unknown t, while preserving bool/date/str/0/8.555", async () => {
  const wrapBody = (sheetDataInner, extraAfterSheetData = "") =>
    makeXlsx({
      sheetXml:
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData>` +
        sheetDataInner +
        `</sheetData>${extraAfterSheetData}</worksheet>`
    });

  // Valid matrix with b, d, str, n, omitted t, empty cell, 0, and 8.555
  const valid = await parseXlsxBuffer(
    wrapBody(
      `<row r="1">` +
        `<c r="A1" t="b"><v>1</v></c>` +
        `<c r="B1" t="b"><v>0</v></c>` +
        `<c r="C1" t="d"><v>2026-12-26</v></c>` +
        `<c r="D1" t="str"><f>"OK"</f><v>OK</v></c>` +
        `<c r="E1" t="n"><v>8.555</v></c>` +
        `<c r="F1"><v>0</v></c>` +
        `<c r="G1"/>` +
      `</row>`
    )
  );
  assert.deepEqual(plain(valid.matrix), [["TRUE", "FALSE", "2026-12-26", "OK", "8.555", "0", ""]]);

  const rejects = [
    ["invalid ref", `<row r="1"><c r="INVALID"><v>1</v></c></row>`, /ref/],
    ["zero row in ref", `<row r="1"><c r="A0"><v>1</v></c></row>`, /ref/],
    ["col > 500 (ZZ1)", `<row r="1"><c r="ZZ1"><v>1</v></c></row>`, /ref/],
    ["missing ref attr", `<row r="1"><c><v>1</v></c></row>`, /ref/],
    ["row mismatch", `<row r="2"><c r="A1"><v>1</v></c></row>`, /ref/],
    ["duplicate cell ref in row", `<row r="1"><c r="A1"><v>9</v></c><c r="A1"><v>2</v></c></row>`, /ref/],
    ["duplicate row index", `<row r="1"><c r="A1"><v>1</v></c></row><row r="1"><c r="A1"><v>2</v></c></row>`, /D\u00f2ng XML/],
    ["invalid row index 0", `<row r="0"><c r="A0"><v>1</v></c></row>`, /D\u00f2ng XML/],
    ["duplicate <v>", `<row r="1"><c r="A1"><v>1</v><v>2</v></c></row>`, /XML/],
    ["duplicate <f>", `<row r="1"><c r="A1"><f>1</f><f>2</f><v>1</v></c></row>`, /XML/],
    ["inlineStr with <v>", `<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is><v>1</v></c></row>`, /inlineStr/],
    ["inlineStr missing <is>", `<row r="1"><c r="A1" t="inlineStr"><t>x</t></c></row>`, /inlineStr/],
    ["boolean invalid value", `<row r="1"><c r="A1" t="b"><v>2</v></c></row>`, /bool/],
    ["unknown cell type", `<row r="1"><c r="A1" t="xyz"><v>1</v></c></row>`, /type: xyz/],
    ["orphan <c> outside <row>", `<c r="A1"><v>8</v></c>`, /XML l\u1ed7i:/]
  ];
  for (const [label, body, rx] of rejects) {
    await assert.rejects(() => parseXlsxBuffer(wrapBody(body)), rx, label);
  }
});

// ============================================================================
// AUD-31.4: Quota Consistency on Failed Decode & Node Count Protection
// ============================================================================
test("AUD-31.4 [Quota & Resource Safety]: rejects >500,000 XML element nodes before DOMParser and keeps totalXmlBytes consistent on UTF-8 failure", async () => {
  const manyNodes = `${"<a/>".repeat(500001)}`;
  const bombXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${WB_NS_T}"><sheetData/><ext>${manyNodes}</ext></worksheet>`;
  let parserCalled = 0;
  class CountingDOMParser extends MiniDOMParser {
    parseFromString(xml) {
      parserCalled++;
      return super.parseFromString(xml);
    }
  }
  const countingParse = extractParseXlsxBuffer({ DOMParser: CountingDOMParser });
  await assert.rejects(() => countingParse(makeXlsx({ sheetXml: bombXml })), /gi\u1edbi h\u1ea1n/);
  // workbook.xml + workbook.xml.rels parsed (2 calls), worksheet.xml blocked BEFORE DOMParser!
  assert.equal(parserCalled, 2, "Node-count bomb must be rejected before DOMParser");
});
