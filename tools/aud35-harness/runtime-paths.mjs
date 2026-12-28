import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HARNESS_ROOT = path.resolve(__dirname);
export const REPO_ROOT = path.resolve(HARNESS_ROOT, "..", "..");

function resolveConfinementPath(targetPath, maxHops = 40) {
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new Error("AUD35 runtime directory path must be a non-empty string.");
  }
  if (targetPath.includes("\0")) {
    throw new Error("Refusing AUD35 runtime path containing null byte.");
  }

  let cur = path.resolve(targetPath);
  const tail = [];

  while (true) {
    let stat;
    try {
      stat = fs.lstatSync(cur);
    } catch (err) {
      if (err && err.code === "ENOENT") {
        const parent = path.dirname(cur);
        if (parent === cur) {
          return path.resolve(cur, ...tail);
        }
        tail.unshift(path.basename(cur));
        cur = parent;
        continue;
      }
      throw new Error(`Unable to inspect AUD35 runtime path "${cur}": ${err?.message || String(err)}`);
    }

    if (stat.isSymbolicLink()) {
      if (maxHops <= 0) {
        throw new Error(`Refusing AUD35 runtime path due to symlink loop or excessive indirection: "${targetPath}"`);
      }
      let nextBase;
      try {
        nextBase = fs.realpathSync(cur);
      } catch (err) {
        if (err && err.code === "ENOENT") {
          // Dangling symlink: resolve its link target lexically relative to the symlink's directory
          const linkTarget = fs.readlinkSync(cur);
          if (linkTarget.includes("\0")) {
            throw new Error(`Refusing AUD35 symlink target containing null byte: "${cur}"`);
          }
          nextBase = path.resolve(path.dirname(cur), linkTarget);
        } else if (err && err.code === "ELOOP") {
          throw new Error(`Refusing AUD35 runtime path due to symlink loop: "${cur}"`);
        } else {
          throw new Error(`Unable to resolve symlink "${cur}": ${err?.message || String(err)}`);
        }
      }
      const nextFull = tail.length > 0 ? path.join(nextBase, ...tail) : nextBase;
      return resolveConfinementPath(nextFull, maxHops - 1);
    }

    const realBase = fs.realpathSync(cur);
    return tail.length > 0 ? path.resolve(realBase, ...tail) : realBase;
  }
}

/**
 * Verifies that `candidatePath` is strictly OUTSIDE `repoRoot`.
 * Throws an explicit error if the path equals or resides inside the repository tree,
 * including multi-level non-existent paths through symlinks or dangling symlinks.
 * Never silently falls back to legacy `.profile/` or `reports/` directories.
 */
export function assertPathOutsideRepo(candidatePath, repoRoot = REPO_ROOT) {
  if (typeof candidatePath !== "string" || !candidatePath.trim()) {
    throw new Error("AUD35 runtime directory path must be a non-empty string.");
  }
  if (candidatePath.includes("\0")) {
    throw new Error("Refusing AUD35 runtime path containing null byte.");
  }
  const normalizedRepo = resolveConfinementPath(repoRoot);
  const normalizedCandidate = resolveConfinementPath(candidatePath);
  const rel = path.relative(normalizedRepo, normalizedCandidate);
  const isInsideOrSame = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (isInsideOrSame) {
    throw new Error(
      `Refusing AUD35 runtime path inside repository tree: "${normalizedCandidate}" (repo root: "${normalizedRepo}"). ` +
        `Set AUD35_RUNTIME_DIR to a directory outside the repository or unset it to use os.tmpdir().`
    );
  }
  return normalizedCandidate;
}

/**
 * Resolves the external runtime root directory.
 * Defaults to `<os.tmpdir()>/tdytools-aud35-runtime`.
 * Honors `options.runtimeDir` or `process.env.AUD35_RUNTIME_DIR` after verifying it lies outside REPO_ROOT.
 */
export function resolveRuntimeRoot(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const envDir = options.runtimeDir ?? process.env.AUD35_RUNTIME_DIR;
  const rawRoot =
    typeof envDir === "string" && envDir.trim()
      ? path.resolve(envDir.trim())
      : path.join(os.tmpdir(), "tdytools-aud35-runtime");

  return assertPathOutsideRepo(rawRoot, repoRoot);
}

export function generateRunId(prefix = "run") {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "").replace("T", "T").slice(0, 15) + "Z";
  const rand = crypto.randomBytes(4).toString("hex");
  const safePrefix = String(prefix || "run").replace(/[^a-zA-Z0-9_-]/g, "-");
  return `${safePrefix}-${stamp}-${rand}`;
}

/**
 * Creates an isolated per-campaign runtime workspace strictly outside the repository.
 * Every campaign gets a unique `runId`, isolated profile subdirectories, and separate reports/fixtures.
 */
