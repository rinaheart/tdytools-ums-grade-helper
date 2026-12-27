import fs from "node:fs";
import path from "node:path";

/**
 * Prepares a clean Chromium persistent profile with Chromium's own privacy/network
 * prediction preferences disabled:
 * - net.network_prediction_options = 2 (NETWORK_PREDICTION_NEVER: disables speculative
 *   LoadingPredictor preconnects before Playwright Fetch.requestPaused)
 * - autofill.* = false (disables Chromium background crowdsourcing queries to
 *   content-autofill.googleapis.com when synthetic forms load)
 * - safebrowsing.enabled = false & spellcheck = false (prevents unrelated browser
 *   telemetry/background fetches during offline audit)
 *
 * NOTE: This does NOT relax or bypass the local loopback deny-all proxy in any way.
 * The deny-all proxy remains active and strictly rejects all HTTP and CONNECT traffic.
 */
export function prepareHardenedProfile(profileDir, { clean = false } = {}) {
  if (clean) {
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
  const defaultDir = path.join(profileDir, "Default");
  fs.mkdirSync(defaultDir, { recursive: true });

  const prefsPath = path.join(defaultDir, "Preferences");
  const existing = fs.existsSync(prefsPath)
    ? JSON.parse(fs.readFileSync(prefsPath, "utf8"))
    : {};

  const hardenedPrefs = {
    ...existing,
    net: {
      ...(existing.net || {}),
      // 2 === chrome_browser_net::NETWORK_PREDICTION_NEVER
      network_prediction_options: 2,
    },
    autofill: {
      ...(existing.autofill || {}),
      enabled: false,
      profile_enabled: false,
      credit_card_enabled: false,
    },
    safebrowsing: {
      ...(existing.safebrowsing || {}),
      enabled: false,
      enhanced: false,
    },
    dns_prefetching: {
      ...(existing.dns_prefetching || {}),
      enabled: false,
    },
    browser: {
      ...(existing.browser || {}),
      enable_spellchecking: false,
    },
  };

  fs.writeFileSync(prefsPath, JSON.stringify(hardenedPrefs, null, 2) + "\n", "utf8");
}

export function buildChromiumLaunchOptions({
  extensionDir,
  proxyServerUrl,
  headlessNew = false,
}) {
  const disabledFeatures = [
    // Preserve Playwright's default network-quieting flags (Chromium keeps only the last --disable-features arg)
    "AvoidUnnecessaryBeforeUnloadCheckSync",
    "DestroyProfileOnBrowserClose",
    "HttpsUpgrades",
    "HttpsFirstBalancedModeAutoEnable",
    "LensOverlay",
    "MediaRouter",
    "PaintHolding",
    "SuppressFullscreenFromUnfocusedView",
    "ThirdPartyStoragePartitioning",
    "AvoidCorsURLLoaderRestartOnRedirect",
    "TcpPortRandomizationWin",
    "OptimizationHints",
    "NetworkTimeServiceQuerying",
    "AimEnabled",
    "PreconnectToSearch",
    "msForceBrowserSignIn",
    "msEdgeUpdateLaunchServicesPreferredVersion",
    // Additional AUD-35A offline-audit hardening flags
    "AutofillServerCommunication",
    "NavigationPredictor",
    "LoadingPreconnect",
    "SpeculationRulesPrefetchProxy",
    "SearchEnginePreconnector",
  ].join(",");

  return {
    headless: headlessNew ? true : false,
    ...(headlessNew ? { channel: "chromium" } : {}),
    proxy: { server: proxyServerUrl },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-domain-reliability",
      "--disable-sync",
      `--disable-features=${disabledFeatures}`,
    ],
  };
}
