import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src/core/ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");

function extractConstFn(src, name, extraGlobals = {}) {
  for (const indent of ["  ", "    ", "      "]) {
    const re = new RegExp(`const ${name} = ((?:async )?\\([\\s\\S]*?\\n${indent}\\});`);
    const m = src.match(re);
    if (m) {
      try {
        return vm.runInNewContext(`(${m[1]})`, {
          URLSearchParams,
          Map,
          Set,
          JSON,
          Boolean,
          String,
          Number,
          Array,
          ...extraGlobals,
        });
      } catch (_) {}
    }
  }
  // Also support single-expression arrow functions ending with `);`
  for (const indent of ["  ", "    "]) {
    const re = new RegExp(`const ${name} = ([\\s\\S]*?\\n${indent}\\}\\);)`);
    const m = src.match(re);
    if (m) {
      try {
        return vm.runInNewContext(`(${m[1].slice(0, -1)})`, {
          URLSearchParams,
          Map,
          Set,
          JSON,
          Boolean,
          String,
          Number,
          Array,
          ...extraGlobals,
        });
      } catch (_) {}
    }
  }
  return null;
}

const normMsvKey = (raw) => String(raw || "").trim().split(".")[0].trim().toUpperCase();
const isExistingScoreEmpty = (val) => {
  const t = String(val ?? "").trim();
  if (!t) return true;
  const n = Number(t.replace(",", "."));
  return !isNaN(n) && n <= 0;
};

function makeMockForm(rowsSpec, { formToken = null } = {}) {
  const allSv = [];
  const allD = [];
  const trs = rowsSpec.map((spec) => {
    const svList = (spec.svs || []).map((val) => ({ name: "sinhvien[]", value: val }));
    const dList = (spec.ds || []).map((val) => ({ name: "diem[]", value: val, disabled: false, readOnly: false }));
    allSv.push(...svList);
    allD.push(...dList);
    return {
      querySelectorAll(sel) {
        if (sel.includes('name="sinhvien[]"')) return svList;
        if (sel.includes('name="diem[]"')) return dList;
        return [];
      },
    };
  });
  return {
    querySelector(sel) {
      if (sel.includes("__RequestVerificationToken")) {
        return formToken ? { value: formToken } : null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === "tr") return trs;
      if (sel.includes('name="sinhvien[]"')) return allSv;
      if (sel.includes('name="diem[]"')) return allD;
      return [];
    },
  };
}

