import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createDenyAllProxy } from "../proxy/deny-all-proxy.mjs";
import { SCENARIO_POLICIES, buildScenarioAllowlist } from "../fixtures/ums-fixtures.mjs";
import { writeSyntheticXlsxFixture } from "../fixtures/xlsx-builder.mjs";
import { verifyBaselineArtifacts } from "./artifact-check.mjs";
import { buildChromiumLaunchOptions, prepareHardenedProfile } from "./browser-config.mjs";
import { attachStrictRouteIsolation } from "./routing.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(HARNESS_ROOT, "..", "..");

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
 */
export async function runPhase2Interactive(scenarioIdRaw) {
  const scenarioId = String(scenarioIdRaw || "A").toUpperCase();
  const policy = SCENARIO_POLICIES[scenarioId];
  if (!policy) {
    throw new Error(`Invalid scenario "${scenarioIdRaw}". Expected A, B, C, or D.`);
  }

  const artifacts = verifyBaselineArtifacts(REPO_ROOT);
  const reportsDir = path.join(HARNESS_ROOT, "reports");
  const profileDir = path.join(HARNESS_ROOT, ".profile", `phase2-scenario-${scenarioId}`);
  fs.mkdirSync(reportsDir, { recursive: true });
  prepareHardenedProfile(profileDir, { clean: false });

  // Generate synthetic read-only XLSX file in ignored reports/ folder for Phase 2 manual drag-and-drop
  const xlsxFixturePath = path.join(reportsDir, "synthetic-aud35-read-only.xlsx");
  const xlsxMeta = writeSyntheticXlsxFixture(xlsxFixturePath);

  const proxy = createDenyAllProxy();
  const proxyAddr = await proxy.start();

  const consoleEvents = [];
  const pageErrors = [];
  let postDetected = false;

  console.log(`\n=== AUD-35A Phase 2 Interactive Runner — ${policy.name} ===`);
  console.log(`Extension unpacked : ${artifacts.extensionDir}`);
  console.log(`Extension ZIP SHA  : ${artifacts.zipSha}`);
  console.log(`Deny-all proxy     : ${proxyAddr.serverUrl} (loopback only, 0 upstream)`);
  console.log(`Entry URL          : ${policy.entryUrl}`);
  console.log(`CSP Header         : ${policy.csp}`);
  console.log(`Synthetic XLSX     : ${xlsxMeta.outPath} (${xlsxMeta.bytes} bytes, read-only)`);
  console.log(`0-POST Policy      : ACTIVE — Do NOT click Save; any POST is aborted immediately.\n`);

  const context = await chromium.launchPersistentContext(
    profileDir,
    buildChromiumLaunchOptions({
      extensionDir: artifacts.extensionDir,
      proxyServerUrl: proxyAddr.serverUrl,
      headlessNew: false,
    })
  );

  const routingController = await attachStrictRouteIsolation(context, {
    scenarioLabel: `Phase2-Scenario-${scenarioId}`,
    allowlist: buildScenarioAllowlist(scenarioId),
    onPostDetected: (entry) => {
      postDetected = true;
      console.error(`\n[ALERT] POST ATTEMPT BLOCKED & DETECTED: ${entry.url}\n`);
    },
  });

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
      await context.close().catch(() => {});
      finish();
    });
    process.once("SIGTERM", async () => {
      await context.close().catch(() => {});
      finish();
    });
  });

  await proxy.stop();

  const sessionReportPath = path.join(reportsDir, `phase2-scenario-${scenarioId}-report.json`);
  const sessionReport = {
    schema: "aud35a-phase2-session-v1",
    scenario: scenarioId,
    policy,
    finishedAt: new Date().toISOString(),
    postDetected,
    routeSummary: routingController.getSummary(),
    routeLog: routingController.getRouteLog(),
    proxyHttpLog: proxy.getHttpLog(),
    proxyConnectLog: proxy.getConnectLog(),
    consoleEvents,
    pageErrors,
  };

  writeJsonFile(sessionReportPath, sessionReport);
  console.log(`Saved Phase 2 session logs to: ${path.relative(REPO_ROOT, sessionReportPath)}`);
  return sessionReport;
}
