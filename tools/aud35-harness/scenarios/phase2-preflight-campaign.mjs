import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import {
  NEGATIVE_PROBE_URL,
  SCENARIO_POLICIES,
  SYNTHETIC_CLASS_PRIMARY,
  SYNTHETIC_CLASS_SECONDARY,
  SYNTHETIC_STUDENTS,
  SYNTHETIC_UMS_ORIGIN,
  buildScenarioAllowlist,
} from "../fixtures/ums-fixtures.mjs";
import { writeSyntheticXlsxFixture } from "../fixtures/xlsx-builder.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import {
  attachStrictRouteIsolation,
  buildEgressBreakdown,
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

function isExtensionBackgroundWorker(worker) {
  const url = worker?.url?.() || "";
  return url.startsWith("chrome-extension://") && url.endsWith("/background.js");
}

async function waitForExtensionServiceWorker(context, timeoutMs = 15000) {
  const existing = context.serviceWorkers().find(isExtensionBackgroundWorker);
  if (existing) return existing;

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      context.off("serviceworker", onSw);
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for MV3 extension Service Worker`));
    }, timeoutMs);

    function onSw(worker) {
      if (isExtensionBackgroundWorker(worker)) {
        clearTimeout(timer);
        context.off("serviceworker", onSw);
        resolve(worker);
      }
    }
    context.on("serviceworker", onSw);
  });
}

async function runSingleScenarioPreflight({ scenarioId, artifacts, runtime, campaignLifecycle, headlessNew }) {
  const policy = SCENARIO_POLICIES[scenarioId];
  const profileDir = runtime.paths.phase2ScenarioProfileDir(scenarioId);
  prepareHardenedProfile(profileDir, { clean: true });

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();

  const consoleErrors = [];
  const pageErrors = [];
  let context = null;
  let routingController = null;
  let browserSessionObserved = false;
  let browserVersion = null;
  let workerUrl = null;
  let launchError = null;
  let postDetected = false;

  const checks = {
    browserLaunched: false,
    extensionSwRegistered: false,
    entryNavigationFulfilled200: false,
    cspHeaderMatchesPolicy: false,
    expectedDomStructureValid: false,
    readOnlyAllowlistedSubfetchesOk: false,
    negativeProbeAborted: false,
    zeroConsoleErrors: false,
    zeroPageErrors: false,
    zeroProxyHits: false,
    egressSafetyGatePassed: false,
  };

  let entryDetails = null;
  let subfetchResults = [];
  let negativeProbeDetails = null;

  const sessionTracker = createBrowserSessionTracker(proxy);
  const session = campaignLifecycle.createSession({
    label: `phase2-preflight-${scenarioId}`,
    profileDir,
    sessionTracker,
  });
  let closeOutcome = null;

  try {
    const launchOpts = buildChromiumLaunchOptions({
      extensionDir: artifacts.extensionDir,
      proxyServerUrl: proxyAddr.serverUrl,
      headlessNew,
    });
    launchOpts.args = [...launchOpts.args, `--host-resolver-rules=${FAIL_CLOSED_HOST_RESOLVER_RULE}`];

    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(profileDir, launchOpts);
    session.attachContext(context);
    browserVersion = context.browser()?.version() || "unknown";
    checks.browserLaunched = true;

    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: `Phase2-Preflight-Scenario-${scenarioId}`,
      allowlist: buildScenarioAllowlist(scenarioId),
      onPostDetected: () => {
        postDetected = true;
      },
    });
    browserSessionObserved = true;

    const sw = await waitForExtensionServiceWorker(context, 15000);
    workerUrl = sw.url();
    checks.extensionSwRegistered = Boolean(workerUrl);

    const page = context.pages()[0] || (await context.newPage());
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err?.message || String(err));
    });

    // 1. Navigate to scenario entry URL
    const res = await page.goto(policy.entryUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
    const headers = res ? res.headers() : {};
    const observedCsp = headers["content-security-policy"] || "";
    const fixtureHeader = headers["x-aud35-fixture"] || "";
    const title = await page.title();

    checks.entryNavigationFulfilled200 =
      res?.status() === 200 && fixtureHeader === `scenario-${scenarioId}-in-memory`;
    checks.cspHeaderMatchesPolicy = observedCsp === policy.csp;

    // 2. Inspect expected synthetic DOM structure
    if (scenarioId === "D") {
      const formCount = await page.locator("#formDiemQTHT").count();
      const heading = await page.locator("h1").textContent();
      checks.expectedDomStructureValid =
        formCount === 0 &&
        title.includes("AUD-35A Wrong-Origin Fixture") &&
        String(heading || "").includes("Wrong-Origin Blank Fixture");
      entryDetails = { httpStatus: res?.status() ?? null, title, observedCsp, formCount };
      // Scenario D intentionally has only 1 allowlisted URL
      checks.readOnlyAllowlistedSubfetchesOk = true;
    } else if (scenarioId === "C") {
      const semesterCount = await page.locator("#divThietLapHocKy").count();
      const tableCount = await page.locator("table.table-bordered").count();
      const classLinks = await page.locator('a[href*="/giangvien/Course/Details/"]').count();
      checks.expectedDomStructureValid =
        semesterCount === 1 && tableCount === 1 && classLinks === 2 && title.includes("CourseList");
      entryDetails = { httpStatus: res?.status() ?? null, title, observedCsp, semesterCount, tableCount, classLinks };
    } else {
      const formCount = await page.locator("#formDiemQTHT").count();
      const semesterCount = await page.locator("#divThietLapHocKy").count();
      const inputDiemCount = await page.locator(".input-diem").count();
      const tableCount = await page.locator("table.table-bordered").count();
      checks.expectedDomStructureValid =
        formCount === 1 &&
        semesterCount === 1 &&
        inputDiemCount === SYNTHETIC_STUDENTS.length &&
        tableCount === 1;
      entryDetails = {
        httpStatus: res?.status() ?? null,
        title,
        observedCsp,
        formCount,
        semesterCount,
        inputDiemCount,
        tableCount,
      };
    }

    // 3. Read-only GET sub-fetch verification for UMS scenarios (A/B/C) — 0 POST
    if (scenarioId !== "D") {
      const readOnlyUrls = [
        `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/CourseList`,
        `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMark/${SYNTHETIC_CLASS_PRIMARY}/`,
        `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMark/${SYNTHETIC_CLASS_SECONDARY}/`,
        `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/?col=1`,
        `${SYNTHETIC_UMS_ORIGIN}/giangvien/Teaching/MiddleCourseMarkInput/${SYNTHETIC_CLASS_PRIMARY}/?col=2`,
      ];
      subfetchResults = await page.evaluate(async (urls) => {
        const out = [];
        for (const u of urls) {
          const r = await fetch(u, { method: "GET", credentials: "same-origin" });
          const text = await r.text();
          out.push({
            url: u,
            status: r.status,
            fixtureHeader: r.headers.get("x-aud35-fixture"),
            bytes: text.length,
          });
        }
        return out;
      }, readOnlyUrls);

      checks.readOnlyAllowlistedSubfetchesOk =
        subfetchResults.length === readOnlyUrls.length &&
        subfetchResults.every(
          (r) => r.status === 200 && r.fixtureHeader === `scenario-${scenarioId}-in-memory` && r.bytes > 100
        );
    }

    // 4. Negative route probe (unlisted HTTPS origin MUST be aborted by Layer 1)
    let negError = null;
    try {
      await page.goto(NEGATIVE_PROBE_URL, { waitUntil: "domcontentloaded", timeout: 10000 });
    } catch (err) {
      negError = err?.message || String(err);
    }
    const abortedInLog = routingController
      .getRouteLog()
      .some((e) => e.url === NEGATIVE_PROBE_URL && e.decision === "ABORTED");
    checks.negativeProbeAborted = Boolean(negError) && abortedInLog;
    negativeProbeDetails = { url: NEGATIVE_PROBE_URL, aborted: Boolean(negError), abortedInLog, error: negError };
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

  checks.zeroConsoleErrors = consoleErrors.length === 0;
  checks.zeroPageErrors = pageErrors.length === 0;
  checks.zeroProxyHits =
    metrics.proxyDeniedHttpCount.status === "OBSERVED" &&
    metrics.proxyDeniedHttpCount.value === 0 &&
    metrics.proxyDeniedConnectCount.status === "OBSERVED" &&
    metrics.proxyDeniedConnectCount.value === 0;
  checks.egressSafetyGatePassed = egressSafetyGate.passed && !postDetected;

  const allPreflightChecksPassed =
    !launchError && closeOutcome.contextClosed && Object.values(checks).every(Boolean);

  return {
    scenarioId,
    policyName: policy.name,
    entryUrl: policy.entryUrl,
    expectedCsp: policy.csp,
    preflightStatus: launchError ? "BLOCKED" : allPreflightChecksPassed ? "PASS" : "FAIL",
    actualToolbarClickStatus: "BLOCKED",
    actualToolbarClickReason:
      "Headless container lacks X11/Wayland $DISPLAY; real human chrome.action.onClicked toolbar click is NOT TESTED and never simulated.",
    domParser3166Status: "NOT TESTED (0-POST policy)",
    launchError,
    browserVersion,
    extensionServiceWorkerUrl: workerUrl,
    contextLifecycle: closeOutcome,
    checks,
    entryDetails,
    subfetchCount: subfetchResults.length,
    negativeProbeDetails,
    consoleErrors,
    pageErrors,
    egressSafetyGate,
    egressBreakdown: buildEgressBreakdown(metrics),
    metrics,
  };
}

export async function runPhase2PreflightCampaign(options = {}) {
  const headlessNew = options.headlessNew !== false;
  const cleanupProfile = options.cleanupProfile !== false;
  const scenarioIds = Array.isArray(options.scenarios) ? options.scenarios : ["A", "B", "C", "D"];
  const startedAt = new Date().toISOString();

  const artifacts = verifyBaselineArtifacts(REPO_ROOT);
  const runtime = createCampaignRuntime({
    campaign: "phase2-preflight",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });

  // Verify synthetic XLSX fixture generation strictly outside REPO_ROOT
  const xlsxPath = runtime.getFixturePath("synthetic-aud35-read-only.xlsx");
  const xlsxMeta = writeSyntheticXlsxFixture(xlsxPath);
  const xlsxMagic = fs.readFileSync(xlsxPath).subarray(0, 4).toString("hex");
  const xlsxFixtureValid = xlsxMagic === "504b0304" && xlsxMeta.bytes > 500;

  const scenarios = {};
  for (const id of scenarioIds) {
    scenarios[id] = await runSingleScenarioPreflight({
      scenarioId: id,
      artifacts,
      runtime,
      campaignLifecycle,
      headlessNew,
    });
  }
  const lifecycleSummary = campaignLifecycle.finalize();

  const allPassed =
    lifecycleSummary.runStatus === "COMPLETED" &&
    xlsxFixtureValid &&
    Object.values(scenarios).every((s) => s.preflightStatus === "PASS");
  const anyBlocked = Object.values(scenarios).some((s) => s.preflightStatus === "BLOCKED");
  const overallPreflightStatus = allPassed ? "PASS" : anyBlocked ? "BLOCKED" : "FAIL";

  const reportPath = runtime.getReportPath("phase2-preflight-campaign-report.json");
  const report = {
    schema: "aud35b-phase2-preflight-v1",
    startedAt,
    finishedAt: new Date().toISOString(),
    overallPreflightStatus,
    actualHumanToolbarClickStatus: "BLOCKED",
    actualHumanToolbarClickReason:
      "Automated headless-new preflight verifies browser launch, unpacked 0554 extension load, SW registration, CSP/fixture routing, sub-fetches, and zero egress across A/B/C/D; real chrome.action.onClicked toolbar execution requires headed GUI ($DISPLAY).",
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      fixturesDir: runtime.fixturesDir,
      reportPath,
      profileCleanedAfterClose: Boolean(lifecycleSummary.cleanedProfileDirs.length > 0),
      lifecycle: lifecycleSummary,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      display: process.env.DISPLAY || null,
      launchMode: headlessNew ? "chromium-headless-new (channel: chromium)" : "headed (headless: false)",
      playwrightVersion: readInstalledPlaywrightVersion(),
    },
    baselineArtifacts: artifacts,
    syntheticXlsxFixture: {
      path: xlsxPath,
      bytes: xlsxMeta.bytes,
      zipMagicHex: xlsxMagic,
      valid: xlsxFixtureValid,
    },
    scenarios,
  };

  writeJsonFile(reportPath, report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await runPhase2PreflightCampaign({ headlessNew: true });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.overallPreflightStatus === "PASS" ? 0 : report.overallPreflightStatus === "BLOCKED" ? 2 : 1);
}
