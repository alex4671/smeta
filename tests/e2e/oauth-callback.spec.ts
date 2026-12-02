import { expect, test } from "@playwright/test";

/**
 * The callback is the only Better Auth HTTP route mounted. A request without
 * the state cookie must go back to the login page with an OAuth message, not
 * the provider's raw error or a 500.
 */
test("a Yandex callback without a state cookie returns to login", async ({
  request,
}) => {
  const response = await request.get(
    "/api/auth/callback/yandex?code=stale&state=stale",
    { maxRedirects: 0 },
  );

  expect(response.status()).toBe(302);

  const location = response.headers()["location"] ?? "";
  expect(location).toContain("/login?oauth=error");
  expect(location).toContain("error=state_mismatch");
});
