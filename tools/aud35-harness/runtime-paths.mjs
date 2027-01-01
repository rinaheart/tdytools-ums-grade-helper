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
  INCOMPLETE: "INCOMPLETE",
};
export const CONTEXT_CLOSURE_STATES = {
  CONTEXT_CLOSED: "CONTEXT_CLOSED",
  CLOSE_FAILED: "CLOSE_FAILED",
  NO_CONTEXT_CREATED: "NO_CONTEXT_CREATED",
  UNKNOWN: "UNKNOWN",
};
export const PROFILE_DISPOSITIONS = {
  ACTIVE: "ACTIVE",
  CLEANUP_ELIGIBLE: "CLEANUP_ELIGIBLE",
  PROFILE_PRESERVED: "PROFILE_PRESERVED",
  CLEANED_AFTER_COMPLETION: "CLEANED_AFTER_COMPLETION",
};
export const PROFILE_MANIFEST_DISPOSITIONS = {
  CLEANUP_ELIGIBLE: "CLEANUP_ELIGIBLE",
  PROFILE_PRESERVED: "PROFILE_PRESERVED",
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

function normalizeManifestRelativePath(rawRel) {
  assertSafeRelativeInput(rawRel, { allowNested: true, label: "profileManifest.relativePath" });
  return rawRel;
}

function toProfileRelativePath(profilesRootDir, candidateProfileDir) {
  const realProfilesRoot = resolveConfinementPath(profilesRootDir);
  const realTarget = assertPathWithin(realProfilesRoot, candidateProfileDir, {
    allowEqual: false,
    label: "profileManifestPath",
  });
  const relNative = path.relative(realProfilesRoot, realTarget);
  const relPosix = relNative.split(path.sep).join("/");
  return normalizeManifestRelativePath(relPosix);
}

function validateProfileManifest(rawManifest, { requireAllPreserved = false } = {}) {
  if (rawManifest === undefined || rawManifest === null) {
    return { valid: false, reason: "MISSING_PROFILE_MANIFEST", entries: null, byPath: null };
  }
  if (!Array.isArray(rawManifest)) {
    return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
  }

  const allowedDispositions = new Set(Object.values(PROFILE_MANIFEST_DISPOSITIONS));
  const allowedClosure = new Set(Object.values(CONTEXT_CLOSURE_STATES));
  const entries = [];
  const byPath = new Map();

  for (const item of rawManifest) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
    }
    let relativePath;
    try {
      relativePath = normalizeManifestRelativePath(item.relativePath);
    } catch (_) {
      return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
    }
    if (!allowedDispositions.has(item.disposition) || !allowedClosure.has(item.closureStatus)) {
      return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
    }
    if (byPath.has(relativePath)) {
      return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
    }
    if (item.disposition === PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE) {
      if (requireAllPreserved || item.closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED) {
        return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
      }
    }
    // Reject overlapping ancestor/descendant entries so a CLEANUP_ELIGIBLE ancestor
    // can never recursively wipe a nested PROFILE_PRESERVED directory.
    for (const existingRel of byPath.keys()) {
      if (
        relativePath.startsWith(`${existingRel}/`) ||
        existingRel.startsWith(`${relativePath}/`)
      ) {
        return { valid: false, reason: "INVALID_PROFILE_MANIFEST", entries: null, byPath: null };
      }
    }
    const normalizedEntry = {
      relativePath,
      disposition: item.disposition,
      closureStatus: item.closureStatus,
    };
    byPath.set(relativePath, normalizedEntry);
    entries.push(normalizedEntry);
  }

  return { valid: true, reason: null, entries, byPath };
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
  if (!Object.values(RUN_LIFECYCLE_STATES).includes(parsed.status)) {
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

  let runDirCreatedByThisCall = false;
  try {
    fs.mkdirSync(runRootPre);
    runDirCreatedByThisCall = true;
  } catch (err) {
    if (err && err.code === "EEXIST") {
      throw new Error(
        `Refusing duplicate runId "${runId}": run directory already exists at "${runRootPre}". ` +
          `Existing run data and lifecycle marker were preserved untouched.`
      );
    }
    throw err;
  }

  let runRoot;
  let profilesRoot;
  let reportsDir;
  let fixturesDir;
  let tracesDir;
  let lifecycleFile;
  let makeContainedSubdir;

  try {
    runRoot = assertPathWithin(runsRoot, runRootPre, { allowEqual: false, label: "runRoot" });
    assertPathOutsideRepo(runRoot, repoRoot);

    makeContainedSubdir = (name, createNow) => {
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

    profilesRoot = makeContainedSubdir("profiles", true);
    reportsDir = makeContainedSubdir("reports", true);
    fixturesDir = makeContainedSubdir("fixtures", true);
    tracesDir = makeContainedSubdir("traces", false);

    lifecycleFile = assertPathWithin(runRoot, path.join(runRoot, RUN_LIFECYCLE_FILENAME), {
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
      incompleteAt: null,
      browserContextClosed: false,
      closureStatus: CONTEXT_CLOSURE_STATES.UNKNOWN,
      profileDisposition: PROFILE_DISPOSITIONS.ACTIVE,
      profileManifest: [],
      closeErrors: [],
      contextSummary: {
        createdCount: 0,
        closedCount: 0,
        closeFailedCount: 0,
        noContextCreatedCount: 0,
        unclosedCount: 0,
      },
    };
    let lifecycleCreatedByThisCall = false;
    try {
      fs.writeFileSync(lifecycleFile, `${JSON.stringify(initialLifecycle, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
      });
      lifecycleCreatedByThisCall = true;
    } catch (err) {
      if (err && err.code === "EEXIST") {
        const collisionErr = new Error(
          `Refusing duplicate runId "${runId}": lifecycle marker already exists at "${lifecycleFile}". ` +
            `Existing run data and lifecycle marker were preserved untouched.`
        );
        collisionErr.code = "EEXIST";
        throw collisionErr;
      }
      throw err;
    }
    void lifecycleCreatedByThisCall;
  } catch (err) {
    const isCollision = Boolean(err && err.code === "EEXIST");
    if (runDirCreatedByThisCall && !isCollision) {
      try {
        const lstat = fs.lstatSync(runRootPre);
        if (!lstat.isSymbolicLink() && lstat.isDirectory()) {
          const safePartial = assertPathWithin(runsRoot, runRootPre, {
            allowEqual: false,
            label: "partialRunRoot",
          });
          assertPathOutsideRepo(safePartial, repoRoot);
          fs.rmSync(safePartial, { recursive: true, force: true });
        }
      } catch (_) {
        // Fail closed: do not mask original allocation error
      }
    }
    throw err;
  }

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

  const allocatedProfileRelPaths = new Set();
  const getProfileRelativePath = (profileDir) => toProfileRelativePath(profilesRoot, profileDir);

  const getProfileDir = (...segments) => {
    const preTarget = resolveChildUnderBase(profilesRoot, segments, "profileDir");
    fs.mkdirSync(preTarget, { recursive: true });
    const postTarget = assertPathWithin(profilesRoot, preTarget, { allowEqual: false, label: "profileDir" });
    assertPathOutsideRepo(postTarget, repoRoot);
    allocatedProfileRelPaths.add(toProfileRelativePath(profilesRoot, postTarget));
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
   * Removes ONLY a closed browser profile directory strictly inside `profilesRoot`
   * AND only after this run's `run-state.json` is verified `COMPLETED` with
   * `browserContextClosed === true`, `closureStatus === "CONTEXT_CLOSED"`, valid `completedAt`,
   * zero `closeErrors`, AND a valid `profileManifest` entry marking this exact relative path
   * `CLEANUP_ELIGIBLE` with `closureStatus === "CONTEXT_CLOSED"`.
   * Refuses symbolic links, paths from other runs, ACTIVE/INCOMPLETE/invalid runs, missing or
   * invalid manifests, unlisted profiles, and `PROFILE_PRESERVED` profiles.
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

    // Fail-closed lifecycle gate: NEVER delete a profile while run is ACTIVE, INCOMPLETE,
    // missing/invalid/symlinked lock, or lacking verified CONTEXT_CLOSED evidence.
    // Check containment on lifecycleFile AND run lstatSync via readLifecycleStateFile(lifecycleFile)
    // on the unresolved path so even intra-runRoot symlinks are strictly rejected.
    assertPathWithin(runRoot, lifecycleFile, {
      allowEqual: false,
      label: "lifecycleFile",
    });
    assertPathOutsideRepo(lifecycleFile, repoRoot);
    const lockCheck = readLifecycleStateFile(lifecycleFile, runId);
    if (!lockCheck.valid) {
      throw new Error(
        `Refusing cleanupProfileDir for run "${runId}": invalid lifecycle marker (${lockCheck.reason}).`
      );
    }
    if (lockCheck.state.status === RUN_LIFECYCLE_STATES.ACTIVE) {
      throw new Error(
        `Refusing cleanupProfileDir while run "${runId}" is still ACTIVE (confirm BrowserContext closure and markCompleted first).`
      );
    }
    if (lockCheck.state.status !== RUN_LIFECYCLE_STATES.COMPLETED) {
      throw new Error(
        `Refusing cleanupProfileDir while run "${runId}" status is "${lockCheck.state.status}" ` +
          `(closureStatus=${lockCheck.state.closureStatus || CONTEXT_CLOSURE_STATES.UNKNOWN}; profile preserved).`
      );
    }
    const hasCloseErrors =
      Array.isArray(lockCheck.state.closeErrors) && lockCheck.state.closeErrors.length > 0;
    const hasValidCompletedAt =
      typeof lockCheck.state.completedAt === "string" && lockCheck.state.completedAt.trim().length > 0;
    if (
      lockCheck.state.browserContextClosed !== true ||
      lockCheck.state.closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED ||
      !hasValidCompletedAt ||
      hasCloseErrors
    ) {
      throw new Error(
        `Refusing cleanupProfileDir for run "${runId}": BrowserContext closure not verified ` +
          `(closureStatus=${lockCheck.state.closureStatus || CONTEXT_CLOSURE_STATES.UNKNOWN}).`
      );
    }

    const manifestCheck = validateProfileManifest(lockCheck.state.profileManifest);
    if (!manifestCheck.valid) {
      throw new Error(
        `Refusing cleanupProfileDir for run "${runId}": ${manifestCheck.reason} (fail-closed; profile preserved).`
      );
    }
    const targetRelPath = toProfileRelativePath(profilesRoot, normalized);
    const manifestEntry = manifestCheck.byPath.get(targetRelPath);
    if (!manifestEntry) {
      throw new Error(
        `Refusing cleanupProfileDir for run "${runId}": profile "${targetRelPath}" is not listed in profileManifest (fail-closed; profile preserved).`
      );
    }
    if (
      manifestEntry.disposition !== PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE ||
      manifestEntry.closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED
    ) {
      throw new Error(
        `Refusing cleanupProfileDir for run "${runId}": profile "${targetRelPath}" has disposition="${manifestEntry.disposition}" and closureStatus="${manifestEntry.closureStatus}" (profile preserved).`
      );
    }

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
   * Marks the campaign run COMPLETED only after ALL created BrowserContexts are confirmed closed.
   * Rejects NO_CONTEXT_CREATED, CLOSE_FAILED, UNKNOWN, missing closure proof, or already-finalized runs.
   * Persists a validated relative-path `profileManifest` in `run-state.json`.
   */
  const markCompleted = ({
    browserContextClosed = false,
    closureStatus = CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
    contextSummary = null,
    profileManifest = null,
    profileDisposition = null,
  } = {}) => {
    if (browserContextClosed !== true) {
      throw new Error(
        `Refusing to mark run "${runId}" COMPLETED before browserContextClosed is confirmed true.`
      );
    }
    if (closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED) {
      throw new Error(
        `Refusing to mark run "${runId}" COMPLETED with closureStatus="${closureStatus}" (expected CONTEXT_CLOSED).`
      );
    }
    if (contextSummary && typeof contextSummary === "object") {
      if ((contextSummary.closeFailedCount || 0) > 0) {
        throw new Error(
          `Refusing to mark run "${runId}" COMPLETED when closeFailedCount=${contextSummary.closeFailedCount}.`
        );
      }
      if ((contextSummary.closedCount || 0) < (contextSummary.createdCount || 0)) {
        throw new Error(
          `Refusing to mark run "${runId}" COMPLETED when closedCount=${contextSummary.closedCount} < createdCount=${contextSummary.createdCount}.`
        );
      }
    }
    assertPathWithin(runRoot, lifecycleFile, {
      allowEqual: false,
      label: "lifecycleFile",
    });
    assertPathOutsideRepo(lifecycleFile, repoRoot);
    const current = readLifecycleStateFile(lifecycleFile, runId);
    if (!current.valid) {
      throw new Error(`Refusing to overwrite invalid lifecycle marker for "${runId}": ${current.reason}`);
    }
    if (current.state.status === RUN_LIFECYCLE_STATES.INCOMPLETE) {
      throw new Error(
        `Refusing to mark INCOMPLETE run "${runId}" as COMPLETED (closureStatus=${current.state.closureStatus || CONTEXT_CLOSURE_STATES.UNKNOWN}).`
      );
    }
    if (current.state.status === RUN_LIFECYCLE_STATES.COMPLETED) {
      throw new Error(`Refusing to overwrite finalized COMPLETED run "${runId}".`);
    }

    const rawManifest =
      profileManifest !== null && profileManifest !== undefined
        ? profileManifest
        : Array.from(allocatedProfileRelPaths)
            .sort()
            .map((relativePath) => ({
              relativePath,
              disposition: PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE,
              closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
            }));
    const manifestCheck = validateProfileManifest(rawManifest);
    if (!manifestCheck.valid) {
      throw new Error(
        `Refusing to mark run "${runId}" COMPLETED with invalid profileManifest (${manifestCheck.reason}).`
      );
    }
    const hasPreservedEntry = manifestCheck.entries.some(
      (e) => e.disposition === PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED
    );
    const resolvedDisposition =
      profileDisposition ||
      (hasPreservedEntry
        ? PROFILE_DISPOSITIONS.PROFILE_PRESERVED
        : PROFILE_DISPOSITIONS.CLEANUP_ELIGIBLE);

    const updated = {
      ...current.state,
      status: RUN_LIFECYCLE_STATES.COMPLETED,
      completedAt: current.state.completedAt || new Date().toISOString(),
      incompleteAt: null,
      browserContextClosed: true,
      closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
      profileDisposition: resolvedDisposition,
      profileManifest: manifestCheck.entries,
      closeErrors: [],
      contextSummary: contextSummary ? { ...contextSummary } : current.state.contextSummary,
    };
    fs.writeFileSync(lifecycleFile, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    return updated;
  };

  /**
   * Marks the campaign run INCOMPLETE and records PROFILE_PRESERVED when BrowserContext
   * closure failed, is unknown, or no BrowserContext was created.
   * Rejects overwriting an already-finalized COMPLETED or INCOMPLETE run.
   */
  const markIncomplete = ({
    closureStatus = CONTEXT_CLOSURE_STATES.UNKNOWN,
    reason = null,
    closeErrors = [],
    contextSummary = null,
    profileDisposition = PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
    profileManifest = null,
  } = {}) => {
    const allowedIncompleteClosure = new Set([
      CONTEXT_CLOSURE_STATES.CLOSE_FAILED,
      CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED,
      CONTEXT_CLOSURE_STATES.UNKNOWN,
    ]);
    if (!allowedIncompleteClosure.has(closureStatus)) {
      throw new Error(
        `Refusing to mark run "${runId}" INCOMPLETE with invalid closureStatus="${closureStatus}".`
      );
    }
    assertPathWithin(runRoot, lifecycleFile, {
      allowEqual: false,
      label: "lifecycleFile",
    });
    assertPathOutsideRepo(lifecycleFile, repoRoot);
    const current = readLifecycleStateFile(lifecycleFile, runId);
    if (!current.valid) {
      throw new Error(`Refusing to overwrite invalid lifecycle marker for "${runId}": ${current.reason}`);
    }
    if (current.state.status !== RUN_LIFECYCLE_STATES.ACTIVE) {
      throw new Error(
        `Refusing to overwrite finalized ${current.state.status} run "${runId}".`
      );
    }

    const rawManifest =
      profileManifest !== null && profileManifest !== undefined
        ? profileManifest
        : Array.from(allocatedProfileRelPaths)
            .sort()
            .map((relativePath) => ({
              relativePath,
              disposition: PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED,
              closureStatus,
            }));
    const manifestCheck = validateProfileManifest(rawManifest, { requireAllPreserved: true });
    if (!manifestCheck.valid) {
      throw new Error(
        `Refusing to mark run "${runId}" INCOMPLETE with invalid profileManifest (${manifestCheck.reason}).`
      );
    }

    const normalizedErrors = Array.isArray(closeErrors)
      ? closeErrors.map((e) => (typeof e === "string" ? { error: e } : { ...e }))
      : [];
    const updated = {
      ...current.state,
      status: RUN_LIFECYCLE_STATES.INCOMPLETE,
      completedAt: null,
      incompleteAt: new Date().toISOString(),
      browserContextClosed: false,
      closureStatus,
      profileDisposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
      requestedProfileDisposition: profileDisposition,
      profileManifest: manifestCheck.entries,
      reason: reason !== null && reason !== undefined ? String(reason) : null,
      closeErrors: normalizedErrors,
      contextSummary: contextSummary ? { ...contextSummary } : current.state.contextSummary,
    };
    fs.writeFileSync(lifecycleFile, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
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
    getProfileRelativePath,
    getReportPath,
    getFixturePath,
    getTracePath,
    cleanupProfileDir,
    getLifecycleState,
    markCompleted,
    markIncomplete,
  };
}

/**
 * Safely removes only Chromium profile directories explicitly authorized by `profileManifest`
 * inside verified `COMPLETED` runs (`run-state.json` schema valid, `runId` matching,
 * `status === "COMPLETED"`, `browserContextClosed === true`, `closureStatus === "CONTEXT_CLOSED"`,
 * zero `closeErrors`, valid `completedAt`, valid relative-path `profileManifest`).
 *
 * Contract:
 * - Only manifest entries with `disposition === "CLEANUP_ELIGIBLE"` and
 *   `closureStatus === "CONTEXT_CLOSED"` are eligible for removal.
 * - Entries marked `PROFILE_PRESERVED` and directories unlisted in `profileManifest` are preserved.
 * - Legacy markers missing `profileManifest` (`MISSING_PROFILE_MANIFEST`) and invalid/forged
 *   manifests (`INVALID_PROFILE_MANIFEST`) fail closed and are skipped without deleting files.
 * - Strictly skips ACTIVE, INCOMPLETE, missing-lock, or invalid-lock runs (never deletes locks),
 *   refuses symlinks and paths inside the repository, and preserves `reports/`, `fixtures/`, `traces/`.
 */
export function cleanExternalRuntimeProfiles(options = {}) {
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : REPO_ROOT;
  const runtimeRoot = resolveRuntimeRoot({
    repoRoot,
    runtimeDir: options.runtimeDir,
  });
  const runsDir = path.join(runtimeRoot, "runs");
  const removedProfileDirs = [];
  const preservedProfileDirs = [];
  const cleanedRuns = [];
  const skippedRuns = [];
  const preservedRuns = [];

  if (!fs.existsSync(runsDir)) {
    return {
      runtimeRoot,
      removedProfileDirs,
      preservedProfileDirs,
      cleanedRuns,
      skippedRuns,
      preservedRuns,
    };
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

  const assertNoSymlinkAlongRelativePath = (baseDir, relPosix) => {
    const parts = relPosix.split("/");
    let cur = baseDir;
    for (const seg of parts) {
      cur = path.join(cur, seg);
      let stat;
      try {
        stat = fs.lstatSync(cur);
      } catch (err) {
        if (err && err.code === "ENOENT") {
          return { exists: false, targetPath: path.join(baseDir, ...parts) };
        }
        throw err;
      }
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to delete symbolic link inside profiles dir: "${cur}"`);
      }
    }
    return { exists: true, targetPath: cur };
  };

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
    const hasCloseErrors =
      Array.isArray(lockCheck.state.closeErrors) && lockCheck.state.closeErrors.length > 0;
    if (
      lockCheck.state.status !== RUN_LIFECYCLE_STATES.COMPLETED ||
      lockCheck.state.browserContextClosed !== true ||
      lockCheck.state.closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED ||
      hasCloseErrors ||
      typeof lockCheck.state.completedAt !== "string" ||
      !lockCheck.state.completedAt.trim()
    ) {
      skippedRuns.push({ runId: entry, reason: "INCOMPLETE_RUN" });
      continue;
    }

    const manifestCheck = validateProfileManifest(lockCheck.state.profileManifest);
    if (!manifestCheck.valid) {
      skippedRuns.push({ runId: entry, reason: manifestCheck.reason });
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

    // Reject symlinks anywhere directly inside profiles/ before selectively deleting manifest entries.
    for (const child of fs.readdirSync(normalizedProfilesDir).sort()) {
      const childPath = path.join(normalizedProfilesDir, child);
      const childStat = fs.lstatSync(childPath);
      if (childStat.isSymbolicLink()) {
        throw new Error(`Refusing to delete symbolic link inside profiles dir: "${childPath}"`);
      }
    }

    const eligibleCount = manifestCheck.entries.filter(
      (m) =>
        m.disposition === PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE &&
        m.closureStatus === CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED
    ).length;

    const manifestAncestors = new Set();
    for (const mEntry of manifestCheck.entries) {
      const segs = mEntry.relativePath.split("/");
      for (let i = 1; i < segs.length; i += 1) {
        manifestAncestors.add(segs.slice(0, i).join("/"));
      }
    }

    // Track unlisted directories without deleting them (fail-closed).
    const collectUnlisted = (currentDir, prefixRel) => {
      for (const name of fs.readdirSync(currentDir).sort()) {
        const childPath = path.join(currentDir, name);
        const childStat = fs.lstatSync(childPath);
        const relPosix = prefixRel ? `${prefixRel}/${name}` : name;
        if (childStat.isSymbolicLink()) {
          throw new Error(`Refusing to delete symbolic link inside profiles dir: "${childPath}"`);
        }
        if (manifestCheck.byPath.has(relPosix)) {
          continue;
        }
        if (manifestAncestors.has(relPosix) && childStat.isDirectory()) {
          collectUnlisted(childPath, relPosix);
          continue;
        }
        preservedProfileDirs.push({
          runId: entry,
          relativePath: relPosix,
          path: childPath,
          disposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
          closureStatus: CONTEXT_CLOSURE_STATES.UNKNOWN,
          reason: "UNLISTED_IN_MANIFEST",
        });
      }
    };
    collectUnlisted(normalizedProfilesDir, "");

    let removedAnyForRun = false;
    for (const mEntry of manifestCheck.entries) {
      const checkRes = assertNoSymlinkAlongRelativePath(normalizedProfilesDir, mEntry.relativePath);
      const rawTarget = path.join(normalizedProfilesDir, ...mEntry.relativePath.split("/"));
      const normalizedTarget = assertPathWithin(normalizedProfilesDir, rawTarget, {
        allowEqual: false,
        label: "profileManifestEntry",
      });
      assertPathOutsideRepo(normalizedTarget, repoRoot);

      if (
        mEntry.disposition === PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE &&
        mEntry.closureStatus === CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED
      ) {
        if (checkRes.exists) {
          fs.rmSync(normalizedTarget, { recursive: true, force: true });
          removedProfileDirs.push(normalizedTarget);
          removedAnyForRun = true;
        }
      } else if (checkRes.exists) {
        preservedProfileDirs.push({
          runId: entry,
          relativePath: mEntry.relativePath,
          path: normalizedTarget,
          disposition: mEntry.disposition,
          closureStatus: mEntry.closureStatus,
          reason: "PROFILE_PRESERVED",
        });
      }
    }

    if (eligibleCount === 0 && !removedAnyForRun && manifestCheck.entries.length > 0) {
      skippedRuns.push({ runId: entry, reason: "ALL_PROFILES_PRESERVED" });
    } else {
      cleanedRuns.push(entry);
    }
  }

  return {
    runtimeRoot,
    removedProfileDirs,
    preservedProfileDirs,
    cleanedRuns,
    skippedRuns,
    preservedRuns,
  };
}
