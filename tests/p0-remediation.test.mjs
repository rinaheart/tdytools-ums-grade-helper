import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src/core/ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");

function extractConstFn(src, name) {
  // Match exact 2-space or 4-space indented function closing `};`
  for (const indent of ["  ", "    ", "      "]) {
    const re = new RegExp(`const ${name} = (\\([\\s\\S]*?\\n${indent}\\});`);
    const m = src.match(re);
    if (m) {
      try {
        return vm.runInNewContext(`(${m[1]})`);
      } catch (_) {}
    }
  }
  return null;
}

const clone = (v) => JSON.parse(JSON.stringify(v));

function normMsvKey(v) {
  return String(v || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

const normScoreRaw = extractConstFn(coreSrc, "normScore");
const normScore = (v) => ({ ...normScoreRaw(v) });
const isExistingScoreEmpty = extractConstFn(coreSrc, "isExistingScoreEmpty");

// ============================================================================
// AUD-12 [P0-01]: Duplicate MSSV Protection
// ============================================================================
test("AUD-12 [P0-01]: detectDuplicateMsvs blocks all duplicate MSSV variants without auto-merging", () => {
  const detectDuplicateMsvs = extractConstFn(coreSrc, "detectDuplicateMsvs");
  assert.ok(detectDuplicateMsvs, "Missing detectDuplicateMsvs helper");

  const cols = [{ colCode: "1", srcIdx: 1 }];

  // 1. No duplicates
  const rNone = clone(detectDuplicateMsvs(
    [["SV001", "8.0"], ["SV002", "7.5"], ["SV003", "0"]],
    0, cols, normMsvKey, normScore, true
  ));
  assert.equal(rNone.hasDuplicates, false);
  assert.equal(rNone.duplicates.length, 0);

  // 2. Two duplicate rows, SAME score (must NOT auto-merge!)
  const rSame = clone(detectDuplicateMsvs(
    [["SV001", "8.0"], ["SV002", "7.5"], ["SV001", "8.0"]],
    0, cols, normMsvKey, normScore, true
  ));
  assert.equal(rSame.hasDuplicates, true);
  assert.equal(rSame.duplicates[0].msv, "SV001");
  assert.equal(rSame.duplicates[0].kind, "same_score");
  assert.deepEqual(rSame.duplicates[0].excelRows, [2, 4]);

  // 3. Two duplicate rows, DIFFERENT score
  const rDiff = clone(detectDuplicateMsvs(
    [["SV001", "8.0"], ["SV001", "9.5"]],
    0, cols, normMsvKey, normScore, false
  ));
  assert.equal(rDiff.hasDuplicates, true);
  assert.equal(rDiff.duplicates[0].kind, "diff_score");
  assert.deepEqual(rDiff.duplicates[0].excelRows, [1, 2]);

  // 4. Duplicate where one row has blank score (must still detect!)
  const rBlank = clone(detectDuplicateMsvs(
    [["SV001", "8.0"], ["SV001", ""]],
    0, cols, normMsvKey, normScore, true
  ));
  assert.equal(rBlank.hasDuplicates, true);
  assert.equal(rBlank.duplicates[0].kind, "partial_empty");

  // 5. Duplicate after whitespace/case normalization
  const rNorm = clone(detectDuplicateMsvs(
    [[" sv 001 ", "7.0"], ["SV001", "8.0"]],
    0, cols, normMsvKey, normScore, true
  ));
  assert.equal(rNorm.hasDuplicates, true);
  assert.equal(rNorm.duplicates[0].msv, "SV001");
  assert.equal(rNorm.duplicates[0].kind, "diff_score");

  // 6. Explicit 0 / 0.0 remains valid non-empty score (no regression)
  assert.deepEqual(normScore("0"), { ok: true, empty: false, val: "0", multiDec: false });
  assert.deepEqual(normScore("0.0"), { ok: true, empty: false, val: "0.0", multiDec: false });
  assert.equal(isExistingScoreEmpty("0.0"), true);

  // 7. Wiring check: rebuildPreview prevents assignment when duplicate MSSV detected
  assert.ok(coreSrc.includes("!dupMsvSet.has(targetRow.msv)"));
  assert.ok(coreSrc.includes("dupMsvRes.duplicates.forEach((d) => errors.push(d.summary))"));
});

// ============================================================================
// AUD-13 [P1-01]: UMS DOM Row Integrity
// ============================================================================
function makeMockForm(rowsSpec, extraLooseInputs = []) {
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
  for (const loose of extraLooseInputs) {
    if (loose.name === "sinhvien[]") allSv.push(loose);
    if (loose.name === "diem[]") allD.push(loose);
  }
  return {
    querySelectorAll(sel) {
      if (sel === "tr") return trs;
      if (sel.includes('name="sinhvien[]"')) return allSv;
      if (sel.includes('name="diem[]"')) return allD;
      return [];
    },
  };
}

test("AUD-13 [P1-01]: extractUmsFormRows pairs inside <tr> and rejects all malformed UMS DOM cases", () => {
  const extractUmsFormRows = extractConstFn(coreSrc, "extractUmsFormRows");
  assert.ok(extractUmsFormRows, "Missing extractUmsFormRows helper");

  // 1. Valid normal table (with non-input header row)
  const fValid = makeMockForm([
    { svs: [], ds: [] },
    { svs: ["SV001"], ds: ["8.0"] },
    { svs: ["SV002"], ds: ["0.0"] },
  ]);
  const resValid = extractUmsFormRows(fValid, normMsvKey);
  assert.equal(resValid.ok, true);
  assert.equal(resValid.pairs.length, 2);
  assert.equal(resValid.pairs[0].msv, "SV001");

  // 2. Missing diem[] input in a row
  assert.equal(extractUmsFormRows(makeMockForm([
    { svs: ["SV001"], ds: ["8.0"] },
    { svs: ["SV002"], ds: [] },
  ]), normMsvKey).ok, false);

  // 3. Missing sinhvien[] input in a row
  assert.equal(extractUmsFormRows(makeMockForm([
    { svs: ["SV001"], ds: ["8.0"] },
    { svs: [], ds: ["7.5"] },
  ]), normMsvKey).ok, false);

  // 4. Multiple inputs of same name inside a single <tr>
  assert.equal(extractUmsFormRows(makeMockForm([
    { svs: ["SV001", "SV002"], ds: ["8.0"] },
  ]), normMsvKey).ok, false);

  // 5. Duplicate MSSV inside UMS DOM
  assert.equal(extractUmsFormRows(makeMockForm([
    { svs: ["SV001"], ds: ["8.0"] },
    { svs: [" sv001 "], ds: ["7.0"] },
  ]), normMsvKey).ok, false);

  // 6. Loose input outside <tr>
  assert.equal(extractUmsFormRows(makeMockForm(
    [{ svs: ["SV001"], ds: ["8.0"] }],
    [{ name: "diem[]", value: "9.0" }]
  ), normMsvKey).ok, false);

  // 7. Null form
  assert.equal(extractUmsFormRows(null, normMsvKey).ok, false);
});

// ============================================================================
// AUD-14 [P0-02]: Standardized HTTP/API Response Handling
// ============================================================================
test("AUD-14 [P0-02]: classifyHttpResponse classifies HTTP 200/4xx/5xx/HTML/JSON/Code0/Session accurately", () => {
  const classifyHttpResponse = extractConstFn(coreSrc, "classifyHttpResponse");
  assert.ok(classifyHttpResponse, "Missing classifyHttpResponse helper");

  const mkRes = (status, url = "https://cd.huemed-univ.edu.vn/giangvien/Teaching/MiddleCourseMarkInput/") => ({
    ok: status >= 200 && status < 300,
    status,
    url,
  });

  // 1. Success JSON Code === 1
  const rOk = clone(classifyHttpResponse(mkRes(200), '{"Code":1,"Msg":"OK"}', true));
  assert.equal(rOk.ok, true);
  assert.equal(rOk.kind, "ok");

  // 2. Business error Code === 0 on HTTP 200 (must NOT report success!)
  const rBiz = clone(classifyHttpResponse(mkRes(200), '{"Code":0,"Msg":"Cột điểm đã khóa"}', true));
  assert.equal(rBiz.ok, false);
  assert.equal(rBiz.kind, "business_error");

  // 3. HTTP 400 / 403
  assert.equal(classifyHttpResponse(mkRes(400), '{"Code":0}', true).kind, "http_4xx");
  assert.equal(classifyHttpResponse(mkRes(403), "Forbidden", true).kind, "http_4xx");

  // 4. HTTP 500 / 502 with HTML error page
  const r500 = clone(classifyHttpResponse(mkRes(500), "<html><body>Server Error</body></html>", true));
  assert.equal(r500.ok, false);
  assert.equal(r500.kind, "http_5xx");
  assert.equal(classifyHttpResponse(mkRes(502), "Bad Gateway", true).kind, "http_5xx");

  // 5. HTTP 200 returning HTML error page instead of JSON (must NOT leak HTML or report Excel error)
  const rHtml = clone(classifyHttpResponse(mkRes(200), "<html><body>Secret Token 12345</body></html>", true));
  assert.equal(rHtml.ok, false);
  assert.equal(rHtml.kind, "json_parse_error");
  assert.ok(!rHtml.message.includes("Secret Token"));

  // 6. Invalid JSON
  assert.equal(classifyHttpResponse(mkRes(200), "{broken", true).kind, "json_parse_error");

  // 7. Valid JSON missing Code schema
  assert.equal(classifyHttpResponse(mkRes(200), '{"status":"ok"}', true).kind, "invalid_schema");

  // 8. Session expired redirect
  const rSess = clone(classifyHttpResponse(mkRes(200, "https://cd.huemed-univ.edu.vn/Account/Login"), "<html>Login</html>", true));
  assert.equal(rSess.ok, false);
  assert.equal(rSess.kind, "session_expired");
});

// ============================================================================
// AUD-15 [P0-03]: Safe Partial Retry State Machine
// ============================================================================
test("AUD-15 [P0-03]: createMultiColSaveSession skips succeeded, blocks blind unknown retry, and invalidates on change", () => {
  const createMultiColSaveSession = extractConstFn(coreSrc, "createMultiColSaveSession");
  assert.ok(createMultiColSaveSession, "Missing createMultiColSaveSession helper");

  const sess = createMultiColSaveSession("fp_v1", ["1", "2", "3"]);
  assert.deepEqual(Array.from(sess.getRunnableCols()), ["1", "2", "3"]);

  // KT1 succeeds, KT2 fails, KT3 stays pending
  sess.setState("1", "running");
  sess.setState("1", "succeeded");
  sess.setState("2", "running");
  sess.setState("2", "failed", "HTTP 500");

  assert.equal(sess.getState("1"), "succeeded");
  assert.equal(sess.getState("2"), "failed");
  assert.equal(sess.getState("3"), "pending");

  // Retry must ONLY run KT2 and KT3 — NEVER re-submit KT1!
  assert.deepEqual(Array.from(sess.getRunnableCols()), ["2", "3"]);

  // Timeout after POST -> state becomes "unknown", NOT auto-retried!
  sess.setState("2", "unknown", "Timeout sau khi gửi POST");
  assert.equal(sess.hasUnknown(), true);
  assert.deepEqual(Array.from(sess.getRunnableCols()), ["3"]);

  // Changing file / edited score / column mapping changes fingerprint -> invalidates old session!
  assert.equal(sess.isValidFor("fp_v1"), true);
  assert.equal(sess.isValidFor("fp_v2_new_file"), false);
  assert.equal(sess.isValidFor("fp_v2_edited_score"), false);
  assert.equal(sess.isValidFor("fp_v2_remapped_col"), false);
});

// ============================================================================
// AUD-16, AUD-17, AUD-18: CSRF Contract Doc, Version Sync & Core Regression
// ============================================================================
test("AUD-16 & AUD-18: CSRF contract doc exists (NOT VERIFIED) and versions are synced across repo", () => {
  const csrfDoc = fs.readFileSync(path.join(ROOT, "docs/audit/CSRF-CONTRACT.md"), "utf8");
  assert.ok(csrfDoc.includes("SaveMiddleCoureMarkConfig"));
  assert.ok(csrfDoc.includes("NOT VERIFIED"));

  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const cws = fs.readFileSync(path.join(ROOT, "store-assets/CWS_SUBMISSION_GUIDE.md"), "utf8");

  assert.equal(pkg.version, ver.version.split(".").slice(0, 3).join("."), "package.json SemVer date version must match version.json date prefix");
  assert.ok(readme.includes(ver.file_tag), "README.md must reference current file_tag");
  assert.ok(cws.includes(ver.file_tag), "CWS_SUBMISSION_GUIDE.md must reference current file_tag");

  // Verify SaveMiddleCoureMarkConfig payload was NOT speculatively altered
  assert.ok(coreSrc.includes('SaveMiddleCoureMarkConfig/'));
  assert.equal((coreSrc.match(/__RequestVerificationToken/g) || []).length, 2, "Must not speculatively inject CSRF token into unverified endpoint");
});