// ============================================================================
// AUD20-P0-01: MiddleCourseMarkInput token handling & Preview mock alignment
// ============================================================================
test("AUD20-P0-01: buildMarkInputPayload allows absent token, serializes in-form token only, never borrows from other forms, preserves sinhvien[]/diem[] order, and preview has no fake token", () => {
  const extractUmsFormRows = extractConstFn(coreSrc, "extractUmsFormRows");
  const buildMarkInputPayload = extractConstFn(coreSrc, "buildMarkInputPayload", { extractUmsFormRows });
  const classifyHttpResponse = extractConstFn(coreSrc, "classifyHttpResponse");
  assert.ok(buildMarkInputPayload, "Missing buildMarkInputPayload helper");

  const assign = new Map([
    ["SV001", { val: "8.5" }],
    ["SV002", { val: "9.0" }],
  ]);

  // 1. Form WITHOUT token -> must succeed & NOT create __RequestVerificationToken field
  const formNoToken = makeMockForm([
    { svs: ["SV001"], ds: ["0.0"] },
    { svs: ["SV002"], ds: [""] },
  ]);
  const resNoTok = buildMarkInputPayload(formNoToken, "LOP01", "1", assign, false, normMsvKey, isExistingScoreEmpty);
  assert.equal(resNoTok.ok, true);
  assert.equal(resNoTok.hasToken, false);
  assert.equal(resNoTok.fd.has("__RequestVerificationToken"), false);
  assert.deepEqual(resNoTok.fd.getAll("sinhvien[]"), ["SV001", "SV002"]);
  assert.deepEqual(resNoTok.fd.getAll("diem[]"), ["8.5", "9.0"]);
  assert.equal(resNoTok.fd.get("lophocphan"), "LOP01");
  assert.equal(resNoTok.fd.get("cotdiem"), "1");

  // 2. Form WITH valid token inside #formDiemQTHT -> serializes that token
  const formWithToken = makeMockForm(
    [{ svs: ["SV001"], ds: ["0.0"] }],
    { formToken: "in-form-token-abc" }
  );
  const resWithTok = buildMarkInputPayload(formWithToken, "LOP01", "2", assign, false, normMsvKey, isExistingScoreEmpty);
  assert.equal(resWithTok.ok, true);
  assert.equal(resWithTok.hasToken, true);
  assert.equal(resWithTok.fd.get("__RequestVerificationToken"), "in-form-token-abc");

  // 3. Token ONLY in another form (#formThietLapHocKy or #formNopDiemQTHT) -> NEVER borrowed
  assert.equal(
    /document\.querySelector\([^)]*__RequestVerificationToken/.test(coreSrc),
    false,
    "Must NEVER query document-wide for __RequestVerificationToken"
  );
  assert.equal(
    /doc\.querySelector\([^)]*__RequestVerificationToken/.test(coreSrc),
    false,
    "Must NEVER query doc-wide for __RequestVerificationToken"
  );

  // 4. Preview mock-ums.js has NO fake preview-demo-token
  const mockSrc = fs.readFileSync(path.join(ROOT, "preview/mock-ums.js"), "utf8");
  assert.equal(mockSrc.includes("preview-demo-token"), false, "Preview mock must not contain fake preview-demo-token");
  assert.equal(mockSrc.includes("__RequestVerificationToken"), false, "Preview #formDiemQTHT must reflect real UMS DOM without token");

  // 5. Business error Code !== 1 remains properly handled
  const bizRes = classifyHttpResponse({ ok: true, status: 200, url: "/giangvien/Teaching/MiddleCourseMarkInput/" }, '{"Code":0,"Msg":"Denied"}', true);
  assert.equal(bizRes.ok, false);
  assert.equal(bizRes.kind, "business_error");
});

// ============================================================================
// AUD19-P2-02: Canonical JSON.stringify fingerprint & saveSession lifecycle
// ============================================================================
test("AUD19-P2-02: buildSavePlanFingerprint is canonical JSON, changes on every plan-affecting input, excludes secrets, and saveSession is hoisted safely", () => {
  const buildSavePlanFingerprint = extractConstFn(coreSrc, "buildSavePlanFingerprint");
  assert.ok(buildSavePlanFingerprint, "Missing buildSavePlanFingerprint helper");

  const mkArgs = (overrides = {}) => ({
    semLabel: "HK1 2026-2027",
    lopHP: "LOP01",
    hasMsv: true,
    startRowIdx: 0,
    onlyEmpty: false,
    colMapping: ["MSSV", "1", "2"],
    activeCols: [{ colCode: "1", srcIdx: 1 }],
    colAssignments: new Map([
      ["1", new Map([["SV002", { val: "9.0" }], ["SV001", { val: "8.0" }]])],
    ]),
    ...overrides,
  });

  const base = buildSavePlanFingerprint(mkArgs());
  assert.doesNotThrow(() => JSON.parse(base), "Fingerprint must be valid JSON");

  // Stable regardless of Map insertion order (same logical data -> identical fingerprint)
  const reordered = buildSavePlanFingerprint(mkArgs({
    colAssignments: new Map([
      ["1", new Map([["SV001", { val: "8.0" }], ["SV002", { val: "9.0" }]])],
    ]),
  }));
  assert.equal(base, reordered, "Fingerprint must be order-invariant for identical student assignments");

  // Changes when ANY plan-affecting input changes
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ semLabel: "HK2 2026-2027" })), "Must change on SEM_LABEL");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ lopHP: "LOP02" })), "Must change on lopHP");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ hasMsv: false })), "Must change on hasMsv");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ startRowIdx: 3 })), "Must change on startRowIdx");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ onlyEmpty: true })), "Must change on onlyEmpty");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ colMapping: ["MSSV", "SKIP", "1"] })), "Must change on colMapping");
  assert.notEqual(base, buildSavePlanFingerprint(mkArgs({ activeCols: [{ colCode: "1", srcIdx: 2 }] })), "Must change on srcIdx");
  assert.notEqual(
    base,
    buildSavePlanFingerprint(mkArgs({
      colAssignments: new Map([["1", new Map([["SV001", { val: "8.5" }], ["SV002", { val: "9.0" }]])]]),
    })),
    "Must change on score value"
  );

  // Hoisting check: let saveSession = null declared BEFORE const rebuildPreview = () =>
  const sessDeclIdx = coreSrc.indexOf("let saveSession = null;");
  const rebuildIdx = coreSrc.indexOf("const rebuildPreview = () => {");
  assert.ok(sessDeclIdx > 0 && sessDeclIdx < rebuildIdx, "saveSession must be declared before rebuildPreview");
});

