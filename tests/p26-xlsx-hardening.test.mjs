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
// Pure-Node strict namespace-aware XML DOMParser shim for Node unit/integration tests
// (Note: Real browser DOMParser + DecompressionStream is also verified separately in Chromium)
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
      if (lt > i && stack.length > 1) {
        stack[stack.length - 1].node._textParts.push(decodeXmlEntities(xml.slice(i, lt)));
      }
      // Processing instruction <?...?>
      if (xml.startsWith("<?", lt)) {
        const end = xml.indexOf("?>", lt + 2);
        if (end < 0) return makeErr();
        i = end + 2;
        continue;
      }
      // Comment <!--...-->
      if (xml.startsWith("<!--", lt)) {
        const end = xml.indexOf("-->", lt + 4);
        if (end < 0) return makeErr();
        i = end + 3;
        continue;
      }
      // CDATA <![CDATA[...]]>
      if (xml.startsWith("<![CDATA[", lt)) {
        const end = xml.indexOf("]]>", lt + 9);
        if (end < 0) return makeErr();
        if (stack.length > 1) stack[stack.length - 1].node._textParts.push(xml.slice(lt + 9, end));
        i = end + 3;
        continue;
      }
      // Closing tag </...>
      if (xml.charCodeAt(lt + 1) === 47) {
        const gt = xml.indexOf(">", lt + 2);
        if (gt < 0) return makeErr();
        const closeName = xml.slice(lt + 2, gt).trim();
        if (stack.length <= 1 || stack[stack.length - 1].node.tagName !== closeName) return makeErr();
        stack.pop();
        i = gt + 1;
        continue;
      }
      // Opening / self-closing tag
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
      const elNs = nsMap[elPrefix] || null;
      const attrs = rawAttrs.map(([an, av]) => {
        const ci = an.indexOf(":");
        if (ci >= 0) {
          const ap = an.slice(0, ci);
          const al = an.slice(ci + 1);
          return { name: an, localName: al, namespaceURI: ap === "xmlns" ? "http://www.w3.org/2000/xmlns/" : (nsMap[ap] || null), value: av };
        }
        return { name: an, localName: an, namespaceURI: null, value: av };
      });
      const node = new MiniXmlNode(tagName, elLocal, elNs, attrs);
      stack[stack.length - 1].node.children.push(node);
      if (stack.length === 1) sawRoot = true;
      if (!selfClose) stack.push({ node, nsMap });
      i = j;
    }
    if (!sawRoot || stack.length !== 1) return makeErr();
    return root;
  }
}

// ============================================================================
// Pure-Node synthetic ZIP / XLSX builder (supports adversarial mutations)
// ============================================================================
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

