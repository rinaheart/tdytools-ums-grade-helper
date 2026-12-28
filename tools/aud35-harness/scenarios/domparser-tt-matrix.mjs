import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import {
  SCENARIO_POLICIES,
  SYNTHETIC_CLASS_PRIMARY,
  SYNTHETIC_UMS_ORIGIN,
  buildScenarioAllowlist,
} from "../fixtures/ums-fixtures.mjs";
import { writeSyntheticXlsxFixture } from "../fixtures/xlsx-builder.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import {
  attachStrictRouteIsolation,
  buildTelemetryMetrics,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

const FAIL_CLOSED_HOST_RESOLVER_RULE = "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function readInstalledPlaywrightVersion() {
  const pkgPath = path.join(HARNESS_ROOT, "node_modules", "playwright", "package.json");
  if (fs.existsSync(pkgPath)) {
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
  }
  return "unknown";
}

/**
 * Minimal ZIP entry extractor for our synthetic read-only XLSX fixture (supports Stored 0 & Deflate 8).
 */
function extractZipTextEntries(zipBuf) {
  const entries = {};
  let offset = 0;
  while (offset + 30 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compression = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const rawData = zipBuf.subarray(dataStart, dataStart + compSize);
    const inflated = compression === 8 ? zlib.inflateRawSync(rawData) : rawData;
    entries[name] = inflated.toString("utf8");
    offset = dataStart + compSize;
  }
  return entries;
}

/**
 * Creates a strictly test-only MV3 probe extension in the external runtime directory
 * (NEVER inside REPO_ROOT; NEVER creates a Trusted Types default policy).
 * Measures empirical DOMParser behavior inside an Extension Isolated World under page CSPs A/B/C.
 */