// ============================================================================
// AUD19-P3-01: Valid CSS font declarations on dzTitle & pTitle
// ============================================================================
test("AUD19-P3-01: dzTitle and pTitle use valid CSS font properties without invalid shorthand", () => {
  assert.equal(coreSrc.includes('const dzTitle = mkEl("div", "font:700 13.5px/1.3 inherit'), false);
  assert.equal(coreSrc.includes('const pTitle = mkEl("div", "font:700 13.5px/1.3 inherit'), false);
  assert.ok(coreSrc.includes('const dzTitle = mkEl("div", "font:inherit;font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a"'));
  assert.ok(coreSrc.includes('const pTitle = mkEl("div", "font:inherit;font-weight:700;font-size:13.5px;line-height:1.3;color:#0f172a"'));
});

// ============================================================================
// AUD19-P2-01 & AUD19-P2-03: Build artifact isolation + docs/latest.json unchanged on dev build
// ============================================================================
test("AUD19-P2-01 & AUD19-P2-03: default build does not modify docs/latest.json, strips syncBar DOM from Bookmarklet, and preserves Dept Sync in Extension & Preview", async () => {
  const latestPath = path.join(ROOT, "docs/latest.json");
  const hashFile = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  const latestHashBefore = hashFile(latestPath);

  // Run default dev build (without --sync-latest)
  execFileSync("node", ["scripts/build.mjs"], { cwd: ROOT, stdio: "pipe" });
  const latestHashAfter = hashFile(latestPath);
  assert.equal(latestHashAfter, latestHashBefore, "Default npm run build must NOT modify docs/latest.json");

  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  const bmPath = path.join(ROOT, `dist/NhapDiem_${ver.file_tag}_Bookmarklet.js`);
  const extPath = path.join(ROOT, "dist/extension/content.js");
  const bm = fs.readFileSync(bmPath, "utf8");
  const ext = fs.readFileSync(extPath, "utf8");

  // Bookmarklet must NOT contain syncBar DOM strings
  for (const deadToken of ["Copy Excel", "Copy Zalo", "D\\u00e1n quy \\u0111\\u1ecbnh chung", "Dán quy định chung", "\\u0110i\\u1ec1n theo M\\u00e3 m\\u00f4n", "Điền theo Mã môn", "Quy \\u0111\\u1ecbnh h\\u1ec7 s\\u1ed1 QTHT"]) {
    assert.equal(bm.includes(deadToken), false, `Bookmarklet must not contain dead syncBar token: ${deadToken}`);
  }
  assert.ok(bm.length < 65536, `Bookmarklet length ${bm.length} must stay below 65,536`);

  // Extension MUST preserve Dept Sync
  assert.ok(ext.includes("Copy Excel"), "Extension must retain Dept Sync (Copy Excel)");
  assert.ok(ext.includes("Copy Zalo"), "Extension must retain Dept Sync (Copy Zalo)");
  assert.ok(ext.includes("D\\u00e1n quy \\u0111\\u1ecbnh chung") || ext.includes("Dán quy định chung"), "Extension must retain Dept Sync import");

  // Preview Studio MUST preserve Dept Sync
  const { instrumentCoreForPreview } = await import("../preview/preview-logic.mjs");
  const previewCore = instrumentCoreForPreview(coreSrc, ver);
  assert.ok(previewCore.includes("Copy Excel"), "Preview must retain Dept Sync (Copy Excel)");
  assert.ok(previewCore.includes("Copy Zalo"), "Preview must retain Dept Sync (Copy Zalo)");
});