function buildZip(entries, opts = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of entries) {
    const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data), "utf8");
    const method = item.method ?? 8;
    const comp = item.compOverride ?? (method === 8 ? zlib.deflateRawSync(rawBuf, { level: item.level ?? 6 }) : rawBuf);
    const crc = crc32(rawBuf);
    const nameBuf = Buffer.from(item.name, "utf8");
    const lfhNameBuf = Buffer.from(item.lfhName ?? item.name, "utf8");
    const gpFlag = item.gpFlag ?? 0x0800;
    const lfhFlag = item.lfhFlag ?? gpFlag;
    const lfhMethod = item.lfhMethod ?? method;
    const lfhCrc = item.lfhCrc ?? crc;
    const lfhCompSize = item.lfhCompSize ?? comp.length;
    const lfhUncompSize = item.lfhUncompSize ?? rawBuf.length;
    const cdCrc = item.cdCrc ?? crc;
    const cdCompSize = item.cdCompSize ?? comp.length;
    const cdUncompSize = item.cdUncompSize ?? rawBuf.length;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(item.lfhSig ?? 0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(lfhFlag, 6);
    lh.writeUInt16LE(lfhMethod, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x0021, 12);
    lh.writeUInt32LE(lfhCrc >>> 0, 14);
    lh.writeUInt32LE(lfhCompSize >>> 0, 18);
    lh.writeUInt32LE(lfhUncompSize >>> 0, 22);
    lh.writeUInt16LE(lfhNameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, lfhNameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(item.cdSig ?? 0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(gpFlag, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x0021, 14);
    ch.writeUInt32LE(cdCrc >>> 0, 16);
    ch.writeUInt32LE(cdCompSize >>> 0, 20);
    ch.writeUInt32LE(cdUncompSize >>> 0, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE((item.lfhOffsetOverride ?? offset) >>> 0, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + lfhNameBuf.length + comp.length;
  }

  let centralBuf = Buffer.concat(centralParts);
  if (opts.cdTrailingGarbage) {
    centralBuf = Buffer.concat([centralBuf, Buffer.from(opts.cdTrailingGarbage)]);
  }
  if (opts.truncateCdBy) {
    centralBuf = centralBuf.subarray(0, Math.max(0, centralBuf.length - opts.truncateCdBy));
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(opts.eocdSig ?? 0x06054b50, 0);
  eocd.writeUInt16LE(opts.diskNum ?? 0, 4);
  eocd.writeUInt16LE(opts.cdDisk ?? 0, 6);
  eocd.writeUInt16LE(opts.cdDiskCount ?? entries.length, 8);
  eocd.writeUInt16LE(opts.cdCount ?? entries.length, 10);
  eocd.writeUInt32LE((opts.cdSize ?? centralBuf.length) >>> 0, 12);
  eocd.writeUInt32LE((opts.cdOffset ?? offset) >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  const out = Buffer.concat([...localParts, centralBuf, eocd]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

function buildStandardXlsx({
  rowsXml = "",
  sheetPath = "xl/worksheets/sheet1.xml",
  relTarget = "worksheets/sheet1.xml",
  relTargetMode = "",
  sheetName = "BangDiem",
  sheetsXmlOverride = null,
  relsXmlOverride = null,
  relNsPrefix = "r",
  relNsUri = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  sharedStrings = null,
  extraEntries = [],
  omitWorkbook = false,
  omitRels = false,
  omitTargetSheet = false,
  sheetEntryOpts = {},
  ssEntryOpts = {},
  zipOpts = {},
} = {}) {
  const entries = [];
  if (!omitWorkbook) {
    const sheetsXml =
      sheetsXmlOverride ??
      `<sheet name="${sheetName}" sheetId="1" ${relNsPrefix}:id="rId1"/>`;
    entries.push({
      name: "xl/workbook.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:${relNsPrefix}="${relNsUri}">` +
        `<sheets>${sheetsXml}</sheets></workbook>`,
    });
  }
  if (!omitRels) {
    const tmAttr = relTargetMode ? ` TargetMode="${relTargetMode}"` : "";
    const relsXml =
      relsXmlOverride ??
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${relTarget}"${tmAttr}/>`;
    entries.push({
      name: "xl/_rels/workbook.xml.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsXml}</Relationships>`,
    });
  }
  if (!omitTargetSheet) {
    entries.push({
      name: sheetPath,
      data:
        `<?xml version="1.0" encoding="UTF-8"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
      ...sheetEntryOpts,
    });
  }
  if (sharedStrings) {
    const ssXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      sharedStrings.map((s) => `<si><t>${s}</t></si>`).join("") +
      `</sst>`;
    entries.push({ name: "xl/sharedStrings.xml", data: ssXml, ...ssEntryOpts });
  }
  for (const extra of extraEntries) entries.push(extra);
  return buildZip(entries, zipOpts);
}

// Extract real parseXlsxBuffer + normScore + isExistingScoreEmpty directly from src/core/ums-grade-helper.js
function extractParseXlsxBuffer(extraGlobals = {}) {
  const mConst = coreSrc.match(
    /const MAX_XLSX_BYTES =[\s\S]*?const MAX_XLSX_CELLS = \d+;/
  );
  assert.ok(mConst, "Missing MAX_XLSX_* constants in core");
  const mFn = coreSrc.match(/  const parseXlsxBuffer = (async \([\s\S]*?\n  \});/);
  assert.ok(mFn, "Missing parseXlsxBuffer in core");
  const script = `${mConst[0]}\n(${mFn[1]})`;
  const fn = vm.runInNewContext(script, {
    Uint8Array,
    DataView,
    TextDecoder,
    DecompressionStream,
    DOMParser: MiniDOMParser,
    Map,
    Set,
    Error,
    Math,
    Number,
    String,
    RegExp,
    ...extraGlobals,
  });
  return async (buf) => {
    const res = await fn(buf);
    return { matrix: Array.from(res.matrix, (r) => Array.from(r)), maxCols: res.maxCols };
  };
}

function extractCoreHelper(name) {
  const m = coreSrc.match(new RegExp(`const ${name} = (\\([\\s\\S]*?\\n\\s*\\});`));
  assert.ok(m, `Missing ${name} in core`);
  return vm.runInNewContext(`(${m[1]})`);
}

const parseXlsxBuffer = extractParseXlsxBuffer();
const normScore = extractCoreHelper("normScore");
const isExistingScoreEmpty = extractCoreHelper("isExistingScoreEmpty");

// ============================================================================
// 1. Baseline & Backward Compatibility
// ============================================================================
test("AUD-26 [Baseline]: valid synthetic XLSX with sharedStrings, inlineStr, numeric values, and empty vs explicit 0 parses cleanly", async () => {
  const buf = buildStandardXlsx({
    sharedStrings: ["MSSV", "Ho Ten", "QT1", "SV0001", "SV0002"],
    rowsXml: [
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`,
      `<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="inlineStr"><is><t>Nguyen Van A</t></is></c><c r="C2"><v>8.5</v></c></row>`,
      `<row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="inlineStr"><is><t>Tran Thi B</t></is></c><c r="C3"><v>0</v></c></row>`,
      `<row r="4"><c r="A4" t="str"><v>SV0003</v></c><c r="B4" t="inlineStr"><is><t>Le Van C</t></is></c></row>`,
    ].join(""),
  });
  const res = await parseXlsxBuffer(buf);
  assert.equal(res.maxCols, 3);
  assert.deepEqual(res.matrix, [
    ["MSSV", "Ho Ten", "QT1"],
    ["SV0001", "Nguyen Van A", "8.5"],
    ["SV0002", "Tran Thi B", "0"],
    ["SV0003", "Le Van C", ""],
  ]);
  // Backward compatibility checks on normScore & isExistingScoreEmpty
  assert.equal(normScore("0").empty, false);
  assert.equal(normScore("0").val, "0");
  assert.equal(normScore("").empty, true);
  assert.equal(isExistingScoreEmpty("0"), true);
  assert.equal(isExistingScoreEmpty("8.5"), false);
});

// ============================================================================
// 2. XLSX-01: Row Limit (MAX_XLSX_ROWS = 5000)
// ============================================================================
test("AUD-26 [XLSX-01]: enforces 5000-row quota (4999 pass, 5000 pass incl. final row, 5001 reject, empty rows counted)", async () => {
  const makeRows = (count, emptyPrefix = 0) => {
    const out = new Array(count);
    for (let i = 1; i <= count; i++) {
      if (i <= emptyPrefix) out[i - 1] = `<row r="${i}"/>`;
      else out[i - 1] = `<row r="${i}"><c r="A${i}"><v>${i}</v></c></row>`;
    }
    return out.join("");
  };

  // 4,999 rows -> PASS
  const r4999 = await parseXlsxBuffer(buildStandardXlsx({ rowsXml: makeRows(4999) }));
  assert.equal(r4999.matrix.length, 4999);

  // 5,000 rows -> PASS and final row data preserved
  const r5000 = await parseXlsxBuffer(buildStandardXlsx({ rowsXml: makeRows(5000) }));
  assert.equal(r5000.matrix.length, 5000);
  assert.equal(r5000.matrix[4999][0], "5000");

  // 5,001 rows -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: makeRows(5001) })),
    /5000/
  );

  // Empty rows interleaved: 4,999 empty + 1 data row = 5,000 -> PASS
  const rEmptyOk = await parseXlsxBuffer(buildStandardXlsx({ rowsXml: makeRows(5000, 4999) }));
  assert.deepEqual(rEmptyOk.matrix, [["5000"]]);

  // Empty rows interleaved: 4,999 empty + 2 data rows = 5,001 -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: makeRows(5001, 4999) })),
    /5000/
  );
});

// ============================================================================
// 3. XLSX-02: Total Cell Limit (MAX_XLSX_CELLS = 100000)
// ============================================================================
test("AUD-26 [XLSX-02]: enforces 100000-cell quota (99999/100000 pass, 100001 reject, empty/single-row/uneven/invalid-ref counted)", async () => {
  const buildGridRows = (totalCells, colsPerRow = 100, cellTpl = (r, c, colName) => `<c r="${colName}${r}"><v>1</v></c>`) => {
    const colNames = [];
    for (let c = 0; c < colsPerRow; c++) {
      let n = c + 1;
      let s = "";
      while (n > 0) {
        const rem = (n - 1) % 26;
        s = String.fromCharCode(65 + rem) + s;
        n = Math.floor((n - 1) / 26);
      }
      colNames.push(s);
    }
    const rows = [];
    let left = totalCells;
    let r = 1;
    while (left > 0) {
      const take = Math.min(colsPerRow, left);
      let rowCells = "";
      for (let c = 0; c < take; c++) rowCells += cellTpl(r, c, colNames[c]);
      rows.push(`<row r="${r}">${rowCells}</row>`);
      left -= take;
      r++;
    }
    return rows.join("");
  };

  // 99,999 cells -> PASS
  const c99999 = await parseXlsxBuffer(buildStandardXlsx({ rowsXml: buildGridRows(99999, 100) }));
  assert.equal(c99999.matrix.length, 1000);

  // 100,000 cells -> PASS
  const c100000 = await parseXlsxBuffer(buildStandardXlsx({ rowsXml: buildGridRows(100000, 100) }));
  assert.equal(c100000.matrix.length, 1000);
  assert.equal(c100000.maxCols, 100);

  // 100,001 cells -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: buildGridRows(100001, 100) })),
    /100000/
  );

  // Empty cells counted: 100,001 empty <c/> -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: buildGridRows(100001, 100, (r, c, colName) => `<c r="${colName}${r}"/>`),
    })),
    /100000/
  );

  // Many cells in single row (1 row with 100,001 cells) -> REJECT
  const singleRowXml = `<row r="1">${`<c r="A1"/>`.repeat(100001)}</row>`;
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: singleRowXml })),
    /100000/
  );

  // Uneven rows totaling 100,001 cells -> REJECT
  const unevenXml =
    `<row r="1">${`<c r="A1"/>`.repeat(60000)}</row>` +
    `<row r="2">${`<c r="A2"/>`.repeat(40001)}</row>`;
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: unevenXml })),
    /100000/
  );

  // Invalid-ref cells counted before quota check (100,001 out-of-range/invalid refs) -> REJECT
  const invalidRefXml = `<row r="1">${`<c r="ZZZ1"><v>1</v></c>`.repeat(100001)}</row>`;
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ rowsXml: invalidRefXml })),
    /100000/
  );
});

