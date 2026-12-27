/**
 * Layer 1 HTTP(S) defense: Playwright context.route("**\/*", handler) with strict allowlist.
 *
 * Rules:
 * - Registered on BrowserContext BEFORE any page creation or navigation.
 * - Explicit GET URL allowlist fulfilled strictly from in-memory fixtures.
 * - ZERO route.continue() branch anywhere.
 * - Any POST attempt is immediately aborted, recorded, and triggers onPostDetected().
 * - Every non-allowlisted URL (including https://blocked.invalid/ and any subresource)
 *   is immediately aborted via route.abort("blockedbyclient").
 */
export async function attachStrictRouteIsolation(context, options) {
  const { scenarioLabel, allowlist, onPostDetected } = options;

  const routeLog = [];
  const postAttempts = [];

  await context.route("**/*", async (route) => {
    const req = route.request();
    const method = (req.method() || "GET").toUpperCase();
    const url = req.url();
    const resourceType = req.resourceType();
    const timestamp = new Date().toISOString();

    // Hard 0-POST policy: never allow POST, halt and flag immediately.
    if (method === "POST") {
      const entry = {
        timestamp,
        layer: "playwright-route",
        scenario: scenarioLabel,
        method,
        url,
        resourceType,
        decision: "POST_BLOCKED",
        status: null,
      };
      routeLog.push(entry);
      postAttempts.push(entry);
      await route.abort("blockedbyclient");
      if (typeof onPostDetected === "function") {
        onPostDetected(entry);
      }
      return;
    }

    // Explicit GET allowlist -> fulfill strictly from memory (never route.continue).
    if (method === "GET" && allowlist.has(url)) {
      const fixture = allowlist.get(url);
      routeLog.push({
        timestamp,
        layer: "playwright-route",
        scenario: scenarioLabel,
        method,
        url,
        resourceType,
        decision: "FULFILLED",
        status: fixture.status,
      });
      await route.fulfill({
        status: fixture.status,
        contentType: fixture.contentType,
        headers: fixture.headers,
        body: fixture.body,
      });
      return;
    }

    // Everything outside explicit allowlist is aborted.
    routeLog.push({
      timestamp,
      layer: "playwright-route",
      scenario: scenarioLabel,
      method,
      url,
      resourceType,
      decision: "ABORTED",
      status: null,
    });
    await route.abort("blockedbyclient");
  });

  return {
    getRouteLog: () => routeLog.map((e) => ({ ...e })),
    getPostAttempts: () => postAttempts.map((e) => ({ ...e })),
    getSummary: () => ({
      totalIntercepted: routeLog.length,
      fulfilledCount: routeLog.filter((e) => e.decision === "FULFILLED").length,
      abortedCount: routeLog.filter((e) => e.decision === "ABORTED").length,
      postAttemptCount: postAttempts.length,
      // Because route.continue() does not exist in this handler, zero requests pass to external network.
      successfulExternalHttpRequests: 0,
      successfulProductionRequests: 0,
    }),
  };
}