export function createCampaignRuntime(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const runtimeRoot = resolveRuntimeRoot({
    repoRoot,
    runtimeDir: options.runtimeDir,
  });
  const runId = options.runId || generateRunId(options.campaign || "aud35");
  const runRoot = assertPathOutsideRepo(path.join(runtimeRoot, "runs", runId), repoRoot);

  const profilesRoot = path.join(runRoot, "profiles");
  const reportsDir = path.join(runRoot, "reports");
  const fixturesDir = path.join(runRoot, "fixtures");
  const tracesDir = path.join(runRoot, "traces");

  fs.mkdirSync(profilesRoot, { recursive: true });
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.mkdirSync(fixturesDir, { recursive: true });

  const getProfileDir = (...segments) => {
    const target = assertPathOutsideRepo(path.join(profilesRoot, ...segments), repoRoot);
    fs.mkdirSync(target, { recursive: true });
    return target;
  };

  const getReportPath = (fileName) => {
    const target = assertPathOutsideRepo(path.join(reportsDir, fileName), repoRoot);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  };

  const getFixturePath = (fileName) => {
    const target = assertPathOutsideRepo(path.join(fixturesDir, fileName), repoRoot);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  };

  const getTracePath = (fileName) => {
    fs.mkdirSync(tracesDir, { recursive: true });
    const target = assertPathOutsideRepo(path.join(tracesDir, fileName), repoRoot);
    return target;
  };

  /**
   * Removes ONLY a closed browser profile directory inside `profilesRoot`.
   * Refuses symbolic links and never deletes `reportsDir`, `fixturesDir`, or `tracesDir`.
   */
  const cleanupProfileDir = (profileDir) => {
    if (!profileDir) return false;
    const rawResolved = path.resolve(profileDir);
    if (rawResolved.includes("\0")) {
      throw new Error("Refusing to cleanup profile path containing null byte.");
    }
    try {
      const lstat = fs.lstatSync(rawResolved);
      if (lstat.isSymbolicLink()) {
        throw new Error(`Refusing to cleanup symbolic link profile path: ${rawResolved}`);
      }
    } catch (err) {
      if (!err || err.code !== "ENOENT") {
        throw err;
      }
    }

    const normalizedProfilesRoot = resolveConfinementPath(profilesRoot);
    const normalized = assertPathOutsideRepo(rawResolved, repoRoot);
    const rel = path.relative(normalizedProfilesRoot, normalized);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Refusing to cleanup directory outside campaign profilesRoot: ${normalized}`);
    }
    fs.rmSync(normalized, { recursive: true, force: true });
    return true;
  };

  return {
    runId,
    runtimeRoot,
    runRoot,
    profilesRoot,
    reportsDir,
    fixturesDir,
    tracesDir,
    paths: {
      phase1ProfileDir: () => getProfileDir("phase1"),
      phase2ScenarioProfileDir: (scenarioId) => getProfileDir("phase2", String(scenarioId || "A").toUpperCase()),
      swCanaryProbeAProfileDir: () => getProfileDir("sw-canary", "probe-a"),
      swCanaryProbeBProfileDir: () => getProfileDir("sw-canary", "probe-b"),
      customProfileDir: (...segments) => getProfileDir(...segments),
    },
    getProfileDir,
    getReportPath,
    getFixturePath,
    getTracePath,
    cleanupProfileDir,
  };
}

/**
 * Safely removes only Chromium `profiles/` subdirectories under `<runtimeRoot>/runs/<runId>/profiles`.
 * Strictly refuses any path inside the repository (including legacy `.profile/`), refuses symlinks,
 * and preserves all `reports/`, `fixtures/`, and `traces/` directories.
 */
export function cleanExternalRuntimeProfiles(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const runtimeRoot = resolveRuntimeRoot({
    repoRoot,
    runtimeDir: options.runtimeDir,
  });
  const runsDir = path.join(runtimeRoot, "runs");
  const removedProfileDirs = [];
  const preservedRuns = [];

  if (!fs.existsSync(runsDir)) {
    return { runtimeRoot, removedProfileDirs, preservedRuns };
  }

  const runsLstat = fs.lstatSync(runsDir);
  if (runsLstat.isSymbolicLink() || !runsLstat.isDirectory()) {
    throw new Error(`Refusing to clean profiles: "${runsDir}" is not a regular directory.`);
  }

  const normalizedRuntimeRoot = resolveConfinementPath(runtimeRoot);
  for (const entry of fs.readdirSync(runsDir).sort()) {
    const runPath = path.join(runsDir, entry);
    let runStat;
    try {
      runStat = fs.lstatSync(runPath);
    } catch (_) {
      continue;
    }
    if (runStat.isSymbolicLink() || !runStat.isDirectory()) {
      continue;
    }
    preservedRuns.push(entry);

    const profilesDir = path.join(runPath, "profiles");
    let profStat;
    try {
      profStat = fs.lstatSync(profilesDir);
    } catch (err) {
      if (err && err.code === "ENOENT") continue;
      throw err;
    }
    if (profStat.isSymbolicLink() || !profStat.isDirectory()) {
      throw new Error(`Refusing to clean profiles: "${profilesDir}" is not a regular directory.`);
    }

    const normalizedProfilesDir = assertPathOutsideRepo(profilesDir, repoRoot);
    const relToRuntime = path.relative(normalizedRuntimeRoot, normalizedProfilesDir);
    if (!relToRuntime || relToRuntime.startsWith("..") || path.isAbsolute(relToRuntime)) {
      throw new Error(`Refusing to clean profiles outside runtimeRoot: "${normalizedProfilesDir}"`);
    }

    for (const child of fs.readdirSync(normalizedProfilesDir).sort()) {
      const childPath = path.join(normalizedProfilesDir, child);
      const childStat = fs.lstatSync(childPath);
      if (childStat.isSymbolicLink()) {
        throw new Error(`Refusing to delete symbolic link inside profiles dir: "${childPath}"`);
      }
      const normalizedChild = assertPathOutsideRepo(childPath, repoRoot);
      const relToProfiles = path.relative(normalizedProfilesDir, normalizedChild);
      if (!relToProfiles || relToProfiles.startsWith("..") || path.isAbsolute(relToProfiles)) {
        throw new Error(`Refusing to delete entry outside profiles dir: "${normalizedChild}"`);
      }
      fs.rmSync(normalizedChild, { recursive: true, force: true });
      removedProfileDirs.push(normalizedChild);
    }
  }

  return { runtimeRoot, removedProfileDirs, preservedRuns };
}