// ============================================================================
// 4. XLSX-03: Workbook & Relationship Resolution (No Blind Fallback, Anti-Traversal)
// ============================================================================
test("AUD-26 [XLSX-03]: resolves target worksheet via workbook.xml + workbook.xml.rels across prefixes/namespaces and rejects broken/external/traversal targets", async () => {
  const rowA = `<row r="1"><c r="A1" t="inlineStr"><is><t>FROM_SHEET2</t></is></c></row>`;
  const rowB = `<row r="1"><c r="A1" t="inlineStr"><is><t>FROM_SHEET3</t></is></c></row>`;

  // Worksheet at sheet2.xml (with hidden sheet1.xml first) -> reads sheet2.xml
  const s2Buf = buildStandardXlsx({
    omitTargetSheet: true,
    sheetsXmlOverride: `<sheet name="HiddenTab" sheetId="1" state="hidden" r:id="rId1"/><sheet name="BangDiemChinh" sheetId="2" r:id="rId2"/>`,
    relsXmlOverride:
      `<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Target="worksheets/sheet2.xml"/>`,
    extraEntries: [
      { name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData><row r="1"><c r="A1"><v>999</v></c></row></sheetData></worksheet>` },
      { name: "xl/worksheets/sheet2.xml", data: `<worksheet><sheetData>${rowA}</sheetData></worksheet>` },
    ],
  });
  const s2Res = await parseXlsxBuffer(s2Buf);
  assert.deepEqual(s2Res.matrix, [["FROM_SHEET2"]]);

  // Worksheet at sheet3.xml with renamed display tab + leading /xl/ path -> PASS
  const s3Buf = buildStandardXlsx({
    sheetPath: "xl/worksheets/sheet3.xml",
    relTarget: "/xl/worksheets/sheet3.xml",
    sheetName: "Diem QTHT HK1",
    rowsXml: rowB,
  });
  assert.deepEqual((await parseXlsxBuffer(s3Buf)).matrix, [["FROM_SHEET3"]]);

  // Alternative XML namespace prefix (rel:id) -> PASS
  const altPrefixBuf = buildStandardXlsx({
    relNsPrefix: "rel",
    sheetPath: "xl/worksheets/sheet2.xml",
    relTarget: "./worksheets/sheet2.xml",
    rowsXml: rowA,
  });
  assert.deepEqual((await parseXlsxBuffer(altPrefixBuf)).matrix, [["FROM_SHEET2"]]);

  // Strict OOXML namespace URI -> PASS
  const strictNsBuf = buildStandardXlsx({
    relNsPrefix: "ns1",
    relNsUri: "http://purl.oclc.org/ooxml/officeDocument/relationships",
    sheetPath: "xl/worksheets/sheet2.xml",
    relTarget: "worksheets/sheet2.xml",
    rowsXml: rowA,
  });
  assert.deepEqual((await parseXlsxBuffer(strictNsBuf)).matrix, [["FROM_SHEET2"]]);

  // Mismatched r:id -> REJECT (must NOT fall back to sheet1.xml)
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      sheetsXmlOverride: `<sheet name="S1" sheetId="1" r:id="rId99"/>`,
      rowsXml: rowA,
    })),
    /relationship/i
  );

  // Missing xl/workbook.xml even though sheet1.xml exists -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ omitWorkbook: true, rowsXml: rowA })),
    /workbook\.xml/i
  );

  // Missing xl/_rels/workbook.xml.rels -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({ omitRels: true, rowsXml: rowA })),
    /workbook\.xml\.rels/i
  );

  // Missing target worksheet file (even if another sheet1.xml exists!) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      omitTargetSheet: true,
      relTarget: "worksheets/sheet9.xml",
      extraEntries: [{ name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData>${rowA}</sheetData></worksheet>` }],
    })),
    /sheet9\.xml/i
  );

  // TargetMode="External" -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      relTarget: "worksheets/sheet1.xml",
      relTargetMode: "External",
      rowsXml: rowA,
    })),
    /External/i
  );

  // URI scheme target -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      relTarget: "https://evil.example/sheet.xml",
      rowsXml: rowA,
    })),
    /Target/i
  );

  // Path traversal (.. and nested .. and backslash) -> REJECT
  for (const badTarget of ["../secret.xml", "worksheets/../../secret.xml", "/xl/../secret.xml", "worksheets\\sheet1.xml"]) {
    await assert.rejects(
      () => parseXlsxBuffer(buildStandardXlsx({ relTarget: badTarget, rowsXml: rowA })),
      /traversal|Target/i
    );
  }
});