function createIsolatedWorldProbeExtension(extDir) {
  fs.mkdirSync(extDir, { recursive: true });
  const manifest = {
    manifest_version: 3,
    name: "AUD35B Test-Only DOMParser Isolated World Probe",
    version: "0.0.1",
    content_scripts: [
      {
        matches: ["https://cd.huemed-univ.edu.vn/*"],
        js: ["probe-content.js"],
        run_at: "document_idle",
        world: "ISOLATED",
      },
    ],
  };

  const contentScript = `(() => {
  function runIsolatedParseTests() {
    const sampleXml = '<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="AUD35" sheetId="1"/></sheets></workbook>';
    const sampleHtml = '<div id="iso-root"><table class="table-bordered"><tr><td>26AUD0001</td></tr></table><img src="https://subresource-leak-iso.invalid/px.png" /></div>';

    function attemptRaw(input, mime) {
      try {
        const doc = new DOMParser().parseFromString(input, mime);
        const parseErr = doc.querySelector("parsererror");
        return {
          ok: !parseErr,
          errorName: null,
          errorMessage: null,
          hasParserError: Boolean(parseErr),
          rootTag: doc.documentElement ? doc.documentElement.tagName : null,
        };
      } catch (err) {
        return {
          ok: false,
          errorName: err && err.name ? err.name : "Error",
          errorMessage: err && err.message ? err.message : String(err),
          hasParserError: false,
          rootTag: null,
        };
      }
    }

    function attemptNamedPolicyHtml(input) {
      if (typeof window.trustedTypes === "undefined" || !window.trustedTypes.createPolicy) {
        return { supported: false, ok: false, errorName: "Unsupported", errorMessage: "trustedTypes API unavailable" };
      }
      try {
        // Strictly named test-only policy (NEVER 'default')
        const policy = window.trustedTypes.createPolicy("aud35b-iso-test-policy", {
          createHTML: (s) => String(s),
        });
        const trusted = policy.createHTML(input);
        const doc = new DOMParser().parseFromString(trusted, "text/html");
        return {
          supported: true,
          ok: Boolean(doc.querySelector("#iso-root")),
          errorName: null,
          errorMessage: null,
        };
      } catch (err) {
        return {
          supported: true,
          ok: false,
          errorName: err && err.name ? err.name : "Error",
          errorMessage: err && err.message ? err.message : String(err),
        };
      }
    }

    const result = {
      world: "EXTENSION_ISOLATED_WORLD",
      trustedTypesGlobalPresent: typeof window.trustedTypes !== "undefined",
      rawXml_applicationXml: attemptRaw(sampleXml, "application/xml"),
      rawHtml_textHtml: attemptRaw(sampleHtml, "text/html"),
      namedTestPolicyHtml_textHtml: attemptNamedPolicyHtml(sampleHtml),
    };

    const el = document.createElement("script");
    el.type = "application/json";
    el.id = "aud35b-isolated-world-result";
    el.textContent = JSON.stringify(result);
    document.documentElement.appendChild(el);
  }

  runIsolatedParseTests();
})();
`;

  fs.writeFileSync(path.join(extDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(extDir, "probe-content.js"), contentScript, "utf8");
  return extDir;
}

async function runScenarioMatrix({ scenarioId, xlsxEntries, probeExtDir, runtime, campaignLifecycle, headlessNew }) {
  const policy = SCENARIO_POLICIES[scenarioId];
  const profileDir = runtime.paths.customProfileDir("domparser-tt", scenarioId);
  prepareHardenedProfile(profileDir, { clean: true });

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();

  let context = null;
  let routingController = null;
  let browserSessionObserved = false;
  let browserVersion = null;
  let launchError = null;
  let mainWorldMatrix = null;
  let isolatedWorldMatrix = null;
  let domClobberingResult = null;
  const cspViolations = [];

  const sessionTracker = createBrowserSessionTracker(proxy);
  const session = campaignLifecycle.createSession({
    label: `domparser-tt-${scenarioId}`,
    profileDir,
    sessionTracker,
  });
  let closeOutcome = null;

  try {
    const launchOpts = buildChromiumLaunchOptions({
      extensionDir: probeExtDir,
      proxyServerUrl: proxyAddr.serverUrl,
      headlessNew,
    });
    launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];

    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);
    browserVersion = context.browser()?.version() || "unknown";

    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: `DOMParser-TT-Scenario-${scenarioId}`,
      allowlist: buildScenarioAllowlist(scenarioId),
    });
    browserSessionObserved = true;

    const page = context.pages()[0] || (await context.newPage());
    const targetUrl = `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/`;
    const res = await page.goto(targetUrl, { waitUntil: "load", timeout: 15000 });
    const observedCsp = res?.headers?.()["content-security-policy"] || "";

    // Wait briefly for test-only isolated world content script to write its JSON marker
    await page.waitForSelector("#aud35b-isolated-world-result", { state: "attached", timeout: 8000 });
    const isoJson = await page.locator("#aud35b-isolated-world-result").textContent();
    isolatedWorldMatrix = JSON.parse(isoJson);

    // Fetch synthetic MiddleCourseMark & MarkInput HTML in-memory via Layer 1 allowlist
    const markHtmlUrl = `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMark/${SYNTHETIC_CLASS_PRIMARY}/`;
    const col2HtmlUrl = `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/?col=2`;

    const evalResult = await page.evaluate(
      async ({ xlsxEntriesIn, markHtmlUrlIn, col2HtmlUrlIn, runClobbering }) => {
        const violations = [];
        document.addEventListener("securitypolicyviolation", (e) => {
          violations.push({
            violatedDirective: e.violatedDirective,
            effectiveDirective: e.effectiveDirective,
            blockedURI: e.blockedURI,
            sample: e.sample ? String(e.sample).slice(0, 80) : "",
          });
        });

        function classifyError(err) {
          if (!err) return "NONE";
          const msg = String(err.message || err);
          if (err.name === "TypeError" && /TrustedHTML|Trusted Types/i.test(msg)) {
            return "TRUSTED_TYPES_TYPE_ERROR";
          }
          if (err.name === "TypeError" && /enum|SupportedType|not a valid/i.test(msg)) {
            return "INVALID_MIME_TYPE_ERROR";
          }
          return `${err.name || "Error"}`;
        }

        function tryParse(input, mime) {
          try {
            const doc = new DOMParser().parseFromString(input, mime);
            const parserErr = doc.querySelector("parsererror");
            return {
              ok: !parserErr,
              errorClass: parserErr ? "XML_PARSERERROR" : "NONE",
              errorName: null,
              errorMessage: parserErr ? parserErr.textContent.slice(0, 120) : null,
              rootTag: doc.documentElement ? doc.documentElement.tagName : null,
              doc,
            };
          } catch (err) {
            return {
              ok: false,
              errorClass: classifyError(err),
              errorName: err?.name || "Error",
              errorMessage: err?.message || String(err),
              rootTag: null,
              doc: null,
            };
          }
        }

        function stripDoc(r) {
          const { doc, ...rest } = r;
          return rest;
        }

        // Named test-only policy (NEVER 'default')
        let namedPolicy = null;
        let namedPolicyCreation = { supported: typeof window.trustedTypes !== "undefined", created: false, errorClass: "NONE", errorMessage: null };
        if (typeof window.trustedTypes !== "undefined" && window.trustedTypes.createPolicy) {
          try {
            namedPolicy = window.trustedTypes.createPolicy("aud35b-main-test-policy", {
              createHTML: (s) => String(s),
            });
            namedPolicyCreation.created = true;
          } catch (err) {
            namedPolicyCreation.errorClass = classifyError(err);
            namedPolicyCreation.errorMessage = err?.message || String(err);
          }
        }

        // === F2: Call site 1170 (application/xml — XLSX XML parsing) ===
        const checkXmlSafe = (xml) => !/<!DOCTYPE|<!ENTITY/i.test(String(xml || ""));
        const workbookXml = xlsxEntriesIn["xl/workbook.xml"] || "";
        const sheet1Xml = xlsxEntriesIn["xl/worksheets/sheet1.xml"] || "";
        const sharedStringsXml = xlsxEntriesIn["xl/sharedStrings.xml"] || "";
        const bomXml = "\uFEFF" + workbookXml;
        const malformedXml = "<workbook><sheets><sheet name='broken'></workbook>";
        const dtdXml = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "https://xxe-leak.invalid/secret">]><r>&xxe;</r>';

        const wbRes = tryParse(workbookXml, "application/xml");
        const shRes = tryParse(sheet1Xml, "application/xml");
        const ssRes = tryParse(sharedStringsXml, "application/xml");
        const bomRes = tryParse(bomXml, "application/xml");
        const malXmlRes = tryParse(malformedXml, "application/xml");
        const invalidMimeRes = tryParse(workbookXml, "application/invalid-aud35");

        const callSite1170 = {
          mime: "application/xml",
          workbookXmlRaw: {
            ...stripDoc(wbRes),
            sheetCount: wbRes.doc ? wbRes.doc.getElementsByTagName("sheet").length : null,
          },
          sheet1XmlRaw: {
            ...stripDoc(shRes),
            rowCount: shRes.doc ? shRes.doc.getElementsByTagName("row").length : null,
          },
          sharedStringsXmlRaw: {
            ...stripDoc(ssRes),
            siCount: ssRes.doc ? ssRes.doc.getElementsByTagName("si").length : null,
          },
          utf8BomXmlRaw: stripDoc(bomRes),
          malformedXmlParserError: stripDoc(malXmlRes),
          dtdEntityPrecheckRejected: checkXmlSafe(dtdXml) === false,
          invalidMimeError: stripDoc(invalidMimeRes),
          namedPolicyTrustedHtmlWithXml: namedPolicy
            ? stripDoc(tryParse(namedPolicy.createHTML(workbookXml), "application/xml"))
            : { skipped: true, reason: namedPolicyCreation.errorMessage || "policy unavailable" },
        };

        // === F3: Call site 1408 (text/html — scanSingleClass) ===
        const markHtml = await (await fetch(markHtmlUrlIn)).text();
        const markHtmlWithImgLeak = markHtml.replace("</body>", '<img src="https://inert-parse-1408.invalid/leak.png" /></body>');
        const markMissingTable = "<!doctype html><html><body><div>No table here</div></body></html>";
        const markClobbered = '<!doctype html><html><body><form id="f"><input name="requestSubmit" /><input name="submit" /></form></body></html>';
        const markMalformed = "<!doctype html><html><body><table><tr><td>unclosed";

        const cs1408Raw = tryParse(markHtmlWithImgLeak, "text/html");
        const cs1408Trusted = namedPolicy
          ? tryParse(namedPolicy.createHTML(markHtmlWithImgLeak), "text/html")
          : null;
        const cs1408Missing = tryParse(
          namedPolicy ? namedPolicy.createHTML(markMissingTable) : markMissingTable,
          "text/html"
        );
        const cs1408Clobbered = tryParse(
          namedPolicy ? namedPolicy.createHTML(markClobbered) : markClobbered,
          "text/html"
        );
        const cs1408Malformed = tryParse(
          namedPolicy ? namedPolicy.createHTML(markMalformed) : markMalformed,
          "text/html"
        );

        const callSite1408 = {
          mime: "text/html",
          rawString: {
            ...stripDoc(cs1408Raw),
            weightInputsFound: cs1408Raw.doc ? cs1408Raw.doc.querySelectorAll('input[name^="hsDiemKT"]').length : null,
            rowsFound: cs1408Raw.doc ? cs1408Raw.doc.querySelectorAll("table.table-bordered tbody tr").length : null,
          },
          namedTestPolicyTrustedHTML: cs1408Trusted
            ? {
                ...stripDoc(cs1408Trusted),
                weightInputsFound: cs1408Trusted.doc ? cs1408Trusted.doc.querySelectorAll('input[name^="hsDiemKT"]').length : null,
                rowsFound: cs1408Trusted.doc ? cs1408Trusted.doc.querySelectorAll("table.table-bordered tbody tr").length : null,
              }
            : { skipped: true, reason: namedPolicyCreation.errorMessage || "policy unavailable" },
          missingTableGracefulZero: {
            ...stripDoc(cs1408Missing),
            tablesFound: cs1408Missing.doc ? cs1408Missing.doc.querySelectorAll("table.table-bordered").length : null,
          },
          clobberingControlsParsed: stripDoc(cs1408Clobbered),
          malformedHtmlRecoveredByParser: stripDoc(cs1408Malformed),
        };

        // === F4: Call site 2479 (text/html — prefetchColumn) ===
        const col2Html = await (await fetch(col2HtmlUrlIn)).text();
        const col2WithImgLeak = col2Html.replace("</body>", '<img src="https://inert-parse-2479.invalid/leak.png" /></body>');
        const col2Empty = "";

        const cs2479Raw = tryParse(col2WithImgLeak, "text/html");
        const cs2479Trusted = namedPolicy
          ? tryParse(namedPolicy.createHTML(col2WithImgLeak), "text/html")
          : null;
        const cs2479Empty = tryParse(namedPolicy ? namedPolicy.createHTML(col2Empty) : col2Empty, "text/html");

        const callSite2479 = {
          mime: "text/html",
          rawString: {
            ...stripDoc(cs2479Raw),
            studentInputsFound: cs2479Raw.doc ? cs2479Raw.doc.querySelectorAll('input[name="sinhvien[]"]').length : null,
            scoreInputsFound: cs2479Raw.doc ? cs2479Raw.doc.querySelectorAll(".input-diem").length : null,
          },
          namedTestPolicyTrustedHTML: cs2479Trusted
            ? {
                ...stripDoc(cs2479Trusted),
                studentInputsFound: cs2479Trusted.doc ? cs2479Trusted.doc.querySelectorAll('input[name="sinhvien[]"]').length : null,
                scoreInputsFound: cs2479Trusted.doc ? cs2479Trusted.doc.querySelectorAll(".input-diem").length : null,
              }
            : { skipped: true, reason: namedPolicyCreation.errorMessage || "policy unavailable" },
          emptyHtml: stripDoc(cs2479Empty),
        };

        // === I1: DOM Clobbering Reproduction for src/core/ums-grade-helper.js:461 (0 POST!) ===
        let clobbering = null;
        if (runClobbering) {
          function testClobberCase({ clobberAttr, clobberValue, attachToDom = true }) {
            const form = document.createElement("form");
            form.method = "GET";
            form.action = "#aud35b-clobber-noop";
            const evil = document.createElement("input");
            evil.type = "hidden";
            evil.setAttribute(clobberAttr, clobberValue);
            form.appendChild(evil);

            const submitBtn = document.createElement("button");
            submitBtn.type = "submit";
            submitBtn.name = "btnApply";
            submitBtn.value = "1";
            form.appendChild(submitBtn);

            let nativeSubmitEventFired = false;
            let receivedSubmitterMatches = false;
            form.addEventListener("submit", (e) => {
              e.preventDefault(); // Strictly 0 navigation / 0 POST
              nativeSubmitEventFired = true;
              receivedSubmitterMatches = e.submitter === submitBtn;
            });

            if (attachToDom) {
              document.body.appendChild(form);
            }

            // 1. Reproduce baseline line 461 expression: f.requestSubmit ? f.requestSubmit(sb || undefined) : f.submit()
            let baselineError = null;
            try {
              form.requestSubmit ? form.requestSubmit(submitBtn || undefined) : form.submit();
            } catch (err) {
              baselineError = `${err?.name || "Error"}: ${err?.message || String(err)}`;
            }
            const baselineFiredSubmit = nativeSubmitEventFired;

            // Reset counters and test safe prototype mitigation
            nativeSubmitEventFired = false;
            receivedSubmitterMatches = false;
            let prototypeError = null;
            try {
              const protoReqSubmit = HTMLFormElement.prototype.requestSubmit;
              if (typeof protoReqSubmit === "function") {
                protoReqSubmit.call(form, submitBtn);
              } else {
                HTMLFormElement.prototype.submit.call(form);
              }
            } catch (err) {
              prototypeError = `${err?.name || "Error"}: ${err?.message || String(err)}`;
            }

            if (attachToDom) {
              form.remove();
            }

            return {
              clobberAttr,
              clobberValue,
              ownPropertyTypeofRequestSubmit: typeof form.requestSubmit,
              ownPropertyTypeofSubmit: typeof form.submit,
              baselineLine461Error: baselineError,
              baselineFiredSubmit,
              prototypeMitigationError: prototypeError,
              prototypeFiredSubmitEvent: nativeSubmitEventFired,
              prototypePreservedSubmitter: receivedSubmitterMatches,
            };
          }

          // Invalid submitter test (button not associated with form)
          let invalidSubmitterError = null;
          {
            const f = document.createElement("form");
            const detachedBtn = document.createElement("button");
            detachedBtn.type = "submit";
            document.body.appendChild(f);
            try {
              HTMLFormElement.prototype.requestSubmit.call(f, detachedBtn);
            } catch (err) {
              invalidSubmitterError = `${err?.name || "Error"}: ${err?.message || String(err)}`;
            }
            f.remove();
          }

          clobbering = {
            scope: "Real Chromium DOM clobbering reproduction with e.preventDefault() (0 POST)",
            cases: [
              testClobberCase({ clobberAttr: "name", clobberValue: "requestSubmit" }),
              testClobberCase({ clobberAttr: "id", clobberValue: "requestSubmit" }),
              testClobberCase({ clobberAttr: "name", clobberValue: "submit" }),
              testClobberCase({ clobberAttr: "id", clobberValue: "submit" }),
            ],
            detachedInvalidSubmitterError: invalidSubmitterError,
          };
        }

        // Small tick for securitypolicyviolation events to settle
        await new Promise((r) => setTimeout(r, 50));

        return {
          world: "PAGE_MAIN_WORLD",
          namedPolicyCreation,
          callSite1170,
          callSite1408,
          callSite2479,
          callSite3166: "NOT TESTED — 0-POST policy",
          violations,
          clobbering,
        };
      },
      {
        xlsxEntriesIn: xlsxEntries,
        markHtmlUrlIn: markHtmlUrl,
        col2HtmlUrlIn: col2HtmlUrl,
        runClobbering: scenarioId === "A",
      }
    );

    mainWorldMatrix = {
      observedCsp,
      namedPolicyCreation: evalResult.namedPolicyCreation,
      callSite1170: evalResult.callSite1170,
      callSite1408: evalResult.callSite1408,
      callSite2479: evalResult.callSite2479,
      callSite3166: evalResult.callSite3166,
    };
    cspViolations.push(...evalResult.violations);
    domClobberingResult = evalResult.clobbering;
  } catch (err) {
    launchError = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(launchError);
    }
  } finally {
    closeOutcome = await session.closeContext();
    await proxy.stop();
  }

  const browserSession = sessionTracker.getEvidence();
  const proxySnapshot = proxy.getRuntimeSnapshot();
  const metrics = buildTelemetryMetrics({
    routingController,
    proxy,
    browserSessionObserved,
    browserSession,
  });
  const egressSafetyGate = evaluateEgressSafetyGate(metrics, {
    proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
    proxy,
    browserSession,
  });

  // Verify zero subresource leak attempts from DOMParser inert HTML/XML parsing
  const routeLog = routingController ? routingController.getRouteLog() : [];
  const inertSubresourceLeakAttempts = routeLog.filter(
    (e) =>
      e.url.includes("inert-parse-") ||
      e.url.includes("subresource-leak") ||
      e.url.includes("xxe-leak")
  );

  return {
    scenarioId,
    policyName: policy.name,
    expectedCsp: policy.csp,
    status: launchError
      ? "BLOCKED"
      : egressSafetyGate.passed && inertSubresourceLeakAttempts.length === 0 && closeOutcome.contextClosed
        ? "PASS"
        : "FAIL",
    launchError,
    browserVersion,
    contextLifecycle: closeOutcome,
    inertSubresourceLeakAttemptCount: inertSubresourceLeakAttempts.length,
    cspViolationCount: cspViolations.length,
    cspViolations,
    mainWorldMatrix,
    isolatedWorldMatrix,
    domClobberingResult,
    egressSafetyGate,
    metrics,
  };
}

