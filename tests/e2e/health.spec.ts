import { expect, test } from "@playwright/test";

/**
 * The readiness probe is also the scheduler's heartbeat. The billing clock is
 * started from the server build's boot hook, so it is already running on a
 * fresh process with no authenticated traffic.
 */
test("reports a running billing clock before the first login", async ({
  request,
}) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    status: "ok",
    billing: { running: true, stale: false },
  });
});