// ============================================================================
// 5. XLSX-04 & XLSX-05: Formula Cells & Excel Error Cells
// ============================================================================
test("AUD-26 [XLSX-04 & XLSX-05]: handles cached formulas/empty <v/> cleanly and rejects uncached formulas or Excel error cells with coordinate and zero data leak", async () => {
  // Formula with cached numeric, cached string, and cached empty <v/> -> PASS
  const validFormulasBuf = buildStandardXlsx({
    rowsXml: [
      `<row r="1"><c r="A1" t="inlineStr"><is><t>SV001</t></is></c><c r="B1"><f>AVERAGE(C1:D1)</f><v>8.75</v></c><c r="C1" t="str"><f>CONCAT("K","1")</f><v>K1</v></c><c r="D1"><f>IF(A1="","",A1)</f><v/></c></row>`,
    ].join(""),
  });
  const okRes = await parseXlsxBuffer(validFormulasBuf);
  assert.deepEqual(okRes.matrix, [["SV001", "8.75", "K1", ""]]);

  // Formula missing <v> at D12 -> REJECT with D12
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="12"><c r="A12" t="inlineStr"><is><t>SYNTH_MSSV_999</t></is></c><c r="D12"><f>SUM(B12:C12)</f></c></row>`,
    })),
    (err) => {
      assert.match(err.message, /D12/);
      assert.match(err.message, /<v>/);
      assert.equal(err.message.includes("SYNTH_MSSV_999"), false, "Error must not leak student identifier");
      return true;
    }
  );

  // Formula missing <v> in non-score column Z10 -> REJECT with Z10
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="10"><c r="A10"><v>1</v></c><c r="Z10"><f>TODAY()</f></c></row>`,
    })),
    /Z10/
  );

  // Excel error cells t="e" (#REF!, #DIV/0!, #VALUE!, #N/A, #NAME?, #NUM!, #NULL!)
  for (const tok of ["#REF!", "#DIV/0!", "#VALUE!", "#N/A", "#NAME?", "#NUM!", "#NULL!"]) {
    await assert.rejects(
      () => parseXlsxBuffer(buildStandardXlsx({
        rowsXml: `<row r="12"><c r="A12" t="inlineStr"><is><t>SYNTH_SECRET_STUDENT</t></is></c><c r="D12" t="e"><f>1/0</f><v>${tok}</v></c></row>`,
      })),
      (err) => {
        assert.match(err.message, /D12/);
        assert.ok(err.message.includes(tok), `Expected error message to mention ${tok}: ${err.message}`);
        assert.equal(err.message.includes("SYNTH_SECRET_STUDENT"), false, "Error must not leak student data");
        return true;
      }
    );
  }

  // Raw error string inside non-e cell (e.g. inlineStr "#N/A") -> REJECT with coordinate
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="5"><c r="E5" t="inlineStr"><is><t>#N/A</t></is></c></row>`,
    })),
    (err) => {
      assert.match(err.message, /E5/);
      assert.match(err.message, /#N\/A/);
      return true;
    }
  );
});

