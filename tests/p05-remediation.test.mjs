import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, "src/core/ums-grade-helper.js");
const coreSrc = fs.readFileSync(CORE_PATH, "utf8");

function extractConstFn(src, name, extraGlobals = {}) {
  for (const indent of ["  ", "    ", "      "]) {
    const re = new RegExp(`const ${name} = ((?:async )?\\([\\s\\S]*?\\n${indent}\\});`);
    const m = src.match(re);
    if (m) {
      return vm.runInNewContext(`(${m[1]})`, {
        AbortController,
        setTimeout,
        clearTimeout,
        Promise,
        Error,
        Map,
        Set,
        JSON,
        Math,
        Boolean,
        String,
        Number,
        ...extraGlobals,
      });
    }
  }
  return null;
}

const normMsvKey = (raw) => String(raw || "").trim().split(".")[0].trim().toUpperCase();

function makeMockForm(rowsSpec, extraLooseInputs = []) {
  const allSv = [];
  const allD = [];
  const trs = rowsSpec.map((spec) => {
    const svList = (spec.svs || []).map((val) => ({ name: "sinhvien[]", value: val }));
    const dList = (spec.ds || []).map((d) =>
      typeof d === "string"
        ? { name: "diem[]", value: d, disabled: false, readOnly: false, events: [], dispatchEvent(ev) { this.events.push(ev.type); } }
        : { name: "diem[]", value: d.val ?? "", disabled: Boolean(d.disabled), readOnly: Boolean(d.readOnly), events: [], dispatchEvent(ev) { this.events.push(ev.type); } }
    );
    allSv.push(...svList);
    allD.push(...dList);
    return {
      cells: [{ textContent: "" }, { textContent: spec.svs?.[0] || "" }, { textContent: spec.name || "" }],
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

// ============================================================================
// AUD19-P1-01: Save workflow concurrency, UI lock, and finally recovery
// ============================================================================
test("AUD19-P1-01 [1,2,3,4,12]: saveGuard blocks concurrent saves, mid-flight mapping/onlyEmpty mutations, preserves partial retry, and recovers UI in finally", async () => {
  const createSaveGuard = extractConstFn(coreSrc, "createSaveGuard");
  const createMultiColSaveSession = extractConstFn(coreSrc, "createMultiColSaveSession");
  assert.ok(createSaveGuard, "Missing createSaveGuard helper");
  assert.ok(createMultiColSaveSession, "Missing createMultiColSaveSession helper");

  // Verify core wiring for all UI locks & guards
  assert.ok(coreSrc.includes("if (saveGuard.isSaving()) return;"), "rebuildPreview/handlers must check saveGuard.isSaving()");
  assert.ok(coreSrc.includes("if (!currentPlan || !saveGuard.tryEnter()) return;"), "bSave.onclick must guard with saveGuard.tryEnter()");
  assert.ok(coreSrc.includes("setSaveControlsLocked(true);"), "must lock controls during save");
  assert.ok(coreSrc.includes("setSaveControlsLocked(false);"), "must unlock controls in finally");
  assert.ok(coreSrc.includes('mapBar.querySelectorAll("select").forEach((el) => { el.disabled = locked; });'), "must lock mapBar selects");
  assert.ok(coreSrc.includes("onlyEmptyChk.disabled = locked;"), "must lock onlyEmptyChk");

  // Simulate full concurrency harness mirroring bSave.onclick + rebuildPreview + mapBar + onlyEmptyChk
  const guard = createSaveGuard();
  let session = createMultiColSaveSession("fp_initial", ["1", "2"]);
  let currentPlan = { fingerprint: "fp_initial", activeCols: ["1", "2"], onlyEmpty: false };
  let controlsLocked = false;
  let rebuildCount = 0;
  let saveExecutions = 0;
  let col1Calls = 0;
  let col2Calls = 0;

  const rebuildPreview = () => {
    if (guard.isSaving()) return;
    rebuildCount++;
    currentPlan = { fingerprint: "fp_mutated", activeCols: ["1"], onlyEmpty: true };
    session = createMultiColSaveSession("fp_mutated", ["1"]);
  };

  let releaseCol1;
  const col1Gate = new Promise((r) => { releaseCol1 = r; });

  const runSave = async (shouldFailCol2 = true, shouldThrowUnexpected = false) => {
    if (!guard.tryEnter()) return "blocked_concurrent";
    saveExecutions++;
    controlsLocked = true;
    const snapSession = session;
    const runnable = new Set(snapSession.getRunnableCols());
    try {
      for (const col of currentPlan.activeCols) {
        if (!runnable.has(col)) continue;
        snapSession.setState(col, "running");
        if (col === "1") {
          col1Calls++;
          await col1Gate;
          snapSession.setState("1", "succeeded");
        } else if (col === "2") {
          col2Calls++;
          if (shouldThrowUnexpected) throw new Error("Simulated unexpected mid-workflow crash");
          if (shouldFailCol2) snapSession.setState("2", "failed", "HTTP 500");
          else snapSession.setState("2", "succeeded");
        }
      }
      return "done";
    } finally {
      guard.exit();
      controlsLocked = false;
    }
  };

  // Start save #1 (pauses inside col 1)
  const p1 = runSave(true, false);
  assert.equal(guard.isSaving(), true);
  assert.equal(controlsLocked, true);

  // Scenario 1: Rapid repeated Save clicks while request 1 is running -> must be blocked
  assert.equal(await runSave(true, false), "blocked_concurrent");
  assert.equal(saveExecutions, 1);

  // Scenario 2 & 3: User attempts to change mapping or onlyEmptyChk mid-flight -> rebuildPreview blocked
  rebuildPreview();
  assert.equal(rebuildCount, 0);
  assert.equal(currentPlan.fingerprint, "fp_initial");
  assert.equal(guard.isSaving(), true, "Lock must not release early while col 1 is still running");

  // Release col 1 -> col 1 succeeds, col 2 fails
  releaseCol1();
  assert.equal(await p1, "done");
  assert.equal(guard.isSaving(), false);
  assert.equal(controlsLocked, false);
  assert.equal(session.getState("1"), "succeeded");
  assert.equal(session.getState("2"), "failed");

  // Scenario 4: Retry must NOT re-send col 1 (already succeeded), only col 2
  assert.equal(await runSave(false, false), "done");
  assert.equal(col1Calls, 1, "Col 1 must not be re-sent on retry");
  assert.equal(col2Calls, 2, "Col 2 must be retried");
  assert.equal(session.allSucceeded(), true);

  // Scenario 12: Unexpected error mid-workflow still restores UI & releases guard in finally
  session = createMultiColSaveSession("fp_err", ["2"]);
  currentPlan = { fingerprint: "fp_err", activeCols: ["2"], onlyEmpty: false };
  await assert.rejects(() => runSave(false, true), /Simulated unexpected mid-workflow crash/);
  assert.equal(guard.isSaving(), false, "Guard must be released in finally on unexpected error");
  assert.equal(controlsLocked, false, "UI controls must be unlocked in finally on unexpected error");
});

// ============================================================================
// AUD19-P1-02: Full-lifecycle fetchWithTimeout (headers + res.text()) & scanSingleClass
// ============================================================================
test("AUD19-P1-02 [5,6,7]: fetchWithTimeout covers both response headers and hung body stream, separates timeout vs network_error, and scanSingleClass has zero raw fetch()", async () => {
  const classifyHttpResponse = extractConstFn(coreSrc, "classifyHttpResponse");
  assert.ok(classifyHttpResponse, "Missing classifyHttpResponse");

  // Scenario 7a: Verify scanSingleClass has ZERO raw fetch() calls and uses fetchWithTimeout
  const scanMatch = coreSrc.match(/const scanSingleClass = async[\s\S]*?\n      \};/);
  assert.ok(scanMatch, "Missing scanSingleClass");
  const scanBody = scanMatch[0];
  assert.equal(/\bfetch\(/.test(scanBody), false, "scanSingleClass must not contain raw fetch()");
  assert.equal((scanBody.match(/fetchWithTimeout\(/g) || []).length, 2, "scanSingleClass must use fetchWithTimeout for both requests");

  // Verify entire core has ONLY 1 raw fetch() call (inside fetchWithTimeout itself)
  const rawFetches = coreSrc.match(/(?<!WithTimeout)\bfetch\(/g) || [];
  assert.equal(rawFetches.length, 1, "Core must have only 1 raw fetch() inside fetchWithTimeout");

  // Scenario 5: POST timeout while waiting for response headers
  let headerAborted = false;
  const fetchHeaderHang = extractConstFn(coreSrc, "fetchWithTimeout", {
    classifyHttpResponse,
    fetch: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => {
          headerAborted = true;
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      }),
  });
  await assert.rejects(
    () => fetchHeaderHang("/giangvien/Teaching/MiddleCourseMarkInput/", { method: "POST" }, 40, true),
    (err) => {
      assert.equal(err.kind, "timeout");
      assert.equal(err.isTimeout, true);
      assert.equal(err.isNetworkError, false);
      assert.equal(err.isNetworkOrTimeout, true);
      return true;
    }
  );
  assert.equal(headerAborted, true, "AbortController must abort hung header fetch");

  // Scenario 6: Response headers arrive immediately, but body stream res.text() hangs
  let bodyAborted = false;
  const fetchBodyHang = extractConstFn(coreSrc, "fetchWithTimeout", {
    classifyHttpResponse,
    fetch: (_url, opts) => {
      opts.signal.addEventListener("abort", () => { bodyAborted = true; });
      return Promise.resolve({
        ok: true,
        status: 200,
        url: "/giangvien/Teaching/MiddleCourseMarkInput/",
        text: () => new Promise(() => {}), // hangs forever without resolving
      });
    },
  });
  await assert.rejects(
    () => fetchBodyHang("/giangvien/Teaching/MiddleCourseMarkInput/", { method: "POST" }, 40, true),
    (err) => {
      assert.equal(err.kind, "timeout");
      assert.equal(err.isTimeout, true);
      assert.equal(err.isNetworkOrTimeout, true);
      return true;
    }
  );
  assert.equal(bodyAborted, true, "AbortController must abort hung body stream");

  // Network error (distinct from timeout)
  const fetchNetErr = extractConstFn(coreSrc, "fetchWithTimeout", {
    classifyHttpResponse,
    fetch: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  await assert.rejects(
    () => fetchNetErr("/giangvien/Course/Details/TEST/", {}, 200, false),
    (err) => {
      assert.equal(err.kind, "network_error");
      assert.equal(err.isTimeout, false);
      assert.equal(err.isNetworkError, true);
      assert.equal(err.isNetworkOrTimeout, true);
      return true;
    }
  );

  // Full response classification through fetchWithTimeout (HTTP 4xx, 5xx, JSON parse error, invalid schema, business error, ok)
  const makeFetchReturning = (status, body) =>
    extractConstFn(coreSrc, "fetchWithTimeout", {
      classifyHttpResponse,
      fetch: () => Promise.resolve({ ok: status >= 200 && status < 300, status, url: "/giangvien/Teaching/MiddleCourseMarkInput/", text: () => Promise.resolve(body) }),
    });

  assert.equal((await makeFetchReturning(403, "Forbidden")("/u", {}, 200, true)).chk.kind, "http_4xx");
  assert.equal((await makeFetchReturning(502, "Bad Gateway")("/u", {}, 200, true)).chk.kind, "http_5xx");
  assert.equal((await makeFetchReturning(200, "<html>Error</html>")("/u", {}, 200, true)).chk.kind, "json_parse_error");
  assert.equal((await makeFetchReturning(200, '{"ok":true}')("/u", {}, 200, true)).chk.kind, "invalid_schema");
  assert.equal((await makeFetchReturning(200, '{"Code":0,"Msg":"Locked"}')("/u", {}, 200, true)).chk.kind, "business_error");
  assert.equal((await makeFetchReturning(200, '{"Code":1,"Msg":"OK"}')("/u", {}, 200, true)).chk.kind, "ok");
});

// ============================================================================
// AUD19-P1-03: Duplicate MSSV in UMS DOM, single-col validation, malformed vs valid non-writable rows
// ============================================================================
test("AUD19-P1-03 [8,9,10,11]: buildUmsDomModel & extractUmsFormRows block duplicate DOM MSSV, protect single-col save, and distinguish malformed vs locked/non-student rows", () => {
  const extractUmsFormRows = extractConstFn(coreSrc, "extractUmsFormRows");
  const buildUmsDomModel = extractConstFn(coreSrc, "buildUmsDomModel", { extractUmsFormRows });
  assert.ok(extractUmsFormRows, "Missing extractUmsFormRows");
  assert.ok(buildUmsDomModel, "Missing buildUmsDomModel");

  // Scenario 8: UMS table has two rows with the same MSSV (must NOT overwrite silently or auto-pick)
  const dupForm = makeMockForm([
    { svs: ["SV001"], ds: ["7.0"], name: "Student A" },
    { svs: [" sv001 "], ds: ["8.5"], name: "Student A Dup" },
  ]);
  const dupModel = buildUmsDomModel(dupForm, normMsvKey);
  assert.equal(dupModel.ok, false);
  assert.equal(dupModel.code, "dom_duplicate_msv");
  assert.equal(dupModel.rows.length, 0);
  assert.equal(dupModel.msvMap.size, 0);
  assert.equal(dupModel.duplicates.length, 1);
  assert.equal(dupModel.duplicates[0].msv, "SV001");

  // Scenario 9: Single-column save path wiring checks live DOM via extractUmsFormRows before calling teaching_LuuDiemQTHT
  const singleColBlock = coreSrc.match(/if \(plan\.isSingleCurCol\) \{[\s\S]*?\n          \}\n\n          if \(!saveSession/);
  assert.ok(singleColBlock, "Missing isSingleCurCol block");
  assert.ok(singleColBlock[0].includes("const liveDom = extractUmsFormRows(form, normMsvKey);"), "Single-col save must validate live DOM");
  assert.ok(singleColBlock[0].includes("if (!liveDom.ok)"), "Single-col save must abort on invalid/duplicate DOM");
  const checkPos = singleColBlock[0].indexOf("if (!liveDom.ok)");
  const savePos = singleColBlock[0].indexOf("teaching_LuuDiemQTHT()");
  assert.ok(checkPos > 0 && checkPos < savePos, "DOM validation must run before teaching_LuuDiemQTHT()");

  // Scenario 10: Malformed DOM cases return code === "dom_malformed"
  assert.equal(buildUmsDomModel(makeMockForm([{ svs: ["SV001"], ds: [] }]), normMsvKey).code, "dom_malformed");
  assert.equal(buildUmsDomModel(makeMockForm([{ svs: ["SV001", "SV002"], ds: ["8.0", "9.0"] }]), normMsvKey).code, "dom_malformed");
  assert.equal(
    buildUmsDomModel(makeMockForm([{ svs: ["SV001"], ds: ["8.0"] }], [{ name: "diem[]", value: "9.0" }]), normMsvKey).code,
    "dom_malformed"
  );
  assert.equal(buildUmsDomModel(makeMockForm([{ svs: ["  "], ds: ["8.0"] }]), normMsvKey).code, "dom_malformed");

  // Scenario 11: Valid non-writable (locked/readOnly) row + non-student header/separator rows must NOT fail as dom_malformed
  const mixedValidForm = makeMockForm([
    { svs: [], ds: [], name: "Header Row" },
    { svs: [], ds: [], name: "Separator Row" },
    { svs: ["SV001"], ds: [{ val: "8.0", disabled: true }], name: "Locked Student" },
    { svs: ["SV002"], ds: [{ val: "7.5", readOnly: true }], name: "ReadOnly Student" },
    { svs: ["SV003"], ds: [{ val: "", disabled: false }], name: "Writable Student" },
  ]);
  const validModel = buildUmsDomModel(mixedValidForm, normMsvKey);
  assert.equal(validModel.ok, true);
  assert.equal(validModel.code, "ok");
  assert.equal(validModel.rows.length, 3);
  assert.equal(validModel.msvMap.get("SV001").locked, true);
  assert.equal(validModel.msvMap.get("SV002").locked, true);
  assert.equal(validModel.msvMap.get("SV003").locked, false);
});
