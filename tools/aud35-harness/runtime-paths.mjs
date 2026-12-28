import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HARNESS_ROOT = path.resolve(__dirname);
export const REPO_ROOT = path.resolve(HARNESS_ROOT, "..", "..");

export const RUN_LIFECYCLE_STATES = {
  ACTIVE: "ACTIVE",
  COMPLETED: "COMPLETED",
};
export const RUN_LIFECYCLE_FILENAME = "run-state.json";
export const RUN_LIFECYCLE_SCHEMA = "aud36-run-lifecycle-v1";

const RUN_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WINDOWS_DRIVE_REGEX = /(?:^|[\\/])[A-Za-z]:/;
const UNC_PREFIX_REGEX = /^(?:\\\\|\/\/)/;

function assertNoForbiddenPathSyntax(value, label = "AUD35 runtime path") {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  if (value.includes("\0")) {
    throw new Error(`Refusing ${label} containing null byte.`);
  }
  if (WINDOWS_DRIVE_REGEX.test(value)) {
    throw new Error(`Refusing ${label} containing Windows drive prefix: "${value}"`);
  }
  if (UNC_PREFIX_REGEX.test(value)) {
    throw new Error(`Refusing ${label} containing UNC prefix: "${value}"`);
  }
}

export function validateRunId(runId) {
  assertNoForbiddenPathSyntax(runId, "runId");
  if (runId !== runId.trim()) {
    throw new Error(`Refusing runId with leading or trailing whitespace: "${runId}"`);
  }
  if (runId.includes("/") || runId.includes("\\") || runId === "." || runId === ".." || runId.includes("..")) {
    throw new Error(`Refusing invalid runId (path separator or traversal not allowed): "${runId}"`);
  }
  if (!RUN_ID_REGEX.test(runId)) {
    throw new Error(`Refusing invalid runId format: "${runId}"`);
  }
  return runId;
}

function assertSafeRelativeInput(raw, { allowNested = true, label = "AUD35 relative path" } = {}) {
  assertNoForbiddenPathSyntax(raw, label);
  if (raw.startsWith("/") || path.isAbsolute(raw)) {
    throw new Error(`Refusing absolute path for ${label}: "${raw}"`);
  }
  if (raw.includes("\\")) {
    throw new Error(`Refusing backslash path syntax for ${label}: "${raw}"`);
  }
  const parts = raw.split("/");
  if (!allowNested && parts.length > 1) {
    throw new Error(`Refusing nested path for ${label}: "${raw}"`);
  }
  for (const seg of parts) {
    if (!seg) {
      throw new Error(`Refusing empty path segment in ${label}: "${raw}"`);
    }
    if (seg === "." || seg === "..") {
      throw new Error(`Refusing traversal segment "${seg}" in ${label}: "${raw}"`);
    }
  }
  return raw;
}

function resolveConfinementPath(targetPath, maxHops = 40) {
  assertNoForbiddenPathSyntax(targetPath, "AUD35 runtime path");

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
          const linkTarget = fs.readlinkSync(cur);
          assertNoForbiddenPathSyntax(linkTarget, `symlink target of "${cur}"`);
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
 * Verifies that `targetPath` canonicalizes strictly inside `basePath` (or equals `basePath` when `allowEqual: true`).
 * Uses separator-aware `path.relative()` checks, resolves real & dangling symlinks recursively,
 * and rejects null bytes, Windows drive paths, UNC paths, and backslash traversal syntax.
 */
export function assertPathWithin(basePath, targetPath, options = {}) {
  const { allowEqual = false, label = "AUD35 runtime path" } = options;
  assertNoForbiddenPathSyntax(basePath, "basePath");
  assertNoForbiddenPathSyntax(targetPath, label);
  if (process.platform !== "win32" && targetPath.includes("\\")) {
    throw new Error(`Refusing backslash path syntax in ${label}: "${targetPath}"`);
  }

  const realBase = resolveConfinementPath(basePath);
  const realTarget = resolveConfinementPath(targetPath);
  const rel = path.relative(realBase, realTarget);

  if (rel === "") {
    if (!allowEqual) {
      throw new Error(`Refusing ${label} equal to base directory: "${realTarget}"`);
    }
    return realTarget;
  }

  const escapes = rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel);
  const basePrefix = realBase.endsWith(path.sep) ? realBase : realBase + path.sep;
  if (escapes || !realTarget.startsWith(basePrefix)) {
    throw new Error(
      `Refusing ${label} escaping base directory "${realBase}": "${realTarget}"`
    );
  }
  return realTarget;
}

