import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const aud33Path = path.join(ROOT, "docs/audit/AUD-33-REPORT.md");
const aud34Path = path.join(ROOT, "docs/audit/AUD-34-REPORT.md");
const corePath = path.join(ROOT, "src/core/ums-grade-helper.js");
const manifestPath = path.join(ROOT, "src/adapters/extension/manifest.template.json");
const bgPath = path.join(ROOT, "src/adapters/extension/background.js");
const versionPath = path.join(ROOT, "version.json");

test("AUD-34.1: AUD-33-REPORT disambiguates CI Run #10 (78/78, AUD-32C) vs CI Run #11 (81/81, AUD-33) via Addendum while preserving history", () => {
  const aud33 = fs.readFileSync(aud33Path, "utf8");
  assert.ok(aud33.includes("52062172842"), "Must retain historical CI Run #10 ID");
  assert.ok(aud33.includes("7f81d22c53645f86b04b8fa8675ac5616e0d5796"), "Must retain AUD-32C baseline commit");
  assert.ok(aud33.includes("52088824482"), "Must record AUD-33 CI Run #11 ID");
  assert.ok(aud33.includes("82470d06c94a18162bc524409419ae7c7f5ea6a7"), "Must record AUD-33 commit hash");
  assert.ok(aud33.includes("AUD-34.1"), "Must include AUD-34.1 Addendum section");
  assert.ok(aud33.includes("78/78") && aud33.includes("81/81"), "Must distinguish 78/78 (Run #10) from 81/81 (Run #11)");
});

test("AUD-34.6: mkSemesterSwitcher submit line is intact on immutable 0554 baseline and HTMLFormElement.prototype guard preserves submitter semantics", () => {
  const coreSrc = fs.readFileSync(corePath, "utf8");
  assert.ok(
    coreSrc.includes("f.requestSubmit ? f.requestSubmit(sb || undefined) : f.submit();"),
    "Expected baseline line in mkSemesterSwitcher on immutable v2026.12.27.0554"
  );

  // Unit verification of DOM clobbering vs prototype call semantics
  let protoSubmitted = false;
  let protoSubmitter = null;
  const fakeProto = {
    requestSubmit(submitter) {
      protoSubmitted = true;
      protoSubmitter = submitter ?? null;
    },
    submit() {
      protoSubmitted = true;
    },
  };
  const clobberedForm = Object.create(fakeProto);
  clobberedForm.requestSubmit = { tagName: "INPUT", name: "requestSubmit" };
  clobberedForm.submit = { tagName: "INPUT", name: "submit" };
  const submitBtn = { id: "sb-demo" };

  assert.throws(
    () => (clobberedForm.requestSubmit ? clobberedForm.requestSubmit(submitBtn) : clobberedForm.submit()),
    TypeError,
    "Clobbered control named requestSubmit must trigger TypeError on direct property call"
  );

  fakeProto.requestSubmit.call(clobberedForm, submitBtn);
  assert.equal(protoSubmitted, true);
  assert.equal(protoSubmitter, submitBtn);
});

test("AUD-34.7: MV3 security invariants and v2026.12.27.0554 version metadata remain unchanged", () => {
  const version = JSON.parse(fs.readFileSync(versionPath, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const bgSrc = fs.readFileSync(bgPath, "utf8");
  const coreSrc = fs.readFileSync(corePath, "utf8");

  assert.equal(version.version, "2026.12.27.554");
  assert.equal(version.version_name, "2026.12.27.0554");
  assert.equal(version.file_tag, "v2026.12.27.0554");
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
  assert.ok(!/world\s*:\s*["']MAIN["']/.test(bgSrc));
  assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(/.test(bgSrc));
  assert.ok(!/\beval\s*\(|\bnew\s+Function\s*\(/.test(coreSrc));
  assert.ok(!/trustedTypes\.createPolicy/i.test(coreSrc));
});

test("AUD-34 Report: preserves NOT TESTED for full Chrome MV3 E2E, NOT VERIFIED for Trusted Types remediation & P0-04 Live POST, and NO-GO for write/LTS gates", () => {
  const aud34 = fs.readFileSync(aud34Path, "utf8");

  assert.ok(aud34.includes("82470d06c94a18162bc524409419ae7c7f5ea6a7"), "Report must cite AUD-33 baseline commit");
  assert.ok(aud34.includes("52088824482"), "Report must cite CI Run #11");
  assert.ok(aud34.includes("0781ebab0e7c68cf1cf41408c242a2d819bad1c2e3478ee24479b67a0ffd7465"), "Report must cite Bookmarklet SHA-256");
  assert.ok(aud34.includes("36796bce58a0afabb4c461478fc82e28bccc830a0e02d184bc882a3bd280b189"), "Report must cite Extension ZIP SHA-256");

  // Strict honesty invariants: full Chrome MV3 E2E must remain NOT TESTED in headless-shell-only container
  assert.ok(aud34.includes("| AUD-34.2 |"), "Missing AUD-34.2 row");
  assert.ok(aud34.includes("| AUD-34.3 |"), "Missing AUD-34.3 row");
  assert.ok(aud34.includes("NOT TESTED"), "Full Chrome MV3 E2E must be marked NOT TESTED");
  assert.ok(aud34.includes("NOT VERIFIED"), "Trusted Types remediation & P0-04 Live POST must remain NOT VERIFIED");
  assert.ok(aud34.includes("NO-GO"), "Write gates and Bookmarklet LTS must remain NO-GO");
  assert.ok(!/AUD-34\.3[^\n]*\|\s*\*\*PASS\*\*/.test(aud34), "AUD-34.3 must never be marked PASS without full Chrome");
});
