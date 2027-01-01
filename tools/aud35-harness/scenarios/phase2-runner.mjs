import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import { SCENARIO_POLICIES, buildScenarioAllowlist } from "../fixtures/ums-fixtures.mjs";
import { writeSyntheticXlsxFixture } from "../fixtures/xlsx-builder.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { REPO_ROOT, createCampaignRuntime } from "../runtime-paths.mjs";
import {
  INSTRUMENTATION_BOUNDARIES,
  attachStrictRouteIsolation,
  buildEgressBreakdown,
  buildTelemetryMetrics,
  classifyNonSyntheticResponses,
  createBrowserSessionTracker,
  evaluateEgressSafetyGate,
} from "./routing.mjs";
import { createCampaignContextLifecycle } from "./session-lifecycle.mjs";

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

/**
 * Interactive Phase 2 headed runner.
 *
 * Launches Playwright bundled Chromium with:
 * - headless: false (real toolbar click by human user)
 * - local loopback deny-all proxy (Layer 2)
 * - context.route("**\/*") explicit GET allowlist (Layer 1, 0-POST policy)
 * - baseline v2026.12.27.0554 unpacked extension from root dist/extension
 *
 * Keeps browser open until the user closes the window or presses Ctrl+C.
 * NEVER triggers synthetic toolbar clicks or internal extension handlers.
 * Uses the exact same telemetry schema as phase1-probe.mjs.
 */