/**
 * Verifies that `candidatePath` is strictly OUTSIDE `repoRoot`.
 * Throws an explicit error if the path equals or resides inside the repository tree,
 * including multi-level non-existent paths through symlinks or dangling symlinks.
 * Never silently falls back to legacy `.profile/` or `reports/` directories.
 */
export function assertPathOutsideRepo(candidatePath, repoRoot = REPO_ROOT) {
  assertNoForbiddenPathSyntax(repoRoot, "repoRoot");
  assertNoForbiddenPathSyntax(candidatePath, "AUD35 runtime path");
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
  let rawRoot;
  if (typeof envDir === "string" && envDir.trim()) {
    const trimmed = envDir.trim();
    assertNoForbiddenPathSyntax(trimmed, "AUD35_RUNTIME_DIR");
    if (process.platform !== "win32" && trimmed.includes("\\")) {
      throw new Error(`Refusing backslash path syntax in AUD35_RUNTIME_DIR: "${trimmed}"`);
    }
    rawRoot = path.resolve(trimmed);
  } else {
    rawRoot = path.join(os.tmpdir(), "tdytools-aud35-runtime");
  }

  return assertPathOutsideRepo(rawRoot, repoRoot);
}

export function generateRunId(prefix = "run") {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15) + "Z";
  const rand = crypto.randomBytes(4).toString("hex");
  const safePrefix = String(prefix || "run").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^[^a-zA-Z0-9]+/, "") || "run";
  return validateRunId(`${safePrefix}-${stamp}-${rand}`);
}

function readLifecycleStateFile(lifecycleFile, expectedRunId) {
  let lstat;
  try {
    lstat = fs.lstatSync(lifecycleFile);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { valid: false, reason: "MISSING_LIFECYCLE_LOCK", state: null };
    }
    return { valid: false, reason: "UNREADABLE_LIFECYCLE_LOCK", state: null };
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    return { valid: false, reason: "INVALID_LIFECYCLE_LOCK_SYMLINK", state: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(lifecycleFile, "utf8"));
  } catch (_) {
    return { valid: false, reason: "INVALID_LIFECYCLE_LOCK", state: null };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false, reason: "INVALID_LIFECYCLE_LOCK", state: null };
  }
  if (parsed.schema !== RUN_LIFECYCLE_SCHEMA || parsed.runId !== expectedRunId) {
    return { valid: false, reason: "INVALID_LIFECYCLE_LOCK", state: parsed };
  }
  if (parsed.status !== RUN_LIFECYCLE_STATES.ACTIVE && parsed.status !== RUN_LIFECYCLE_STATES.COMPLETED) {
    return { valid: false, reason: "INVALID_LIFECYCLE_LOCK", state: parsed };
  }
  return { valid: true, reason: null, state: parsed };
}

/**
 * Creates an isolated per-campaign runtime workspace strictly outside the repository,
 * with strict base-directory containment on every helper and an explicit `run-state.json`
 * lifecycle marker so cleaners never delete active or unverified run profiles.
 */
