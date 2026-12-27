import { runPhase1Verification } from "./scenarios/phase1-probe.mjs";
import { runPhase2Interactive } from "./scenarios/phase2-runner.mjs";

function parseArgs(argv) {
  const opts = {
    mode: "phase1",
    scenario: "A",
    headlessNew: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--mode=")) {
      opts.mode = arg.slice("--mode=".length).trim().toLowerCase();
    } else if (arg.startsWith("--scenario=")) {
      opts.scenario = arg.slice("--scenario=".length).trim().toUpperCase();
    } else if (arg === "--headless-new") {
      opts.headlessNew = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    }
  }
  return opts;
}

function printUsage() {
  console.log(`AUD-35A Isolated Playwright Harness (TdyTools v2026.12.27.0554)

Usage:
  node run.mjs --mode=phase1 [--headless-new]
      Runs automated Phase 1 checks (default: headless: false):
      - Verifies baseline 0554 artifact SHA-256 hashes
      - Runs loopback deny-all proxy HTTP & CONNECT self-probe
      - Verifies Playwright Chromium context.route() synthetic HTTPS fulfillment & zero CONNECT
      - Runs negative route probe (https://blocked.invalid/ -> ABORT)
      - Keeps all Phase 2 manual checks marked NOT TESTED
      Pass --headless-new only on Linux environments without $DISPLAY/XServer.

  node run.mjs --mode=phase2 --scenario=A|B|C|D
      Launches headed Playwright Chromium (headless: false) with unpacked 0554 extension,
      local deny-all proxy, and strict GET-only synthetic fixtures. Keeps browser open for
      real human toolbar clicks and read-only Phase 2 inspection (0-POST policy active).
`);
}

const opts = parseArgs(process.argv.slice(2));

if (opts.help) {
  printUsage();
  process.exit(0);
}

if (opts.mode === "phase1") {
  const report = await runPhase1Verification({ headlessNew: opts.headlessNew });
  console.log(JSON.stringify(report, null, 2));
  if (report.overallPhase1Status === "PASS") {
    process.exit(0);
  }
  if (report.overallPhase1Status === "PARTIAL") {
    // Proxy self-probe passed, browser launch blocked by environment (e.g. missing DISPLAY)
    process.exit(2);
  }
  process.exit(1);
} else if (opts.mode === "phase2") {
  await runPhase2Interactive(opts.scenario);
  process.exit(0);
} else {
  console.error(`Unknown mode: ${opts.mode}`);
  printUsage();
  process.exit(1);
}