export async function runPhase2Interactive(scenarioIdRaw, options = {}) {
  const scenarioId = String(scenarioIdRaw || "A").toUpperCase();
  const policy = SCENARIO_POLICIES[scenarioId];
  if (!policy) {
    throw new Error(`Invalid scenario "${scenarioIdRaw}". Expected A, B, C, or D.`);
  }

  const artifacts = verifyBaselineArtifacts(REPO_ROOT);
  const runtime = createCampaignRuntime({
    campaign: `phase2-${scenarioId.toLowerCase()}`,
    runtimeDir: options.runtimeDir,
    runId: options.runId,
  });
  const profileDir = runtime.paths.phase2ScenarioProfileDir(scenarioId);
  prepareHardenedProfile(profileDir, { clean: false });

  // Generate synthetic read-only XLSX file in external runtime fixtures dir (never inside repo)
  const xlsxFixturePath = runtime.getFixturePath("synthetic-aud35-read-only.xlsx");
  const xlsxMeta = writeSyntheticXlsxFixture(xlsxFixturePath);

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();

  const consoleEvents = [];
  const pageErrors = [];
  let postDetected = false;
  let browserLaunchError = null;
  let browserSessionObserved = false;
  let routingController = null;
  let context = null;
  const observedServiceWorkerUrls = new Set();

  console.log(`\n=== AUD-35A Phase 2 Interactive Runner — ${policy.name} ===`);
  console.log(`Extension unpacked : ${artifacts.extensionDir}`);
  console.log(`Extension ZIP SHA  : ${artifacts.zipSha}`);
  console.log(`Deny-all proxy     : ${proxyAddr.serverUrl} (loopback only, 0 upstream)`);
  console.log(`Entry URL          : ${policy.entryUrl}`);
  console.log(`CSP Header         : ${policy.csp}`);
  console.log(`Synthetic XLSX     : ${xlsxMeta.outPath} (${xlsxMeta.bytes} bytes, read-only)`);
  console.log(`0-POST Policy      : ACTIVE — Do NOT click Save; any POST is aborted immediately.\n`);

  const sessionTracker = createBrowserSessionTracker(proxy);
  const campaignLifecycle = createCampaignContextLifecycle(runtime, {
    cleanupProfiles: false,
  });
  const session = campaignLifecycle.createSession({
    label: `phase2-${scenarioId}`,
    profileDir,
    sessionTracker,
  });
  let lifecycleSummary = null;

  try {
    sessionTracker.markStart();
    context = await chromium.launchPersistentContext(
      profileDir,
      buildChromiumLaunchOptions({
        extensionDir: artifacts.extensionDir,
        proxyServerUrl: proxyAddr.serverUrl,
        headlessNew: false,
      })
    );
    session.attachContext(context);

    for (const sw of context.serviceWorkers()) {
      observedServiceWorkerUrls.add(sw.url());
    }
    context.on("serviceworker", (sw) => {
      observedServiceWorkerUrls.add(sw.url());
    });

    routingController = await attachStrictRouteIsolation(context, {
      scenarioLabel: `Phase2-Scenario-${scenarioId}`,
      allowlist: buildScenarioAllowlist(scenarioId),
      onPostDetected: (entry) => {
        postDetected = true;
        console.error(`\n[ALERT] POST ATTEMPT BLOCKED & DETECTED: ${entry.url}\n`);
      },
    });
    browserSessionObserved = true;

    const page = context.pages()[0] || (await context.newPage());
    page.on("console", (msg) => {
      const evt = {
        timestamp: new Date().toISOString(),
        type: msg.type(),
        text: msg.text(),
      };
      consoleEvents.push(evt);
      if (msg.type() === "error" || msg.type() === "warning") {
        console.log(`[console.${msg.type()}] ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => {
      const evt = {
        timestamp: new Date().toISOString(),
        name: err?.name || "Error",
        message: err?.message || String(err),
      };
      pageErrors.push(evt);
      console.log(`[pageerror] ${evt.name}: ${evt.message}`);
    });

    await page.goto(policy.entryUrl, { waitUntil: "domcontentloaded" });

    console.log("Browser is open and waiting for manual Phase 2 toolbar click & read-only inspection.");
    console.log("Close the browser window or press Ctrl+C in this terminal when finished to save session logs.\n");

    await new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };
      context.once("close", finish);
      process.once("SIGINT", async () => {
        await session.closeContext();
        finish();
      });
      process.once("SIGTERM", async () => {
        await session.closeContext();
        finish();
      });
    });
  } catch (err) {
    browserLaunchError = err?.message || String(err);
    if (!context) {
      session.markNoContextCreated(browserLaunchError);
    }
    console.error(`[Phase 2] Browser launch/session error: ${browserLaunchError}`);
  } finally {
    await session.closeContext({
      beforeClose: (ctx) => {
        for (const sw of ctx.serviceWorkers()) {
          observedServiceWorkerUrls.add(sw.url());
        }
      },
    });
    await proxy.stop();
    lifecycleSummary = campaignLifecycle.finalize();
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
  const egressBreakdown = buildEgressBreakdown(metrics);
  const observedEvents = routingController ? routingController.getObservedEvents() : null;
  const proxyHttpLog = proxy.getHttpLog();
  const proxyConnectLog = proxy.getConnectLog();
  const classifiedResponses = observedEvents
    ? classifyNonSyntheticResponses({
        nonSyntheticResponses: observedEvents.nonSyntheticResponses,
        proxyHttpLog,
        proxyHasForwardingCodePath: proxySnapshot.hasForwardingCodePath,
      })
    : null;

  const sessionReportPath = runtime.getReportPath(`phase2-scenario-${scenarioId}-report.json`);
  const sessionReport = {
    schema: "aud35a-phase2-session-v6",
    scenario: scenarioId,
    policy,
    runtime: {
      runId: runtime.runId,
      runtimeRoot: runtime.runtimeRoot,
      runRoot: runtime.runRoot,
      reportsDir: runtime.reportsDir,
      fixturesDir: runtime.fixturesDir,
      profileDir,
      reportPath: sessionReportPath,
      lifecycle: lifecycleSummary,
    },
    finishedAt: new Date().toISOString(),
    browserLaunchError,
    observedServiceWorkersInContext: browserSessionObserved ? observedServiceWorkerUrls.size : null,
    observedServiceWorkerUrls: Array.from(observedServiceWorkerUrls),
    postDetected,
    networkIsolation: {
      proxyAddress: proxyAddr.serverUrl,
      proxyRuntimeSnapshot: proxySnapshot,
      proxyForwardingCodePath: proxySnapshot.hasForwardingCodePath,
      instrumentationScope: INSTRUMENTATION_BOUNDARIES,
      egressSafetyGate,
      egressBreakdown,
      metrics,
      observedContextEventCounts: observedEvents
        ? {
            requests: observedEvents.requests.length,
            pageRequests: observedEvents.pageRequests.length,
            serviceWorkerRequests: observedEvents.serviceWorkerRequests.length,
            unknownInitiatorRequests: observedEvents.unknownInitiatorRequests.length,
            syntheticResponses: observedEvents.syntheticResponses.length,
            proxyGeneratedDenialResponses: classifiedResponses.proxyGeneratedDenialResponses.length,
            ambiguousProxyResponses: classifiedResponses.ambiguousProxyResponses.length,
            remoteNonProductionResponsesAllStatuses: classifiedResponses.remoteNonProductionResponses.length,
            remoteProductionResponsesAllStatuses: classifiedResponses.remoteProductionResponses.length,
            remoteSuccessfulNonProductionResponses2xx: classifiedResponses.remoteSuccessfulNonProduction2xx.length,
            remoteSuccessfulProductionResponses2xx: classifiedResponses.remoteSuccessfulProduction2xx.length,
            failedRequests: observedEvents.failedRequests.length,
          }
        : null,
    },
    routeLog: routingController ? routingController.getRouteLog() : [],
    proxyHttpLog,
    proxyConnectLog,
    consoleEvents,
    pageErrors,
  };

  writeJsonFile(sessionReportPath, sessionReport);
  console.log(`Saved Phase 2 session logs to: ${sessionReportPath}`);
  return sessionReport;
}
