import {
  CONTEXT_CLOSURE_STATES,
  PROFILE_DISPOSITIONS,
  RUN_LIFECYCLE_STATES,
} from "../runtime-paths.mjs";

/**
 * Shared fail-closed BrowserContext lifecycle manager for all AUD-35/36 scenario runners.
 *
 * Guarantees:
 * 1. Never swallows `context.close()` errors without retaining failure evidence.
 * 2. Distinguishes `NO_CONTEXT_CREATED` (launch failed before context existed) from `CONTEXT_CLOSED`.
 * 3. Never marks a campaign `COMPLETED` unless >= 1 context was created and ALL created contexts
 *    closed cleanly with zero close failures and zero unexpected non-creations.
 * 4. Defers all `runtime.cleanupProfileDir()` calls until AFTER `runtime.markCompleted()` succeeds.
 *    On any failure or unverified closure, marks run `INCOMPLETE` and preserves profiles (`PROFILE_PRESERVED`).
 */
export function createCampaignContextLifecycle(runtime, { cleanupProfiles = true } = {}) {
  const sessions = [];
  let finalized = false;
  let finalSummary = null;

  function createSession({
    label = "session",
    profileDir = null,
    sessionTracker = null,
    expectedLaunchFailure = false,
  } = {}) {
    let context = null;
    let contextCreated = false;
    let closedAttempted = false;
    let contextClosed = false;
    let closureStatus = CONTEXT_CLOSURE_STATES.UNKNOWN;
    let closeError = null;
    let noContextReason = null;
    let profileDisposition = PROFILE_DISPOSITIONS.ACTIVE;

    const getOutcome = () => ({
      label,
      profileDir,
      expectedLaunchFailure: Boolean(expectedLaunchFailure),
      contextCreated,
      contextClosed,
      closureStatus,
      closeError,
      noContextReason,
      profileDisposition,
    });

    const sessionApi = {
      label,
      profileDir,
      attachContext(ctx) {
        if (!ctx) {
          throw new Error(`Session "${label}" cannot attach a null/undefined BrowserContext.`);
        }
        context = ctx;
        contextCreated = true;
        return sessionApi;
      },
      markNoContextCreated(reason = null) {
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
      setProfileDisposition(disposition) {
        profileDisposition = disposition;
      },
      getOutcome,
    };

    sessions.push(sessionApi);
    return sessionApi;
  }

  function finalize() {
    if (finalized) {
      return finalSummary;
    }
    finalized = true;

    const outcomes = sessions.map((s) => s.getOutcome());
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
      runtime.markCompleted({
        browserContextClosed: true,
        closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
        contextSummary,
      });

      const cleanedProfileDirs = [];
      const preservedProfileDirs = [];
      for (const s of sessions) {
        const out = s.getOutcome();
        if (!out.profileDir) continue;
        if (cleanupProfiles && out.closureStatus === CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED) {
          runtime.cleanupProfileDir(out.profileDir);
          s.setProfileDisposition(PROFILE_DISPOSITIONS.CLEANED_AFTER_COMPLETION);
          cleanedProfileDirs.push(out.profileDir);
        } else {
          s.setProfileDisposition(PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
          preservedProfileDirs.push(out.profileDir);
        }
      }

      const overallDisposition =
        preservedProfileDirs.length > 0 && cleanedProfileDirs.length === 0
          ? PROFILE_DISPOSITIONS.PROFILE_PRESERVED
          : cleanedProfileDirs.length > 0
            ? PROFILE_DISPOSITIONS.CLEANED_AFTER_COMPLETION
            : PROFILE_DISPOSITIONS.PROFILE_PRESERVED;

      finalSummary = {
        runStatus: RUN_LIFECYCLE_STATES.COMPLETED,
        closureStatus: CONTEXT_CLOSURE_STATES.CONTEXT_CLOSED,
        browserContextClosed: true,
        profileDisposition: overallDisposition,
        cleanedProfileDirs,
        preservedProfileDirs,
        closeErrors: [],
        contextSummary,
        sessions: sessions.map((s) => s.getOutcome()),
      };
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

    runtime.markIncomplete({
      closureStatus,
      reason,
      closeErrors: closeFailedEntries,
      contextSummary,
      profileDisposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
    });

    const preservedProfileDirs = [];
    for (const s of sessions) {
      const out = s.getOutcome();
      s.setProfileDisposition(PROFILE_DISPOSITIONS.PROFILE_PRESERVED);
      if (out.profileDir) {
        preservedProfileDirs.push(out.profileDir);
      }
    }

    finalSummary = {
      runStatus: RUN_LIFECYCLE_STATES.INCOMPLETE,
      closureStatus,
      browserContextClosed: false,
      reason,
      profileDisposition: PROFILE_DISPOSITIONS.PROFILE_PRESERVED,
      cleanedProfileDirs: [],
      preservedProfileDirs,
      closeErrors: closeFailedEntries,
      contextSummary,
      sessions: sessions.map((s) => s.getOutcome()),
    };
    return finalSummary;
  }

  return {
    createSession,
    finalize,
    getSessions: () => sessions.map((s) => s.getOutcome()),
  };
}
