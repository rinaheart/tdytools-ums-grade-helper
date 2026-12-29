import {
  CONTEXT_CLOSURE_STATES,
  PROFILE_DISPOSITIONS,
  PROFILE_MANIFEST_DISPOSITIONS,
  RUN_LIFECYCLE_STATES,
} from "../runtime-paths.mjs";

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

/**
 * Shared fail-closed BrowserContext lifecycle manager for all AUD-35/36 scenario runners.
 *
 * Guarantees:
 * 1. Never swallows `context.close()` errors without retaining failure evidence.
 * 2. Distinguishes `NO_CONTEXT_CREATED` (launch failed before context existed) from `CONTEXT_CLOSED`.
 * 3. Never marks a campaign `COMPLETED` unless >= 1 context was created and ALL created contexts
 *    closed cleanly with zero close failures and zero unexpected non-creations.
 * 4. Builds a validated relative-path `profileManifest` persisted into `run-state.json`:
 *    - `CLEANUP_ELIGIBLE`: only for sessions verified `CONTEXT_CLOSED` (and not `preserveProfile: true`).
 *    - `PROFILE_PRESERVED`: for `NO_CONTEXT_CREATED`, `CLOSE_FAILED`, `UNKNOWN`, `preserveProfile: true`,
 *      or any session belonging to an `INCOMPLETE` run.
 *    Automatic cleanup removes ONLY `CLEANUP_ELIGIBLE` profiles after `runtime.markCompleted()` succeeds.
 * 5. Locks lifecycle manager immediately upon `finalize()`: `createSession()`, `attachContext()`,
 *    `markNoContextCreated()`, and unattempted `closeContext()` all throw after finalization,
 *    and `finalSummary` is deep-frozen so repeated `finalize()` calls return identical state.
 */