export async function runDomParserAndTrustedTypesMatrix(options = {}) {
  const headlessNew = options.headlessNew !== false;
  const cleanupProfile = options.cleanupProfile !== false;
  const startedAt = new Date().toISOString();

  const runtime = createCampaignRuntime({
    campaign: "domparser-tt-matrix",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });

  // Generate & unpack synthetic XLSX XML entries strictly outside REPO_ROOT
  const xlsxPath = runtime.getFixturePath("domparser-matrix-read-only.xlsx");
  const xlsxMeta = writeSyntheticXlsxFixture(xlsxPath);
  const xlsxEntries = extractZipTextEntries(fs.readFileSync(xlsxPath));

  // Generate temporary test-only isolated world probe extension outside REPO_ROOT
  const probeExtDir = runtime.getFixturePath("tt-isolated-world-probe-ext");
  createIsolatedWorldProbeExtension(probeExtDir);

  const scenarios = {};
  for (const id of ["A", "B", "C"]) {
    scenarios[id] = await runScenarioMatrix({
      scenarioId: id,
      xlsxEntries,
      probeExtDir,
      runtime,
      campaignLifecycle,
      headlessNew,
    });
  }
  const lifecycleSummary = campaignLifecycle.finalize();

  const allPassed =
    lifecycleSummary.runStatus === "COMPLETED" &&
    Object.values(scenarios).every((s) => s.status === "PASS");
  const anyBlocked = Object.values(scenarios).some((s) => s.status === "BLOCKED");
  const overallStatus = allPassed ? "PASS" : anyBlocked ? "BLOCKED" : "FAIL";

  const reportPath = runtime.getReportPath("domparser-trusted-types-matrix-report.json");
  const report = {
    schema: "aud35b-domparser-tt-matrix-v1",
    startedAt,
    finishedAt: new Date().toISOString(),
    overallStatus,
    evidenceNotice:
      "Real Playwright Chromium runtime matrix using synthetic UMS HTML/XLSX fixtures and a separate test-only isolated-world MV3 probe extension. Does NOT modify 0554 product code and NEVER creates a Trusted Types default policy. Call site 3166 remains NOT TESTED (0-POST policy).",
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      reportPath,
      profileCleanedAfterClose: Boolean(lifecycleSummary.cleanedProfileDirs.length > 0),
      lifecycle: lifecycleSummary,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      launchMode: headlessNew ? "chromium-headless-new (channel: chromium)" : "headed (headless: false)",
      playwrightVersion: readInstalledPlaywrightVersion(),
    },
    syntheticXlsxEntriesLoaded: Object.keys(xlsxEntries),
    syntheticXlsxBytes: xlsxMeta.bytes,
    callSite3166Policy: "NOT TESTED — 0-POST policy",
    scenarios,
  };

  writeJsonFile(reportPath, report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await runDomParserAndTrustedTypesMatrix({ headlessNew: true });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.overallStatus === "PASS" ? 0 : report.overallStatus === "BLOCKED" ? 2 : 1);
}
