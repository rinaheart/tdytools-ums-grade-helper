import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HARNESS_ROOT = path.resolve(__dirname);
export const REPO_ROOT = path.resolve(HARNESS_ROOT, "..", "..");

function normalizeRealOrResolved(targetPath) {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    try {
      return fs.realpathSync(resolved);
    } catch (_) {
      return resolved;
    }
  }
  // Walk up to deepest existing ancestor to resolve symlinks cleanly
  const parent = path.dirname(resolved);
  if (parent && parent !== resolved && fs.existsSync(parent)) {
    try {
      return path.join(fs.realpathSync(parent), path.basename(resolved));
    } catch (_) {
      return resolved;
    }
  }
  return resolved;
}

/**
 * Verifies that `candidatePath` is strictly OUTSIDE `repoRoot`.
 * Throws an explicit error if the path equals or resides inside the repository tree.
 * Never silently falls back to tracked `.profile/` or `reports/` directories.
 */
export function assertPathOutsideRepo(candidatePath, repoRoot = REPO_ROOT) {
  if (typeof candidatePath !== "string" || !candidatePath.trim()) {
    throw new Error("AUD35 runtime directory path must be a non-empty string.");
  }
  const normalizedRepo = normalizeRealOrResolved(repoRoot);
  const normalizedCandidate = normalizeRealOrResolved(candidatePath);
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
   * Never deletes `reportsDir` or `fixturesDir`.
   */
  const cleanupProfileDir = (profileDir) => {
    if (!profileDir) return false;
    const normalized = assertPathOutsideRepo(profileDir, repoRoot);
    const rel = path.relative(profilesRoot, normalized);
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
