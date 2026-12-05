import { afterEach, describe, expect, it, vi } from "vitest";

import { GUIDES } from "../../app/content/guides";
import { GUIDE_AUTHOR, type Guide } from "../../app/content/guides/types";
import {
  contentJsonLd,
  contentMeta,
  contentSitemapEntries,
} from "../../app/lib/seo/content";
import { canonicalUrl } from "../../app/lib/seo/origin.server";
import { buildSitemap } from "../../app/lib/seo/sitemap";

const SITE_ORIGIN = "https://smeta.example";

afterEach(() => {
  vi.unstubAllEnvs();
});

function tagsOf(guide: Guide, url = SITE_ORIGIN + guide.path) {
  return contentMeta({ url, guide }) as Array<Record<string, unknown>>;
}

function metaContent(
  tags: Array<Record<string, unknown>>,
  name: string,
): unknown {
  return tags.find((tag) => tag.name === name)?.content;
}

function nodesOf(guide: Guide, url = SITE_ORIGIN + guide.path) {
  return contentJsonLd({ url, guide }) as Array<Record<string, unknown>>;
}

function nodeOfType(
  nodes: Array<Record<string, unknown>>,
  type: string,
): Record<string, unknown> {
  const node = nodes.find((entry) => entry["@type"] === type);

  if (!node) throw new Error("No JSON-LD node of type " + type);

  return node;
}

