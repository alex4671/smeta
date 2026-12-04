import { expect, test } from "@playwright/test";

import { E2E_BASE_URL } from "./env";

/**
 * The public content sprint: five SSR pages, their metadata, the Excel file
 * behind the download button and the sitemap entries that make them findable.
 */

const PAGES = [
  { path: "/shablony", h1: "Шаблоны смет для ремонта" },
  { path: "/shablony/smeta-v-excel", h1: "Шаблон сметы в Excel" },
  { path: "/shablony/smeta-pdf", h1: "Образец сметы в PDF" },
  { path: "/smeta-na-remont", h1: "Как составить смету на ремонт" },
  { path: "/dlya-brigad", h1: "Смета для бригады и прораба" },
] as const;

test("every content page is server-rendered with one H1 and metadata", async ({
  page,
}) => {
  for (const entry of PAGES) {
    const response = await page.goto(entry.path);

    expect(response?.status(), entry.path).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: entry.h1, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page).toHaveTitle(/Смета/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      /.+/,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "index, follow",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      E2E_BASE_URL + entry.path,
    );
    await expect(
      page.getByRole("link", { name: "Демо", exact: true }),
    ).toHaveAttribute("href", "/demo");
  }
});

test("content pages carry Article, FAQ and breadcrumb JSON-LD", async ({
  page,
}) => {
  for (const entry of PAGES) {
    await page.goto(entry.path);

    const jsonLd = await page
      .locator('script[type="application/ld+json"]')
      .allTextContents();
    const graph = jsonLd.join("\n");

    expect(graph, entry.path).toContain('"@type":"Article"');
    expect(graph, entry.path).toContain('"@type":"FAQPage"');
    expect(graph, entry.path).toContain('"@type":"BreadcrumbList"');
    expect(graph, entry.path).toContain('"datePublished":"2026-12-05"');
  }
});

test("the Excel template downloads as a spreadsheet with its own name", async ({
  page,
  request,
}) => {
  const response = await request.get("/templates/smeta-v-excel.xlsx");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe(
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  expect(response.url().endsWith("/templates/smeta-v-excel.xlsx")).toBe(true);

  const body = await response.body();

  expect(body.subarray(0, 2).toString()).toBe("PK");
  expect(body.byteLength).toBeGreaterThan(5_000);

  await page.goto("/shablony/smeta-v-excel");

  const download = page.getByRole("link", { name: "Скачать Excel" });

  await expect(download).toHaveAttribute(
    "href",
    "/templates/smeta-v-excel.xlsx",
  );
  await expect(download).toHaveAttribute("download", "smeta-v-excel.xlsx");
});

test("the PDF sample is reachable and embedded on the template page", async ({
  page,
  request,
}) => {
  const response = await request.get("/smeta-sample.pdf");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/pdf");

  await page.goto("/shablony/smeta-pdf");

  await expect(
    page.locator('iframe[title="Образец сметы в PDF"]'),
  ).toHaveAttribute("src", "/smeta-sample.pdf");
  await expect(page.getByRole("link", { name: "Скачать PDF" })).toHaveAttribute(
    "download",
    "smeta-sample.pdf",
  );
});

test("the sitemap lists every new page with a lastmod", async ({ request }) => {
  const response = await request.get("/sitemap.xml");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/xml");

  const xml = await response.text();

  for (const entry of PAGES) {
    expect(xml).toContain("<loc>" + E2E_BASE_URL + entry.path + "</loc>");
  }

  expect(xml).toContain("<lastmod>2026-12-05</lastmod>");
  expect(xml).not.toContain(E2E_BASE_URL + "//");
});

test("the landing and footer link to the templates and the guide", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("link", { name: "Шаблоны", exact: true }).first(),
  ).toHaveAttribute("href", "/shablony");
  await expect(
    page.getByRole("link", { name: "Смета на ремонт", exact: true }).first(),
  ).toHaveAttribute("href", "/smeta-na-remont");
  await expect(
    page.getByRole("link", { name: "Шаблоны смет", exact: true }),
  ).toHaveAttribute("href", "/shablony");
  await expect(
    page.getByRole("link", { name: "Как составить смету", exact: true }),
  ).toHaveAttribute("href", "/smeta-na-remont");
});

test("the guide keeps its table inside a 360 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/smeta-na-remont");

  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Как составить смету на ремонт",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Пример, подставьте свои цены")).toBeVisible();

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
});