export function createCampaignRuntime(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const runtimeRoot = resolveRuntimeRoot({
    repoRoot,
    runtimeDir: options.runtimeDir,
  });
  const runsRootPre = assertPathWithin(runtimeRoot, path.join(runtimeRoot, "runs"), {
    allowEqual: false,
    label: "runsRoot",
  });
  assertPathOutsideRepo(runsRootPre, repoRoot);
  fs.mkdirSync(runsRootPre, { recursive: true });
  const runsRoot = assertPathWithin(runtimeRoot, runsRootPre, { allowEqual: false, label: "runsRoot" });
  assertPathOutsideRepo(runsRoot, repoRoot);

  const runId = validateRunId(
    options.runId !== undefined ? options.runId : generateRunId(options.campaign || "aud35")
  );
  const runRootPre = assertPathWithin(runsRoot, path.join(runsRoot, runId), {
    allowEqual: false,
    label: "runRoot",
  });
  assertPathOutsideRepo(runRootPre, repoRoot);
  fs.mkdirSync(runRootPre, { recursive: true });
  const runRoot = assertPathWithin(runsRoot, runRootPre, { allowEqual: false, label: "runRoot" });
  assertPathOutsideRepo(runRoot, repoRoot);

  const makeContainedSubdir = (name, createNow) => {
    assertSafeRelativeInput(name, { allowNested: false, label: "runtime subdir" });
    const pre = assertPathWithin(runRoot, path.join(runRoot, name), {
      allowEqual: false,
      label: name,
    });
    assertPathOutsideRepo(pre, repoRoot);
    if (createNow) {
      fs.mkdirSync(pre, { recursive: true });
      const post = assertPathWithin(runRoot, pre, { allowEqual: false, label: name });
      assertPathOutsideRepo(post, repoRoot);
      return post;
    }
    return pre;
  };

  const profilesRoot = makeContainedSubdir("profiles", true);
  const reportsDir = makeContainedSubdir("reports", true);
  const fixturesDir = makeContainedSubdir("fixtures", true);
  let tracesDir = makeContainedSubdir("traces", false);

  const lifecycleFile = assertPathWithin(runRoot, path.join(runRoot, RUN_LIFECYCLE_FILENAME), {
    allowEqual: false,
    label: "lifecycleFile",
  });
  assertPathOutsideRepo(lifecycleFile, repoRoot);
  const initialLifecycle = {
    schema: RUN_LIFECYCLE_SCHEMA,
    runId,
    campaign: String(options.campaign || "aud35"),
    status: RUN_LIFECYCLE_STATES.ACTIVE,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    completedAt: null,
    browserContextClosed: false,
  };
  fs.writeFileSync(lifecycleFile, `${JSON.stringify(initialLifecycle, null, 2)}\n`, "utf8");

  const resolveChildUnderBase = (baseDir, rawParts, label) => {
    if (!Array.isArray(rawParts) || rawParts.length === 0) {
      throw new Error(`Refusing empty path parts for ${label}.`);
    }
    for (const part of rawParts) {
      assertSafeRelativeInput(part, { allowNested: true, label });
    }
    const candidate = path.join(baseDir, ...rawParts);
    const verified = assertPathWithin(baseDir, candidate, { allowEqual: false, label });
    assertPathOutsideRepo(verified, repoRoot);
    return verified;
  };

  const ensureParentDirContained = (baseDir, targetPath, label) => {
    const parentDir = path.dirname(targetPath);
    const preParent = assertPathWithin(baseDir, parentDir, { allowEqual: true, label: `${label} parent` });
    assertPathOutsideRepo(preParent, repoRoot);
    fs.mkdirSync(preParent, { recursive: true });
    const postParent = assertPathWithin(baseDir, preParent, { allowEqual: true, label: `${label} parent` });
    const postTarget = assertPathWithin(baseDir, targetPath, { allowEqual: false, label });
    assertPathOutsideRepo(postTarget, repoRoot);
    void postParent;
    return postTarget;
  };

  const getProfileDir = (...segments) => {
    const preTarget = resolveChildUnderBase(profilesRoot, segments, "profileDir");
    fs.mkdirSync(preTarget, { recursive: true });
    const postTarget = assertPathWithin(profilesRoot, preTarget, { allowEqual: false, label: "profileDir" });
    assertPathOutsideRepo(postTarget, repoRoot);
    return postTarget;
  };

  const getReportPath = (fileName) => {
    const preTarget = resolveChildUnderBase(reportsDir, [fileName], "reportPath");
    return ensureParentDirContained(reportsDir, preTarget, "reportPath");
  };

  const getFixturePath = (fileName) => {
    const preTarget = resolveChildUnderBase(fixturesDir, [fileName], "fixturePath");
    return ensureParentDirContained(fixturesDir, preTarget, "fixturePath");
  };

  const getTracePath = (fileName) => {
    tracesDir = makeContainedSubdir("traces", true);
    const preTarget = resolveChildUnderBase(tracesDir, [fileName], "tracePath");
    return ensureParentDirContained(tracesDir, preTarget, "tracePath");
  };

  /**
   * Removes ONLY a closed browser profile directory strictly inside `profilesRoot`.
   * Refuses symbolic links and never deletes `reportsDir`, `fixturesDir`, or `tracesDir`.
   */
  const cleanupProfileDir = (profileDir) => {
    if (!profileDir) return false;
    assertNoForbiddenPathSyntax(profileDir, "cleanupProfileDir");
    if (process.platform !== "win32" && profileDir.includes("\\")) {
      throw new Error(`Refusing backslash path syntax in cleanupProfileDir: "${profileDir}"`);
    }
    const rawResolved = path.resolve(profileDir);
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

    const normalized = assertPathWithin(profilesRoot, rawResolved, {
      allowEqual: false,
      label: "cleanupProfileDir",
    });
    assertPathOutsideRepo(normalized, repoRoot);
    fs.rmSync(normalized, { recursive: true, force: true });
    return true;
  };

  const getLifecycleState = () => {
    const check = readLifecycleStateFile(lifecycleFile, runId);
    if (!check.valid) {
      throw new Error(`Invalid run lifecycle marker for "${runId}": ${check.reason}`);
    }
    return { ...check.state };
  };

  /**
   * Marks the campaign run COMPLETED only after BrowserContext/process closure is confirmed.
   */
  const markCompleted = ({ browserContextClosed = false } = {}) => {
    if (browserContextClosed !== true) {
      throw new Error(
        `Refusing to mark run "${runId}" COMPLETED before browserContextClosed is confirmed true.`
      );
    }
    const verifiedFile = assertPathWithin(runRoot, lifecycleFile, {
      allowEqual: false,
      label: "lifecycleFile",
    });
    assertPathOutsideRepo(verifiedFile, repoRoot);
    const current = readLifecycleStateFile(verifiedFile, runId);
    if (!current.valid) {
      throw new Error(`Refusing to overwrite invalid lifecycle marker for "${runId}": ${current.reason}`);
    }
    const updated = {
      ...current.state,
      status: RUN_LIFECYCLE_STATES.COMPLETED,
      completedAt: current.state.completedAt || new Date().toISOString(),
      browserContextClosed: true,
    };
    fs.writeFileSync(verifiedFile, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    return updated;
  };

  return {
    runId,
    runtimeRoot,
    runsRoot,
    runRoot,
    profilesRoot,
    reportsDir,
    fixturesDir,
    tracesDir,
    lifecycleFile,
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
    getLifecycleState,
    markCompleted,
  };
}

/**
 * Safely removes only Chromium `profiles/` subdirectories for runs explicitly verified as COMPLETED
 * (`run-state.json` schema valid, `runId` matching, `status === "COMPLETED"`, `browserContextClosed === true`).
 * Strictly skips ACTIVE, missing-lock, or invalid-lock runs (fail-closed, never deletes locks),
 * refuses symlinks and paths inside the repository, and preserves `reports/`, `fixtures/`, `traces/`.
 */
export function cleanExternalRuntimeProfiles(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const runtimeRoot = resolveRuntimeRoot({
    repoRoot,
    runtimeDir: options.runtimeDir,
  });
  const runsDir = path.join(runtimeRoot, "runs");
  const removedProfileDirs = [];
  const cleanedRuns = [];
  const skippedRuns = [];
  const preservedRuns = [];

  if (!fs.existsSync(runsDir)) {
    return { runtimeRoot, removedProfileDirs, cleanedRuns, skippedRuns, preservedRuns };
  }

  const runsLstat = fs.lstatSync(runsDir);
  if (runsLstat.isSymbolicLink() || !runsLstat.isDirectory()) {
    throw new Error(`Refusing to clean profiles: "${runsDir}" is not a regular directory.`);
  }
  const verifiedRunsDir = assertPathWithin(runtimeRoot, runsDir, {
    allowEqual: false,
    label: "runsDir",
  });
  assertPathOutsideRepo(verifiedRunsDir, repoRoot);

  for (const entry of fs.readdirSync(verifiedRunsDir).sort()) {
    const runPath = path.join(verifiedRunsDir, entry);
    let runStat;
    try {
      runStat = fs.lstatSync(runPath);
    } catch (_) {
      skippedRuns.push({ runId: entry, reason: "INVALID_RUN_ENTRY" });
      continue;
    }
    if (runStat.isSymbolicLink() || !runStat.isDirectory()) {
      skippedRuns.push({ runId: entry, reason: "INVALID_RUN_ENTRY" });
      continue;
    }

    preservedRuns.push(entry);

    let verifiedRunPath;
    try {
      validateRunId(entry);
      verifiedRunPath = assertPathWithin(verifiedRunsDir, runPath, {
        allowEqual: false,
        label: "runPath",
      });
      assertPathOutsideRepo(verifiedRunPath, repoRoot);
    } catch (_) {
      skippedRuns.push({ runId: entry, reason: "INVALID_RUN_ENTRY" });
      continue;
    }

    const lifecycleFile = path.join(verifiedRunPath, RUN_LIFECYCLE_FILENAME);
    const lockCheck = readLifecycleStateFile(lifecycleFile, entry);
    if (!lockCheck.valid) {
      skippedRuns.push({ runId: entry, reason: lockCheck.reason });
      continue;
    }
    if (lockCheck.state.status === RUN_LIFECYCLE_STATES.ACTIVE) {
      skippedRuns.push({ runId: entry, reason: "ACTIVE_RUN" });
      continue;
    }
    if (
      lockCheck.state.status !== RUN_LIFECYCLE_STATES.COMPLETED ||
      lockCheck.state.browserContextClosed !== true ||
      typeof lockCheck.state.completedAt !== "string" ||
      !lockCheck.state.completedAt.trim()
    ) {
      skippedRuns.push({ runId: entry, reason: "INCOMPLETE_RUN" });
      continue;
    }

    const profilesDir = path.join(verifiedRunPath, "profiles");
    let profStat;
    try {
      profStat = fs.lstatSync(profilesDir);
    } catch (err) {
      if (err && err.code === "ENOENT") {
        cleanedRuns.push(entry);
        continue;
      }
      throw err;
    }
    if (profStat.isSymbolicLink() || !profStat.isDirectory()) {
      throw new Error(`Refusing to clean profiles: "${profilesDir}" is not a regular directory.`);
    }

    const normalizedProfilesDir = assertPathWithin(verifiedRunPath, profilesDir, {
      allowEqual: false,
      label: "profilesDir",
    });
    assertPathOutsideRepo(normalizedProfilesDir, repoRoot);

    for (const child of fs.readdirSync(normalizedProfilesDir).sort()) {
      const childPath = path.join(normalizedProfilesDir, child);
      const childStat = fs.lstatSync(childPath);
      if (childStat.isSymbolicLink()) {
        throw new Error(`Refusing to delete symbolic link inside profiles dir: "${childPath}"`);
      }
      const normalizedChild = assertPathWithin(normalizedProfilesDir, childPath, {
        allowEqual: false,
        label: "profileChild",
      });
      assertPathOutsideRepo(normalizedChild, repoRoot);
      fs.rmSync(normalizedChild, { recursive: true, force: true });
      removedProfileDirs.push(normalizedChild);
    }
    cleanedRuns.push(entry);
  }

  return { runtimeRoot, removedProfileDirs, cleanedRuns, skippedRuns, preservedRuns };
}