describe("guide structure", () => {
  it("has unique slugs and paths", () => {
    expect(new Set(GUIDES.map((guide) => guide.slug)).size).toBe(GUIDES.length);
    expect(new Set(GUIDES.map((guide) => guide.path)).size).toBe(GUIDES.length);
  });

  for (const guide of GUIDES) {
    it(`${guide.slug}: stays within the search snippet limits`, () => {
      expect(guide.title.length).toBeLessThanOrEqual(60);
      expect(guide.description.length).toBeLessThanOrEqual(150);
      expect(guide.title.length).toBeGreaterThan(10);
      expect(guide.description.length).toBeGreaterThan(40);
    });

    it(`${guide.slug}: has one H1, an author and the publication dates`, () => {
      expect(guide.h1.trim()).not.toBe("");
      expect(guide.h1).not.toContain("\n");
      expect(guide.author).toBe(GUIDE_AUTHOR);
      expect(guide.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(guide.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(guide.updatedAt >= guide.publishedAt).toBe(true);
    });

    it(`${guide.slug}: has sections with content and consistent tables`, () => {
      expect(guide.sections.length).toBeGreaterThanOrEqual(3);
      expect(
        guide.sections.every((section) =>
          Boolean(
            section.paragraphs?.length ||
            section.bullets?.length ||
            section.table ||
            section.callout,
          ),
        ),
      ).toBe(true);
      expect(
        guide.sections.every((section) => section.heading.trim() !== ""),
      ).toBe(true);

      const tables = guide.sections.flatMap((section) =>
        section.table ? [section.table] : [],
      );

      for (const table of tables) {
        for (const row of table.rows) {
          expect(row).toHaveLength(table.headers.length);
        }
      }
    });

    it(`${guide.slug}: has 3–5 questions and 2–4 related links`, () => {
      expect(guide.faq.length).toBeGreaterThanOrEqual(3);
      expect(guide.faq.length).toBeLessThanOrEqual(5);
      expect(guide.faq.every((entry) => entry.question.trim() !== "")).toBe(
        true,
      );
      expect(guide.faq.every((entry) => entry.answer.trim().length > 20)).toBe(
        true,
      );

      expect(guide.related.length).toBeGreaterThanOrEqual(2);
      expect(guide.related.length).toBeLessThanOrEqual(4);
    });

    it(`${guide.slug}: links only to pages this sprint publishes`, () => {
      const known = new Set([
        ...GUIDES.map((entry) => entry.path),
        "/demo",
        "/signup",
        "/",
      ]);

      expect(guide.related.every((link) => known.has(link.href))).toBe(true);
      expect(guide.breadcrumbs[0]?.path).toBe("/");
      expect(guide.breadcrumbs.at(-1)?.path).toBe(guide.path);
      expect(guide.breadcrumbs.every((crumb) => known.has(crumb.path))).toBe(
        true,
      );
    });
  }
});

describe("content meta", () => {
  it("uses the guide title and description", () => {
    const guide = GUIDES[0];
    const tags = tagsOf(guide);

    expect(tags).toContainEqual({ title: guide.title });
    expect(metaContent(tags, "description")).toBe(guide.description);
    expect(metaContent(tags, "robots")).toBe("index, follow");
  });

  it("keeps the canonical free of a query and a trailing slash", () => {
    vi.stubEnv("PUBLIC_ORIGIN", SITE_ORIGIN);
    vi.stubEnv("BETTER_AUTH_URL", "");

    const guide = GUIDES[0];
    const url = canonicalUrl(
      new Request("https://request.example" + guide.path + "/?utm_source=x"),
      guide.path,
    );
    const tags = tagsOf(guide, url);
    const canonical = tags.find((tag) => tag.rel === "canonical");

    expect(canonical?.href).toBe(SITE_ORIGIN + guide.path);
  });

  it("normalises a query even when the caller passes one", () => {
    const guide = GUIDES[0];
    const tags = tagsOf(guide, SITE_ORIGIN + guide.path + "?yclid=1");
    const canonical = tags.find((tag) => tag.rel === "canonical");

    expect(canonical?.href).toBe(SITE_ORIGIN + guide.path);
  });

  it("omits absolute tags when the URL is unusable", () => {
    const guide = GUIDES[0];
    const tags = tagsOf(guide, "not a url");

    expect(tags.some((tag) => tag.rel === "canonical")).toBe(false);
    expect(tags.some((tag) => tag.property === "og:url")).toBe(false);
  });
});

describe("content JSON-LD", () => {
  it("describes the article with its author and both dates", () => {
    const guide = GUIDES[0];
    const article = nodeOfType(nodesOf(guide), "Article");

    expect(article.headline).toBe(guide.h1);
    expect(article.datePublished).toBe(guide.publishedAt);
    expect(article.dateModified).toBe(guide.updatedAt);
    expect(article.inLanguage).toBe("ru-RU");
    expect(article.author).toMatchObject({ name: GUIDE_AUTHOR });
    expect(article.mainEntityOfPage).toMatchObject({
      "@id": SITE_ORIGIN + guide.path,
    });
  });

  it("renders every FAQ entry", () => {
    const guide = GUIDES[0];
    const faq = nodeOfType(nodesOf(guide), "FAQPage");

    expect(faq.mainEntity).toHaveLength(guide.faq.length);
    expect(faq.mainEntity).toContainEqual({
      "@type": "Question",
      name: guide.faq[0].question,
      acceptedAnswer: { "@type": "Answer", text: guide.faq[0].answer },
    });
  });

  it("builds a breadcrumb list with absolute item URLs", () => {
    const guide = GUIDES[0];
    const breadcrumbs = nodeOfType(nodesOf(guide), "BreadcrumbList");
    const items = breadcrumbs.itemListElement as Array<Record<string, unknown>>;

    expect(items).toHaveLength(guide.breadcrumbs.length);
    expect(items[0]).toMatchObject({
      position: 1,
      name: "Главная",
      item: SITE_ORIGIN + "/",
    });
    expect(items.at(-1)).toMatchObject({
      name: guide.breadcrumbs.at(-1)?.name,
      item: SITE_ORIGIN + guide.path,
    });
  });

  it("returns no graph when the URL is unusable", () => {
    expect(nodesOf(GUIDES[0], "not a url")).toEqual([]);
  });
});

describe("content sitemap", () => {
  it("lists every guide once with its update date", () => {
    const entries = contentSitemapEntries(SITE_ORIGIN);
    const locs = entries.map((entry) => entry.loc);

    expect(locs).toHaveLength(GUIDES.length);
    expect(new Set(locs).size).toBe(GUIDES.length);

    for (const guide of GUIDES) {
      expect(entries).toContainEqual({
        loc: SITE_ORIGIN + guide.path,
        lastmod: guide.updatedAt,
      });
    }
  });

  it("produces valid sitemap XML with a lastmod for every guide", () => {
    const xml = buildSitemap(contentSitemapEntries(SITE_ORIGIN + "/"));

    for (const guide of GUIDES) {
      expect(xml).toContain("<loc>" + SITE_ORIGIN + guide.path + "</loc>");
    }

    const guidesPerDate = new Map<string, number>();

    for (const guide of GUIDES) {
      guidesPerDate.set(
        guide.updatedAt,
        (guidesPerDate.get(guide.updatedAt) ?? 0) + 1,
      );
    }

    for (const [date, count] of guidesPerDate) {
      expect(
        xml.match(new RegExp(`<lastmod>${date}</lastmod>`, "g")),
      ).toHaveLength(count);
    }

    expect(xml.match(/<lastmod>/g)).toHaveLength(GUIDES.length);
    expect(xml).not.toContain(SITE_ORIGIN + "//");
  });
});
