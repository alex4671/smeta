import { expect, test, type APIRequestContext } from "@playwright/test";

import { seedResetToken, signUp, PASSWORD } from "./helpers";

const NEW_PASSWORD = "newpassword123";

/**
 * The second device is an API request context with its own cookie jar. That is
 * enough to prove a session was revoked: the same request is served the
 * dashboard before the revocation and redirected to login after it, without a
 * second browser context.
 */
async function signInOnAnotherDevice(
  request: APIRequestContext,
  email: string,
): Promise<void> {
  const response = await request.post("/login", {
    form: { email, password: PASSWORD },
    maxRedirects: 0,
  });

  expect(response.status()).toBe(302);
  expect(response.headers()["location"]).toMatch(/\/dashboard$/);
}

async function dashboardStatus(
  request: APIRequestContext,
  baseURL: string | undefined,
): Promise<{ status: number; path: string | null }> {
  const response = await request.get("/dashboard", { maxRedirects: 0 });
  const location = response.headers()["location"];

  return {
    status: response.status(),
    path: location ? new URL(location, baseURL).pathname : null,
  };
}

test("revokes another device's session", async ({ page, request, baseURL }) => {
  const email = await signUp(page);
  await signInOnAnotherDevice(request, email);

  expect(await dashboardStatus(request, baseURL)).toEqual({
    status: 200,
    path: null,
  });

  await page.goto("/account");
  await expect(page.getByText("Это устройство")).toBeVisible();
  await page.getByRole("button", { name: "Завершить", exact: true }).click();
  await expect(page.getByText("Сессия завершена.")).toBeVisible();

  expect(await dashboardStatus(request, baseURL)).toEqual({
    status: 302,
    path: "/login",
  });
});

test("signs out every other session at once", async ({
  page,
  request,
  baseURL,
}) => {
  const email = await signUp(page);
  await signInOnAnotherDevice(request, email);

  await page.goto("/account");
  await page.getByRole("button", { name: "Завершить другие сессии" }).click();
  await expect(page.getByText("Все остальные сессии завершены.")).toBeVisible();

  expect(await dashboardStatus(request, baseURL)).toEqual({
    status: 302,
    path: "/login",
  });

  // The device that performed the action keeps its own session.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("a password reset ends every existing session", async ({
  page,
  request,
  baseURL,
}) => {
  const email = await signUp(page);
  await signInOnAnotherDevice(request, email);

  await page.goto("/reset-password?token=" + seedResetToken(email));
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();
  await expect(page).toHaveURL(/\/login\?reset=1$/);

  expect(await dashboardStatus(request, baseURL)).toEqual({
    status: 302,
    path: "/login",
  });

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});

test("the reset does not change the password for a signed-in tab", async ({
  page,
}) => {
  const email = await signUp(page);
  const token = seedResetToken(email);

  await page.goto("/reset-password?token=" + token);
  await page.getByLabel(/^Новый пароль/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Подтвердите новый пароль/).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Сохранить новый пароль" }).click();

  await expect(page).toHaveURL(/\/login\?reset=1$/);

  await page.getByLabel("Электронная почта").fill(email);
  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page.getByRole("alert")).toBeVisible();

  await page
    .getByRole("textbox", { name: "Пароль", exact: true })
    .fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});