// ============================================================================
// 6. XLSX-06: Numeric Precision Preservation & normScore() Equivalence
// ============================================================================
test("AUD-26 [XLSX-06]: preserves raw numeric/string values without premature toFixed(2) and matches manual paste via normScore()", async () => {
  const samples = [
    ["8.5", "n"],
    ["8.50", "n"],
    ["8.555", "n"],
    ["8.5555", "n"],
    ["0", "n"],
    ["0.0", "n"],
    ["1.5e-2", "n"],
    ["8.5e0", "n"],
    ["8.123456789012345", "n"],
    ["vắng", "inlineStr"],
  ];
  const rowsXml = samples
    .map(([v, kind], idx) => {
      const r = idx + 1;
      if (kind === "inlineStr") {
        return `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>${v}</t></is></c></row>`;
      }
      return `<row r="${r}"><c r="A${r}"><v>${v}</v></c></row>`;
    })
    .join("");
  const res = await parseXlsxBuffer(buildStandardXlsx({ rowsXml }));
  assert.deepEqual(
    res.matrix.map((row) => row[0]),
    samples.map(([v]) => v),
    "Parser must preserve raw values without rounding to 2 decimal places"
  );
  // Verify exact equivalence with manual paste when passed to normScore()
  for (let i = 0; i < samples.length; i++) {
    const xlsxVal = res.matrix[i][0];
    const manualVal = samples[i][0];
    assert.deepEqual(
      { ...normScore(xlsxVal) },
      { ...normScore(manualVal) },
      `normScore mismatch for sample ${manualVal}`
    );
  }
  assert.equal(normScore(res.matrix[2][0]).multiDec, true, "8.555 must still trigger multiDec flag in normScore");
  assert.equal(normScore(res.matrix[2][0]).val, "8.555", "8.555 must NOT be prematurely rounded to 8.56");
});

