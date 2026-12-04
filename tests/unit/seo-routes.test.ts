import { describe, expect, it } from "vitest";

import { landingMeta } from "../../app/lib/landing/meta";
import { priceIndexCategoryMeta } from "../../app/lib/price-index/seo";
import { loader as robotsLoader } from "../../app/routes/robots[.]txt";
import {
  buildSitemap,
  sitemapDate,
  xmlEscape,
} from "../../app/lib/seo/sitemap";
import { trailingSlashRedirectUrl } from "../../app/lib/seo/trailing-slash";

function valueOf(tags: Array<Record<string, unknown>>, key: string): unknown {
  return tags.find((tag) => key in tag)?.[key];
}

function metaContent(
  tags: Array<Record<string, unknown>>,
  name: string,
): unknown {
  return tags.find((tag) => tag.name === name)?.content;
}

describe("robots.txt", () => {
  it("closes private paths, cleans tracking parameters and links the sitemap", async () => {
    const response = await robotsLoader({
      request: new Request("https://smeta.example/robots.txt"),
      params: {},
      context: {},
    } as never);
    const body = await response.text();

    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");

    for (const line of [
      "User-agent: *",
      "Allow: /",
      "Disallow: /api/",
      "Disallow: /s/",
      "Disallow: /audit/",
      "Disallow: /team/join/",
      "Disallow: /b/*/photos/",
      "Disallow: /verify-email",
      "Disallow: /forgot-password",
      "Disallow: /reset-password",
    ]) {
      expect(body).toContain(line);
    }

    expect(body).toContain(
      "Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&yclid&gclid&fbclid&from&ref /",
    );
    expect(body).toContain("Sitemap: https://smeta.example/sitemap.xml");
    expect(body).not.toMatch(/^Host:/m);
  });
});

describe("sitemap XML", () => {
  it("escapes every XML-sensitive character", () => {
    expect(xmlEscape("https://x.example/?a=1&b=<2>'\"")).toBe(
      "https://x.example/?a=1&amp;b=&lt;2&gt;&apos;&quot;",
    );
  });

  it("renders loc and calendar-date lastmod", () => {
    const xml = buildSitemap([
      {
        loc: "https://smeta.example/ceny?a=1&b=2",
        lastmod: sitemapDate(new Date("2026-12-04T10:20:30Z")),
      },
    ]);

    expect(xml).toContain("<loc>https://smeta.example/ceny?a=1&amp;b=2</loc>");
    expect(xml).toContain("<lastmod>2026-12-04</lastmod>");
  });
});

describe("trailing slash redirects", () => {
  it("redirects a GET path to its slashless form and keeps the query", () => {
    const url = trailingSlashRedirectUrl(
      new Request("https://smeta.example/ceny/moskva/?utm_source=x"),
    );

    expect(url?.toString()).toBe(
      "https://smeta.example/ceny/moskva?utm_source=x",
    );
  });

  it("leaves the root, non-GET methods, .well-known and static files alone", () => {
    expect(
      trailingSlashRedirectUrl(new Request("https://smeta.example/")),
    ).toBeNull();
    expect(
      trailingSlashRedirectUrl(
        new Request("https://smeta.example/ceny/", { method: "POST" }),
      ),
    ).toBeNull();
    expect(
      trailingSlashRedirectUrl(
        new Request("https://smeta.example/.well-known/assetlinks.json/"),
      ),
    ).toBeNull();
    expect(
      trailingSlashRedirectUrl(
        new Request("https://smeta.example/icons/icon-512.png/"),
      ),
    ).toBeNull();
    expect(
      trailingSlashRedirectUrl(new Request("https://smeta.example/assets/")),
    ).toBeNull();
  });
});

describe("public metadata", () => {
  it("gives the landing an indexable canonical without a query", () => {
    const tags = landingMeta({
      url: "https://smeta.example/?utm_source=yandex",
    }) as Array<Record<string, unknown>>;

    expect(metaContent(tags, "robots")).toBe("index, follow");
    expect(tags.find((tag) => tag.rel === "canonical")?.href).toBe(
      "https://smeta.example/",
    );
  });

  it("front-loads the category label instead of «Цены на Укладка»", () => {
    const tags = priceIndexCategoryMeta({
      regionName: "Москва",
      categoryLabel: "Укладка плитки",
      url: "https://smeta.example/ceny/moskva/ukladka-plitki",
      published: true,
      unit: "м²",
      medianMinor: 180_000,
      p25Minor: 150_000,
      p75Minor: 210_000,
      sampleCount: 20,
    }) as Array<Record<string, unknown>>;

    expect(valueOf(tags, "title")).toBe("Укладка плитки в Москве — цены за м²");
    expect(String(valueOf(tags, "title"))).not.toContain("Цены на Укладка");
  });
});
