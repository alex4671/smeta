import { expect, test } from "@playwright/test";

import { signOut, signUp } from "./helpers";

const SESSION_COOKIE = "starter.session_token";

test("issues a prefixed, HttpOnly session cookie that lasts seven days", async ({
  page,
  context,
}) => {
  await signUp(page);

  const cookie = (await context.cookies()).find(
    (entry) => entry.name === SESSION_COOKIE,
  );

  expect(cookie).toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
  // Local development runs over plain HTTP; production sets Secure.
  expect(cookie?.secure).toBe(false);

  const days = ((cookie?.expires ?? 0) * 1000 - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(6.9);
  expect(days).toBeLessThanOrEqual(7);
});

test("signing out clears the session cookie", async ({ page, context }) => {
  await signUp(page);

  await signOut(page);

  const cookie = (await context.cookies()).find(
    (entry) => entry.name === SESSION_COOKIE,
  );

  expect(cookie?.value ?? "").toBe("");
});