// ============================================================================
// 7. XLSX-07: Resource Safety, Selective Decompression & Adversarial ZIP
// ============================================================================
test("AUD-26 [XLSX-07]: selective decompression skips unused 25MB sheet, rejects zip bombs & >24MB aggregate mid-stream with cancel/abort, and rejects malformed/adversarial ZIPs", async () => {
  // 7a. Unused 25MB sheet is NEVER decompressed when workbook points to tiny sheet1.xml
  const dsStats = { calls: 0, canceled: 0, aborted: 0 };
  class TrackedDecompressionStream {
    constructor(fmt) {
      dsStats.calls++;
      this._inner = new DecompressionStream(fmt);
      const origWriter = this._inner.writable.getWriter.bind(this._inner.writable);
      const origReader = this._inner.readable.getReader.bind(this._inner.readable);
      this.writable = {
        getWriter() {
          const w = origWriter();
          const origAbort = w.abort.bind(w);
          w.abort = (...a) => { dsStats.aborted++; return origAbort(...a); };
          return w;
        },
      };
      this.readable = {
        getReader() {
          const r = origReader();
          const origCancel = r.cancel.bind(r);
          r.cancel = (...a) => { dsStats.canceled++; return origCancel(...a); };
          return r;
        },
      };
    }
  }
  const trackedParse = extractParseXlsxBuffer({ DecompressionStream: TrackedDecompressionStream });

  const hugeUnusedBuf = Buffer.alloc(25 * 1024 * 1024, 0x20); // 25MB spaces -> ~25KB deflated
  const selectiveBuf = buildStandardXlsx({
    rowsXml: `<row r="1"><c r="A1"><v>9.5</v></c></row>`,
    extraEntries: [{ name: "xl/worksheets/sheet2.xml", data: hugeUnusedBuf }],
  });
  const selRes = await trackedParse(selectiveBuf);
  assert.deepEqual(selRes.matrix, [["9.5"]]);
  // Only workbook.xml, workbook.xml.rels, sheet1.xml = 3 deflate streams (sheet2.xml untouched!)
  assert.equal(dsStats.calls, 3, "Unused 25MB sheet2.xml must NEVER be decompressed");

  // 7b. Aggregate XML > 24MB across sharedStrings.xml (13MB) + sheet1.xml (12MB) -> REJECT (metadata check)
  const big13 = Buffer.alloc(13 * 1024 * 1024, 0x20);
  const big12 = Buffer.alloc(12 * 1024 * 1024, 0x20);
  const aggMetaBuf = buildStandardXlsx({
    rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
    sharedStrings: ["ok"],
    sheetEntryOpts: { data: Buffer.concat([Buffer.from(`<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><!--`), big12, Buffer.from(`--></worksheet>`)]) },
    ssEntryOpts: { data: Buffer.concat([Buffer.from(`<sst><!--`), big13, Buffer.from(`--></sst>`)]) },
  });
  await assert.rejects(() => trackedParse(aggMetaBuf), /gi\u1edbi h\u1ea1n/i);

  // 7c. Aggregate XML > 24MB with SPOOFED small CD uncompSize (forces streaming overflow + cancel/abort!)
  const ss13Xml = Buffer.concat([Buffer.from(`<sst><si><t>A</t></si><!--`), big13, Buffer.from(`--></sst>`)]);
  const sh12Xml = Buffer.concat([Buffer.from(`<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><!--`), big12, Buffer.from(`--></worksheet>`)]);
  const aggSpoofedBuf = buildStandardXlsx({
    omitTargetSheet: true,
    extraEntries: [
      { name: "xl/worksheets/sheet1.xml", data: sh12Xml },
      { name: "xl/sharedStrings.xml", data: ss13Xml, cdUncompSize: 1000, lfhUncompSize: 1000 },
    ],
  });
  dsStats.canceled = 0;
  dsStats.aborted = 0;
  await assert.rejects(() => trackedParse(aggSpoofedBuf), /gi\u1edbi h\u1ea1n/i);
  assert.ok(dsStats.canceled >= 1 && dsStats.aborted >= 1, "Aggregate streaming overflow must cancel reader and abort writer");

  // 7d. Single-entry ZIP bomb (> 20MB uncompressed with spoofed small CD uncompSize = 512)
  const bomb21 = Buffer.alloc(21 * 1024 * 1024, 0x41);
  const bombBuf = buildStandardXlsx({
    omitTargetSheet: true,
    extraEntries: [
      { name: "xl/worksheets/sheet1.xml", data: bomb21, cdUncompSize: 512, lfhUncompSize: 512 },
    ],
  });
  dsStats.canceled = 0;
  dsStats.aborted = 0;
  await assert.rejects(() => trackedParse(bombBuf), /gi\u1edbi h\u1ea1n/i);
  assert.ok(dsStats.canceled >= 1 && dsStats.aborted >= 1, "ZIP bomb must cancel reader and abort writer mid-stream");

  // 7e. File > 15MB -> REJECT immediately
  await assert.rejects(() => parseXlsxBuffer(new ArrayBuffer(15 * 1024 * 1024 + 1)), /15 MB/);

  // 7f. Encrypted ZIP (CD gpFlag bit 0) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { gpFlag: 0x0801 },
    })),
    /m\u00e3 h\u00f3a/i
  );

  // 7g. Unsupported compression method (method = 9) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { method: 9 },
    })),
    /method/i
  );

  // 7h. ZIP64 sentinel (0xffffffff) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { cdUncompSize: 0xffffffff },
    })),
    /ZIP64/i
  );

  // 7i. LFH vs CD mismatch (filename mismatch & size/crc mismatch) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { lfhName: "xl/worksheets/other9.xml" },
    })),
    /LFH\/CD/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { lfhUncompSize: 99999 },
    })),
    /LFH\/CD/i
  );

  // 7j. Out-of-bounds offset/length -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { lfhOffsetOverride: 999999 },
    })),
    /LFH/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { cdCompSize: 999999, lfhCompSize: 999999 },
    })),
    /metadata/i
  );

  // 7k. Malformed Central Directory (bad CD signature, trailing CD garbage, missing EOCD) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { cdSig: 0xdeadbeef },
    })),
    /CD/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      zipOpts: { cdTrailingGarbage: "GARBAGE" },
    })),
    /CD/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      zipOpts: { eocdSig: 0x00000000 },
    })),
    /EOCD/i
  );

  // 7l. Duplicate ZIP entry names (exact and case-insensitive) -> REJECT
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      extraEntries: [{ name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData/></worksheet>` }],
    })),
    /tr\u00f9ng/i
  );
  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      extraEntries: [{ name: "XL/WORKBOOK.XML", data: `<workbook/>` }],
    })),
    /tr\u00f9ng/i
  );

  // 7m. STORE method (method=0) valid + LFH encrypted flag forged + malformed XML -> parsererror
  const storeRes = await parseXlsxBuffer(buildStandardXlsx({
    rowsXml: `<row r="1"><c r="A1"><v>7.25</v></c></row>`,
    sheetEntryOpts: { method: 0 },
  }));
  assert.deepEqual(storeRes.matrix, [["7.25"]]);

  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      rowsXml: `<row r="1"><c r="A1"><v>1</v></c></row>`,
      sheetEntryOpts: { gpFlag: 0x0800, lfhFlag: 0x0801 },
    })),
    /metadata/i
  );

  await assert.rejects(
    () => parseXlsxBuffer(buildStandardXlsx({
      omitTargetSheet: true,
      extraEntries: [{ name: "xl/worksheets/sheet1.xml", data: `<worksheet><sheetData><row r="1"><unclosed>` }],
    })),
    /XML/i
  );
});
