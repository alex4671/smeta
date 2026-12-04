import { eq } from "drizzle-orm";

import type { Route } from "./+types/sitemap[.]xml";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { allows } from "../lib/billing/entitlements";
import { getBrandSettings } from "../lib/brand/brand-settings.server";
import { brigadePage } from "../lib/db/brigade-schema";
import { db } from "../lib/db/db.server";
import { priceIndexAggregate } from "../lib/db/price-index-schema";
import { isPriceIndexPublished } from "../lib/price-index/aggregate";
import { findRegion } from "../lib/price-index/regions";
import { contentSitemapEntries } from "../lib/seo/content";
import { publicOrigin } from "../lib/seo/origin.server";
import {
  buildSitemap,
  sitemapDate,
  type SitemapEntry,
} from "../lib/seo/sitemap";

type RegionEntry = {
  lastmod: Date;
  categories: Map<string, Date>;
};

function later(current: Date | undefined, next: Date): Date {
  return current && current.getTime() >= next.getTime() ? current : next;
}

export async function loader({ request }: Route.LoaderArgs) {
  const origin = publicOrigin(request);
  const entries: SitemapEntry[] = [];
  const rows = await db.select().from(priceIndexAggregate);
  const regions = new Map<string, RegionEntry>();

  for (const row of rows) {
    if (!isPriceIndexPublished(row)) continue;

    const region = findRegion(row.region);

    if (!region) continue;

    const current = regions.get(region.code) ?? {
      lastmod: row.updatedAt,
      categories: new Map<string, Date>(),
    };

    current.lastmod = later(current.lastmod, row.updatedAt);
    current.categories.set(
      row.categorySlug,
      later(current.categories.get(row.categorySlug), row.updatedAt),
    );
    regions.set(region.code, current);
  }

  entries.push(
    { loc: origin + "/" },
    { loc: origin + "/demo" },
    { loc: origin + "/audit" },
    ...contentSitemapEntries(origin),
  );

  if (regions.size > 0) {
    entries.push({ loc: origin + "/ceny" });
  }

  for (const [code, region] of regions) {
    entries.push({
      loc: origin + "/ceny/" + code,
      lastmod: sitemapDate(region.lastmod),
    });

    for (const [category, updatedAt] of region.categories) {
      entries.push({
        loc: origin + "/ceny/" + code + "/" + category,
        lastmod: sitemapDate(updatedAt),
      });
    }
  }

  const pages = await db
    .select({
      slug: brigadePage.slug,
      userId: brigadePage.userId,
      updatedAt: brigadePage.updatedAt,
    })
    .from(brigadePage)
    .where(eq(brigadePage.enabled, true));

  for (const page of pages) {
    const entitlements = await getEntitlements(page.userId);

    if (!allows(entitlements, "publicPage")) continue;

    const brand = await getBrandSettings(page.userId);

    // A verified custom domain is the page's canonical host. Listing the same
    // page under the main domain would create the duplicate this split avoids.
    if (
      brand?.customDomain &&
      brand.domainVerifiedAt &&
      allows(entitlements, "whiteLabel")
    ) {
      continue;
    }

    entries.push({
      loc: origin + "/b/" + page.slug,
      lastmod: sitemapDate(page.updatedAt),
    });
  }

  return new Response(buildSitemap(entries), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
