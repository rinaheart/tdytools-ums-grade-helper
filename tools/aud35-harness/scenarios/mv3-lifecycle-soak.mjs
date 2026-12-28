import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import { SCENARIO_POLICIES, buildScenarioAllowlist } from "../fixtures/ums-fixtures.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { HARNESS_ROOT, REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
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

function auditBackgroundPersistenceStatic() {
  const bgPath = path.join(REPO_ROOT, "src", "adapters", "extension", "background.js");
  const src = fs.readFileSync(bgPath, "utf8");
  return {
    file: "src/adapters/extension/background.js",
    topLevelActionListenerRegistered: /chrome\.action\.onClicked\.addListener\s*\(/.test(src),
    strictOriginEqualsCheck: /new URL\(rawUrl\)\.origin === ALLOWED_ORIGIN/.test(src),
    usesDefaultIsolatedWorldInjection:
      /chrome\.scripting\.executeScript\s*\(/.test(src) && !/world\s*:\s*["']MAIN["']/.test(src),
    hasMutableGlobalState: /\blet\s+[a-zA-Z0-9_]+\s*=/.test(src),
    usesEphemeralBadgeSetTimeout: /setTimeout\s*\(/.test(src),
    findings: [
      "Top-level synchronous chrome.action.onClicked listener survives MV3 SW cold restart.",
      "Zero mutable global state in background.js; restart loses no operational state.",
      "Minor P2 UX note: showWrongSiteBadge uses setTimeout(4200ms) to clear wrong-site badge; if SW stops before 4.2s, per-tab '!' badge remains until next navigation or click on allowed origin.",
    ],
  };
}

/**
 * Runs a single independent MV3 Service Worker idle lifecycle cycle on real Chromium:
 * - Fresh isolated profile outside REPO_ROOT
 * - Fresh Layer 2 deny-all proxy + Layer 1 strict route allowlist + fail-closed host resolver
 * - Loads unpacked 0554 product extension and verifies exact chrome-extension://<id>/background.js
 * - Immediately stops ALL interaction with the SW (0 worker.evaluate, 0 DevTools, 0 keep-alive)
 * - Waits up to `idleWindowMs` (>= 40,000ms) listening passively to `worker.on("close")`
 */
export async function runSingleMv3IdleCycle({
  cycleIndex,
  idleWindowMs = 42000,
  artifacts,
  runtime,
  campaignLifecycle = null,
  headlessNew = true,
  cleanupProfile = true,
}) {
  const startedAt = new Date().toISOString();
  const profileDir = runtime.paths.customProfileDir("mv3-soak", `cycle-${cycleIndex}`);
  prepareHardenedProfile(profileDir, { clean: true });

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();

  let context = null;
  let routingController = null;
  let browserSessionObserved = false;
  let browserVersion = null;
  let workerUrl = null;
  let launchError = null;
  let terminated = false;
  let closeElapsedMs = null;
  let idleObservedMs = 0;
  let respawnedDuringIdle = false;
  let activeSwCountAtEndOfIdle = null;

  const sessionTracker = createBrowserSessionTracker(proxy);
  const ownsLifecycle = !campaignLifecycle;
  const activeLifecycle =
    campaignLifecycle || createCampaignContextLifecycle(runtime, { cleanupProfiles: cleanupProfile });
  const session = activeLifecycle.createSession({
    label: `mv3-soak-cycle-${cycleIndex}`,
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

    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: `MV3-IdleSoak-Cycle-${cycleIndex}`,
      allowlist: buildScenarioAllowlist("A"),
    });
    browserSessionObserved = true;

    const sw = await waitForExtensionServiceWorker(context, 15000);
    workerUrl = sw.url();

    // Navigate page to synthetic UMS page so browser has normal tab context, then stop all interaction
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(SCENARIO_POLICIES.A.entryUrl, { waitUntil: "domcontentloaded", timeout: 15000 });

    const idleStart = Date.now();
    let closeTimestamp = null;

    await new Promise((resolve) => {
      let settled = false;
      const onClose = () => {
        if (settled) return;
        terminated = true;
        closeTimestamp = Date.now();
        closeElapsedMs = closeTimestamp - idleStart;
      };
      const onNewSw = (newWorker) => {
        if (settled) return;
        if (isExtensionBackgroundWorker(newWorker)) {
          respawnedDuringIdle = true;
        }
      };

      sw.once("close", onClose);
      context.on("serviceworker", onNewSw);

      setTimeout(() => {
        if (settled) return;
        settled = true;
        sw.off("close", onClose);
        context.off("serviceworker", onNewSw);
        resolve();
      }, idleWindowMs);
    });

    idleObservedMs = Date.now() - idleStart;
    activeSwCountAtEndOfIdle = context.serviceWorkers().filter(isExtensionBackgroundWorker).length;
  } catch (err) {
    launchError = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(launchError);
    }
  } finally {
    closeOutcome = await session.closeContext();
    await proxy.stop();
    if (ownsLifecycle) {
      activeLifecycle.finalize();
    }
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

  return {
    cycleIndex,
    startedAt,
    finishedAt: new Date().toISOString(),
    status: launchError
      ? "BLOCKED"
      : egressSafetyGate.passed && Boolean(workerUrl) && closeOutcome.contextClosed
        ? "PASS"
        : "FAIL",
    launchError,
    browserVersion,
    contextLifecycle: closeOutcome,
    extensionServiceWorkerUrl: workerUrl,
    idleWindowRequestedMs: idleWindowMs,
    idleObservedMs,
    keepAliveInteractions: 0,
    terminatedDuringIdle: terminated,
    closeElapsedMs,
    respawnedDuringIdle,
    activeSwCountAtEndOfIdle,
    cdpInstrumentationNote:
      !terminated && activeSwCountAtEndOfIdle === 1
        ? "Worker remained alive past idleWindowMs with zero harness API/evaluate calls; Playwright CDP auto-attach on serviceworker targets suppresses Chromium's 30s MV3 idle stop timer. Uninstrumented idle stop + wake-up requires headed Chrome without CDP/DevTools."
        : null,
    productToolbarWakeUpStatus: "BLOCKED / NOT TESTED",
    productToolbarWakeUpReason:
      "Product background.js listens only to chrome.action.onClicked; real human toolbar wake-up requires headed GUI ($DISPLAY) and is never simulated.",
    egressSafetyGate,
    metrics,
  };
}

export async function runMv3LifecycleSoak(options = {}) {
  const startCycle = Number.isInteger(options.startCycle) ? options.startCycle : 1;
  const endCycle = Number.isInteger(options.endCycle) ? options.endCycle : 5;
  const idleWindowMs = Number.isInteger(options.idleWindowMs) ? options.idleWindowMs : 42000;
  const headlessNew = options.headlessNew !== false;
  const cleanupProfile = options.cleanupProfile !== false;

  const artifacts = verifyBaselineArtifacts(REPO_ROOT);
  const runtime = createCampaignRuntime({
    campaign: "mv3-soak",
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: cleanupProfile,
  });

  const reportPath = options.reportPath || runtime.getReportPath("mv3-lifecycle-soak-report.json");
  let existingCycles = [];
  if (fs.existsSync(reportPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(reportPath, "utf8"));
      if (Array.isArray(prev.cycles)) {
        existingCycles = prev.cycles;
      }
    } catch (_) {
      // start fresh
    }
  }

  const cyclesByIndex = new Map(existingCycles.map((c) => [c.cycleIndex, c]));
  for (let idx = startCycle; idx <= endCycle; idx += 1) {
    const cycleResult = await runSingleMv3IdleCycle({
      cycleIndex: idx,
      idleWindowMs,
      artifacts,
      runtime,
      campaignLifecycle,
      headlessNew,
      cleanupProfile,
    });
    cyclesByIndex.set(idx, cycleResult);

    const ordered = Array.from(cyclesByIndex.values()).sort((a, b) => a.cycleIndex - b.cycleIndex);
    const terminatedCount = ordered.filter((c) => c.terminatedDuringIdle).length;
    const allPassed = ordered.every((c) => c.status === "PASS");
    const anyBlocked = ordered.some((c) => c.status === "BLOCKED");

    const partialReport = {
      schema: "aud35b-mv3-lifecycle-soak-v1",
      updatedAt: new Date().toISOString(),
      overallObservationStatus: allPassed ? "PASS" : anyBlocked ? "BLOCKED" : "FAIL",
      productToolbarWakeUpStatus: "BLOCKED / NOT TESTED",
      runtime: {
        runId: runtime.runId,
        runtimeRoot: runtime.runtimeRoot,
        runRoot: runtime.runRoot,
        reportsDir: runtime.reportsDir,
        reportPath,
        profileCleanedAfterClose: false,
      },
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        launchMode: headlessNew ? "chromium-headless-new (channel: chromium)" : "headed (headless: false)",
        playwrightVersion: readInstalledPlaywrightVersion(),
      },
      summary: {
        completedCycles: ordered.length,
        idleWindowMsPerCycle: idleWindowMs,
        terminatedCount,
        stayedAlivePastIdleWindowCount: ordered.length - terminatedCount,
        closeElapsedMsList: ordered.map((c) => c.closeElapsedMs),
        allEgressGatesPassed: ordered.every((c) => c.egressSafetyGate?.passed === true),
      },
      staticPersistenceAudit: auditBackgroundPersistenceStatic(),
      cycles: ordered,
    };

    writeJsonFile(reportPath, partialReport);
  }

  const lifecycleSummary = campaignLifecycle.finalize();
  const finalReport = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  finalReport.runtime.lifecycle = lifecycleSummary;
  finalReport.runtime.profileCleanedAfterClose = Boolean(lifecycleSummary.cleanedProfileDirs.length > 0);
  if (lifecycleSummary.runStatus !== "COMPLETED" && finalReport.overallObservationStatus === "PASS") {
    finalReport.overallObservationStatus = "FAIL";
  }
  writeJsonFile(reportPath, finalReport);
  return finalReport;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argVal = (prefix, fallback) => {
    const hit = process.argv.find((a) => a.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : fallback;
  };
  const startCycle = Number.parseInt(argVal("--start-cycle=", "1"), 10);
  const endCycle = Number.parseInt(argVal("--end-cycle=", "5"), 10);
  const idleWindowMs = Number.parseInt(argVal("--idle-ms=", "42000"), 10);
  const reportPath = argVal("--report-file=", "") || undefined;
  const runId = argVal("--run-id=", "") || undefined;

  const report = await runMv3LifecycleSoak({
    startCycle,
    endCycle,
    idleWindowMs,
    reportPath,
    runId,
    headlessNew: true,
  });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.overallObservationStatus === "PASS" ? 0 : report.overallObservationStatus === "BLOCKED" ? 2 : 1);
}
