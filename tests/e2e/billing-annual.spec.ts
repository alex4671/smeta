import { expect, test } from "@playwright/test";

import {
  businessAnnual,
  businessMonthly,
  formatPlanPrice,
  offerLabel,
  proAnnual,
  proMonthly,
} from "./billing-helpers";
import { signUp } from "./helpers";

/**
 * Annual billing. The suite runs with the default configuration, where annual
 * sales are on, so the yearly plan must appear next to the monthly one and the
 * server must still refuse a plan name that is not in its catalogue.
 */

test("offers the monthly and annual plans by default", async ({ page }) => {
  await signUp(page);
  await page.goto("/billing");

  await expect(
    page.getByText(formatPlanPrice(proMonthly), { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(formatPlanPrice(proAnnual), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(formatPlanPrice(businessMonthly), { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(formatPlanPrice(businessAnnual), { exact: true }),
  ).toBeVisible();

  // More than one plan, so the choice is a radio group rather than a hidden field.
  await expect(page.getByRole("radio")).toHaveCount(4);
  await expect(
    page.getByRole("radio", { name: offerLabel(proMonthly) }),
  ).toBeChecked();
  await expect(
    page.getByRole("radio", { name: offerLabel(proAnnual) }),
  ).not.toBeChecked();

  await expect(
    page.getByRole("button", { name: "Перейти к оплате" }),
  ).toBeVisible();
});

test("refuses a plan id that is not in the catalogue", async ({ page }) => {
  await signUp(page);

  // Tamper with the plan the form posts (React Router sends the hydrated
  // submission to /billing.data): the server, not the page, decides which
  // plans may be sold.
  await page.route("**/billing.data**", async (route) => {
    const body = route.request().postData() ?? "";

    await route.continue({
      postData: body.replace(/planId=[^&]*/, "planId=pro-lifetime"),
    });
  });

  await page.goto("/billing");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Перейти к оплате" }).click();

  await expect(page.getByRole("alert")).toContainText("Выберите тариф.");
  await expect(page).toHaveURL(/\/billing(\?.*)?$/);

  // The subscription did not move: the page still offers the monthly and
  // annual plans.
  await expect(
    page.getByRole("button", { name: "Перейти к оплате" }),
  ).toBeVisible();
  await expect(
    page.getByText(formatPlanPrice(proAnnual), { exact: true }),
  ).toBeVisible();
});