export function createCampaignContextLifecycle(runtime, { cleanupProfiles = true } = {}) {
  const sessionRecords = [];
  let finalized = false;
  let finalSummary = null;

  function assertNotFinalized(actionLabel) {
    if (finalized) {
      throw new Error(
        `Refusing ${actionLabel}: campaign lifecycle for run "${runtime.runId}" is already finalized.`
      );
    }
  }

  function createSession({
    label = "session",
    profileDir = null,
    sessionTracker = null,
    expectedLaunchFailure = false,
    preserveProfile = false,
  } = {}) {
    assertNotFinalized(`createSession("${label}")`);

    let context = null;
    let contextCreated = false;
    let closedAttempted = false;
    let contextClosed = false;
    let closureStatus = CONTEXT_CLOSURE_STATES.UNKNOWN;
    let closeError = null;
    let noContextReason = null;
    let profileDisposition = PROFILE_DISPOSITIONS.ACTIVE;
    let manifestDisposition = null;

    const getOutcome = () => ({
      label,
      profileDir,
      expectedLaunchFailure: Boolean(expectedLaunchFailure),
      preserveProfile: Boolean(preserveProfile),
      contextCreated,
      contextClosed,
      closureStatus,
      closeError,
      noContextReason,
      profileDisposition,
      manifestDisposition,
    });

    const sessionApi = {
      label,
      profileDir,
      attachContext(ctx) {
        assertNotFinalized(`attachContext("${label}")`);
        if (!ctx) {
          throw new Error(`Session "${label}" cannot attach a null/undefined BrowserContext.`);
        }
        context = ctx;
        contextCreated = true;
        return sessionApi;
      },
      markNoContextCreated(reason = null) {
        assertNotFinalized(`markNoContextCreated("${label}")`);
        if (contextCreated) {
          throw new Error(
            `Session "${label}" cannot mark NO_CONTEXT_CREATED after a BrowserContext was already created.`
          );
        }
        closedAttempted = true;
        contextClosed = false;
        closureStatus = CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED;
        noContextReason = reason !== null && reason !== undefined ? String(reason) : null;
        closeError = null;
        profileDisposition = PROFILE_DISPOSITIONS.PROFILE_PRESERVED;
        if (sessionTracker && typeof sessionTracker.markEnd === "function") {
          sessionTracker.markEnd({
            closed: false,
            closureStatus: CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED,
            closeError: null,
          });
        }
        return getOutcome();
      },
      async closeContext({ beforeClose = null } = {}) {
        if (closedAttempted) {
          return getOutcome();
        }
        assertNotFinalized(`closeContext("${label}")`);
        closedAttempted = true;

        if (!contextCreated || !context) {
          contextClosed = false;
          closureStatus = CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED;
          profileDisposition = PROFILE_DISPOSITIONS.PROFILE_PRESERVED;
          if (sessionTracker && typeof sessionTracker.markEnd === "function") {
            sessionTracker.markEnd({
              closed: false,
              closureStatus: CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED,
              closeError: null,
            });
          }
          return getOutcome();
        }

        if (typeof beforeClose === "function") {
          try {
            await beforeClose(context);
          } catch (_) {
            // Non-fatal telemetry capture before closing context
          }
        }

        try {
          await context.close();
          contextClosed = true;
          closureStatus = CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED;
          closeError = null;
          profileDisposition = PROFILE_DISPOSITIONS.ACTIVE;
          if (sessionTracker && typeof sessionTracker.markEnd === "function") {
            sessionTracker.markEnd({
              closed: true,
              closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
              closeError: null,
            });
          }
        } catch (err) {
          contextClosed = false;
          closureStatus = CONTEXT_CLOSURE_STATES.CLOSE_FAILED;
          closeError = err?.message || String(err);
          profileDisposition = PROFILE_DISPOSITIONS.PROFILE_PRESERVED;
          if (sessionTracker && typeof sessionTracker.markEnd === "function") {
            sessionTracker.markEnd({
              closed: false,
              closureStatus: CONTEXT_CLOSURE_STATES.CLOSE_FAILED,
              closeError,
            });
          }
        }

        return getOutcome();
      },
      getOutcome,
    };

    // Keep state mutators strictly private to this lifecycle manager so callers cannot
    // alter dispositions after finalization.
    sessionRecords.push({
      api: sessionApi,
      getOutcome,
      setProfileDisposition(disposition) {
        profileDisposition = disposition;
      },
      setManifestDisposition(disposition) {
        manifestDisposition = disposition;
      },
    });
    return sessionApi;
  }

  function finalize() {
    if (finalized) {
      return finalSummary;
    }
    finalized = true;

    const outcomes = sessionRecords.map((r) => r.getOutcome());
    const createdCount = outcomes.filter((o) => o.contextCreated).length;
    const closedCount = outcomes.filter(
      (o) => o.contextCreated && o.closureStatus === CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED
    ).length;
    const closeFailedEntries = outcomes
      .filter((o) => o.closureStatus === CONTEXT_CLOSURE_STATES.CLOSE_FAILED)
      .map((o) => ({ label: o.label, profileDir: o.profileDir, error: o.closeError }));
    const closeFailedCount = closeFailedEntries.length;
    const unclosedCount = outcomes.filter(
      (o) => o.contextCreated && o.closureStatus !== CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED
    ).length;
    const unexpectedNoContextCount = outcomes.filter(
      (o) => !o.contextCreated && !o.expectedLaunchFailure
    ).length;
    const noContextCreatedCount = outcomes.filter(
      (o) => o.closureStatus === CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED || !o.contextCreated
    ).length;

    const contextSummary = {
      createdCount,
      closedCount,
      closeFailedCount,
      noContextCreatedCount,
      unclosedCount,
    };

    const canComplete =
      createdCount > 0 &&
      closedCount === createdCount &&
      closeFailedCount === 0 &&
      unclosedCount === 0 &&
      unexpectedNoContextCount === 0;

    if (canComplete) {
      const profileManifest = [];
      const seenRelPaths = new Set();
      const recordManifestByIdx = new Map();

      for (let i = 0; i < sessionRecords.length; i += 1) {
        const rec = sessionRecords[i];
        const out = rec.getOutcome();
        if (!out.profileDir) continue;
        const relativePath = runtime.getProfileRelativePath(out.profileDir);
        const isEligible =
          out.closureStatus === CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED && !out.preserveProfile;
        const mDisp = isEligible
          ? PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE
          : PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED;

        rec.setManifestDisposition(mDisp);
        recordManifestByIdx.set(i, mDisp);

        if (!seenRelPaths.has(relativePath)) {
          seenRelPaths.add(relativePath);
          profileManifest.push({
            relativePath,
            disposition: mDisp,
            closureStatus: out.closureStatus,
          });
        }
      }

      const hasPreservedManifestEntry = profileManifest.some(
        (m) => m.disposition === PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED
      );

      runtime.markCompleted({
        browserContextClosed: true,
        closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
        contextSummary,
        profileManifest,
        profileDisposition: hasPreservedManifestEntry
          ? PROFILE_DISPOSITIONS.PROFILE_PRESERVED
          : PROFILE_DISPOSITIONS.CLEANUP_ELIGIBLE,
      });

      const cleanedProfileDirs = [];
      const deferredCleanupProfileDirs = [];
      const preservedProfileDirs = [];
      for (let i = 0; i < sessionRecords.length; i += 1) {
        const rec = sessionRecords[i];
        const out = rec.getOutcome();
        if (!out.profileDir) continue;
        const mDisp = recordManifestByIdx.get(i);
        if (mDisp === PROFILE_MANIFEST_DISPOSITIONS.CLEANUP_ELIGIBLE) {
          if (cleanupProfiles) {
            runtime.cleanupProfileDir(out.profileDir);
            rec.setProfileDisposition(PROFILE_DISPOSITIONS.CLEANED_AFTER_COMPLETION);
            cleanedProfileDirs.push(out.profileDir);
          } else {
            rec.setProfileDisposition(PROFILE_DISPOSITIONS.CLEANUP_ELIGIBLE);
            deferredCleanupProfileDirs.push(out.profileDir);
          }
        } else {
          rec.setProfileDisposition(PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
          preservedProfileDirs.push(out.profileDir);
        }
      }

      const overallDisposition =
        preservedProfileDirs.length > 0
          ? PROFILE_DISPOSITIONS.PROFILE_PRESERVED
          : cleanedProfileDirs.length > 0
            ? PROFILE_DISPOSITIONS.CLEANED_AFTER_COMPLETION
            : deferredCleanupProfileDirs.length > 0
              ? PROFILE_DISPOSITIONS.CLEANUP_ELIGIBLE
              : PROFILE_DISPOSITIONS.PROFILE_PRESERVED;

      finalSummary = deepFreeze({
        runStatus: RUN_LIFECYCLE_STATES.COMPLETED,
        closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
        browserContextClosed: true,
        profileDisposition: overallDisposition,
        profileManifest,
        cleanedProfileDirs,
        deferredCleanupProfileDirs,
        preservedProfileDirs,
        closeErrors: [],
        contextSummary,
        sessions: sessionRecords.map((r) => r.getOutcome()),
      });
      return finalSummary;
    }

    let closureStatus;
    let reason;
    if (closeFailedCount > 0) {
      closureStatus = CONTEXT_CLOSURE_STATES.CLOSE_FAILED;
      reason = `${closeFailedCount} BrowserContext close() call(s) failed; profiles preserved.`;
    } else if (unclosedCount > 0) {
      closureStatus = CONTEXT_CLOSURE_STATES.UNKNOWN;
      reason = `${unclosedCount} created BrowserContext(s) do not have confirmed closure; profiles preserved.`;
    } else {
      closureStatus = CONTEXT_CLOSURE_STATES.NO_CONTEXT_CREATED;
      reason =
        createdCount === 0
          ? "No BrowserContext was created (NO_CONTEXT_CREATED); cannot mark CONTEXT_CLOSED."
          : `${unexpectedNoContextCount} session(s) failed to create a BrowserContext (NO_CONTEXT_CREATED).`;
    }

    const profileManifest = [];
    const seenRelPaths = new Set();
    for (const rec of sessionRecords) {
      const out = rec.getOutcome();
      rec.setProfileDisposition(PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
      if (!out.profileDir) continue;
      rec.setManifestDisposition(PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED);
      const relativePath = runtime.getProfileRelativePath(out.profileDir);
      if (!seenRelPaths.has(relativePath)) {
        seenRelPaths.add(relativePath);
        profileManifest.push({
          relativePath,
          disposition: PROFILE_MANIFEST_DISPOSITIONS.PROFILE_PRESERVED,
          closureStatus: out.closureStatus,
        });
      }
    }

    runtime.markIncomplete({
      closureStatus,
      reason,
      closeErrors: closeFailedEntries,
      contextSummary,
      profileDisposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
      profileManifest,
    });

    const preservedProfileDirs = [];
    for (const rec of sessionRecords) {
      const out = rec.getOutcome();
      if (out.profileDir) {
        preservedProfileDirs.push(out.profileDir);
      }
    }

    finalSummary = deepFreeze({
      runStatus: RUN_LIFECYCLE_STATES.INCOMPLETE,
      closureStatus,
      browserContextClosed: false,
      reason,
      profileDisposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
      profileManifest,
      cleanedProfileDirs: [],
      deferredCleanupProfileDirs: [],
      preservedProfileDirs,
      closeErrors: closeFailedEntries,
      contextSummary,
      sessions: sessionRecords.map((r) => r.getOutcome()),
    });
    return finalSummary;
  }

  return {
    createSession,
    finalize,
    isFinalized: () => finalized,
    getSessions: () => sessionRecords.map((r) => r.getOutcome()),
  };
}
