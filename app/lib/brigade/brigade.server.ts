import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import type { BrandView } from "../brand/brand";
import { loadBrand } from "../brand/brand-settings.server";
import type { PdfProfileSource } from "../estimates/pdf-view";
import { db } from "../db/db.server";
import {
  brigadeLead,
  brigadePage,
  brigadePortfolioObject,
  brigadeReview,
} from "../db/brigade-schema";
import { siteObject } from "../db/clients-schema";
import { estimate, estimateAttachment } from "../db/estimates-schema";
import { priceItem } from "../db/price-list-schema";
import { user } from "../db/schema";
import { formatRuDate } from "../utils/dates";
import { formatRub } from "../utils/money";
import type { LeadInput, PageSettingsInput, ReviewInput } from "./inputs";
import { normalizeSlugInput, validateSlug } from "./slug";

/**
 * Persistence and the public read model for the brigade page.
 *
 * The page row stores only the address, the switches and the description. The
 * public view joins the name and contacts from the profile, the highlights
 * from the price list, the portfolio from the owner's selected objects and
 * the client-visible photos of their completed estimates, and the reviews
 * from their own table. Nothing is copied, so a price edit, a new photo or a
 * profile change appears on the next request.
 *
 * Every write is scoped to the owner, and a foreign id reads as missing.
 */

export type BrigadePageRow = typeof brigadePage.$inferSelect;
export type BrigadeLeadRow = typeof brigadeLead.$inferSelect;
export type BrigadeReviewRow = typeof brigadeReview.$inferSelect;

export const PRICE_HIGHLIGHTS_LIMIT = 8;
export const PORTFOLIO_PHOTOS_LIMIT = 6;
export const PUBLIC_REVIEWS_LIMIT = 24;
export const LEAD_INBOX_LIMIT = 50;

export type BrigadeSettingsResult =
  | { ok: true; page: BrigadePageRow }
  | { ok: false; error: string };

export type BrigadeMutationResult = { ok: true } | { ok: false; error: string };

export async function getPageForUser(
  userId: string,
): Promise<BrigadePageRow | null> {
  const [row] = await db
    .select()
    .from(brigadePage)
    .where(eq(brigadePage.userId, userId))
    .limit(1);

  return row ?? null;
}

/** Another owner's slug is taken; the current owner's own slug is not. */
export async function isSlugTaken(
  slug: string,
  exceptUserId?: string,
): Promise<boolean> {
  const normalized = normalizeSlugInput(slug);

  if (normalized.length === 0) return false;

  const conditions = [eq(brigadePage.slug, normalized)];

  if (exceptUserId !== undefined) {
    conditions.push(ne(brigadePage.userId, exceptUserId));
  }

  const [row] = await db
    .select({ id: brigadePage.id })
    .from(brigadePage)
    .where(and(...conditions))
    .limit(1);

  return Boolean(row);
}

function slugConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";

  return message.includes("brigade_page.slug");
}

/**
 * Create or update the one page of an owner. The slug is validated here even
 * though the form already validated it, and a collision is reported as a
 * sentence instead of a server error.
 */
export async function savePageSettings(
  userId: string,
  input: PageSettingsInput,
): Promise<BrigadeSettingsResult> {
  const slug = validateSlug(input.slug);

  if (!slug.ok) return { ok: false, error: slug.error };

  if (await isSlugTaken(slug.slug, userId)) {
    return { ok: false, error: "Этот адрес уже занят. Выберите другой." };
  }

  const values = {
    slug: slug.slug,
    enabled: input.enabled,
    description: input.description,
    showPrices: input.showPrices,
    showPortfolio: input.showPortfolio,
    showReviews: input.showReviews,
    showContacts: input.showContacts,
    showLeadForm: input.showLeadForm,
    showPhone: input.showPhone,
    showEmail: input.showEmail,
    showAddress: input.showAddress,
  };

  try {
    const page = db.transaction((tx) => {
      const [existing] = tx
        .select({ id: brigadePage.id })
        .from(brigadePage)
        .where(eq(brigadePage.userId, userId))
        .limit(1)
        .all();

      if (existing) {
        const [row] = tx
          .update(brigadePage)
          .set(values)
          .where(eq(brigadePage.id, existing.id))
          .returning()
          .all();

        return row ?? null;
      }

      const [row] = tx
        .insert(brigadePage)
        .values({ id: randomUUID(), userId, ...values })
        .returning()
        .all();

      return row ?? null;
    });

    if (!page) return { ok: false, error: "Не удалось сохранить страницу." };

    return { ok: true, page };
  } catch (error) {
    if (slugConflict(error)) {
      return { ok: false, error: "Этот адрес уже занят. Выберите другой." };
    }

    throw error;
  }
}

export async function listReviews(userId: string): Promise<BrigadeReviewRow[]> {
  return db
    .select()
    .from(brigadeReview)
    .where(eq(brigadeReview.userId, userId))
    .orderBy(desc(brigadeReview.createdAt), desc(brigadeReview.id));
}

export async function createReview(
  userId: string,
  input: ReviewInput,
): Promise<BrigadeReviewRow> {
  const [row] = await db
    .insert(brigadeReview)
    .values({
      id: randomUUID(),
      userId,
      authorName: input.authorName,
      text: input.text,
    })
    .returning();

  return row!;
}

export async function updateReview(
  userId: string,
  reviewId: string,
  input: ReviewInput,
): Promise<boolean> {
  const result = await db
    .update(brigadeReview)
    .set({ authorName: input.authorName, text: input.text })
    .where(
      and(eq(brigadeReview.id, reviewId), eq(brigadeReview.userId, userId)),
    )
    .run();

  return result.changes > 0;
}

export async function deleteReview(
  userId: string,
  reviewId: string,
): Promise<boolean> {
  const result = await db
    .delete(brigadeReview)
    .where(
      and(eq(brigadeReview.id, reviewId), eq(brigadeReview.userId, userId)),
    )
    .run();

  return result.changes > 0;
}

export type PortfolioCandidate = {
  id: string;
  name: string;
  address: string | null;
  completedEstimates: number;
  photoCount: number;
};

/**
 * Objects that finished at least one estimate. The public page shows only
 * completed work, so an object with no completed estimate cannot be chosen.
 */
export async function listPortfolioCandidates(
  userId: string,
): Promise<PortfolioCandidate[]> {
  const rows = await db
    .select({
      id: siteObject.id,
      name: siteObject.name,
      address: siteObject.address,
      completedEstimates: sql<number>`count(distinct ${estimate.id})`,
      photoCount: sql<number>`count(distinct ${estimateAttachment.id})`,
    })
    .from(siteObject)
    .innerJoin(
      estimate,
      and(
        eq(estimate.objectId, siteObject.id),
        eq(estimate.status, "completed"),
      ),
    )
    .leftJoin(
      estimateAttachment,
      and(
        eq(estimateAttachment.estimateId, estimate.id),
        eq(estimateAttachment.clientVisible, true),
      ),
    )
    .where(eq(siteObject.userId, userId))
    .groupBy(siteObject.id)
    .orderBy(asc(siteObject.name), asc(siteObject.id));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    completedEstimates: Number(row.completedEstimates),
    photoCount: Number(row.photoCount),
  }));
}

export async function listSelectedObjectIds(userId: string): Promise<string[]> {
  const rows = await db
    .select({ objectId: brigadePortfolioObject.objectId })
    .from(brigadePortfolioObject)
    .where(eq(brigadePortfolioObject.userId, userId))
    .orderBy(
      asc(brigadePortfolioObject.position),
      asc(brigadePortfolioObject.id),
    );

  return rows.map((row) => row.objectId);
}

/**
 * Replace the portfolio selection in one transaction. Every id must be an
 * object the owner finished at least one estimate for; a forged or foreign id
 * writes nothing at all.
 */
export async function setPortfolioObjects(
  userId: string,
  objectIds: readonly string[],
): Promise<BrigadeMutationResult> {
  const unique = [...new Set(objectIds.filter((id) => id.length > 0))];
  const candidates = await listPortfolioCandidates(userId);
  const allowed = new Set(candidates.map((candidate) => candidate.id));

  if (unique.some((id) => !allowed.has(id))) {
    return {
      ok: false,
      error: "В портфолио можно выбрать только завершённые объекты.",
    };
  }

  db.transaction((tx) => {
    tx.delete(brigadePortfolioObject)
      .where(eq(brigadePortfolioObject.userId, userId))
      .run();

    if (unique.length === 0) return;

    tx.insert(brigadePortfolioObject)
      .values(
        unique.map((objectId, position) => ({
          id: randomUUID(),
          userId,
          objectId,
          position,
        })),
      )
      .run();
  });

  return { ok: true };
}

export type ResolvedBrigade = {
  page: BrigadePageRow;
  ownerName: string;
  profile: PdfProfileSource | null;
  entitled: boolean;
  brand: BrandView;
};

/**
 * The page behind a slug plus the owner's current entitlement. The route
 * decides the response: a disabled page and a downgraded page are both 404 to
 * a visitor, while the owner may preview a disabled page.
 */
export async function resolveBrigadeBySlug(
  slug: unknown,
): Promise<ResolvedBrigade | null> {
  const normalized = normalizeSlugInput(slug);

  if (normalized.length === 0) return null;

  const [row] = await db
    .select({ page: brigadePage, ownerName: user.name })
    .from(brigadePage)
    .innerJoin(user, eq(user.id, brigadePage.userId))
    .where(eq(brigadePage.slug, normalized))
    .limit(1);

  if (!row) return null;

  const brand = await loadBrand(row.page.userId);

  return {
    page: row.page,
    ownerName: row.ownerName,
    profile: brand.profile,
    entitled: brand.entitlements.features.publicPage,
    brand: brand.view,
  };
}

export type PublicBrigadePrice = {
  id: string;
  name: string;
  unit: string;
  priceLabel: string;
};

export type PublicBrigadeObject = {
  id: string;
  name: string;
  photos: { id: string; url: string }[];
};

export type PublicBrigadeReview = {
  id: string;
  authorName: string;
  text: string;
  createdAtLabel: string;
};

export type PublicBrigadeView = {
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  prices: PublicBrigadePrice[];
  portfolio: PublicBrigadeObject[];
  reviews: PublicBrigadeReview[];
  contacts: {
    phone: string | null;
    email: string | null;
    address: string | null;
  };
  show: {
    prices: boolean;
    portfolio: boolean;
    reviews: boolean;
    contacts: boolean;
    leadForm: boolean;
  };
  /** A white-label accent for the page header, or null. */
  accentColor: string | null;
  /** True shows «Сделано в Смете» below the page. */
  showServiceBrand: boolean;
};

async function priceHighlights(userId: string): Promise<PublicBrigadePrice[]> {
  const rows = await db
    .select({
      id: priceItem.id,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
    })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "work"),
        isNull(priceItem.archivedAt),
      ),
    )
    .orderBy(desc(priceItem.favorite), asc(priceItem.name), asc(priceItem.id))
    .limit(PRICE_HIGHLIGHTS_LIMIT);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    unit: row.unit,
    priceLabel: formatRub(row.priceMinor),
  }));
}

async function portfolioObjects(
  userId: string,
  slug: string,
): Promise<PublicBrigadeObject[]> {
  const rows = await db
    .select({
      objectId: siteObject.id,
      objectName: siteObject.name,
      photoId: estimateAttachment.id,
    })
    .from(brigadePortfolioObject)
    .innerJoin(siteObject, eq(siteObject.id, brigadePortfolioObject.objectId))
    .innerJoin(
      estimate,
      and(
        eq(estimate.objectId, siteObject.id),
        eq(estimate.status, "completed"),
      ),
    )
    .innerJoin(
      estimateAttachment,
      and(
        eq(estimateAttachment.estimateId, estimate.id),
        eq(estimateAttachment.clientVisible, true),
      ),
    )
    .where(
      and(
        eq(brigadePortfolioObject.userId, userId),
        eq(siteObject.userId, userId),
      ),
    )
    .orderBy(
      asc(brigadePortfolioObject.position),
      asc(siteObject.name),
      asc(estimateAttachment.createdAt),
      asc(estimateAttachment.id),
    );

  const grouped = new Map<string, PublicBrigadeObject>();

  for (const row of rows) {
    const entry = grouped.get(row.objectId) ?? {
      id: row.objectId,
      name: row.objectName,
      photos: [],
    };

    if (entry.photos.length < PORTFOLIO_PHOTOS_LIMIT) {
      entry.photos.push({
        id: row.photoId,
        url: "/b/" + slug + "/photos/" + row.photoId,
      });
    }

    grouped.set(row.objectId, entry);
  }

  return [...grouped.values()];
}

async function publicReviews(userId: string): Promise<PublicBrigadeReview[]> {
  const rows = await db
    .select()
    .from(brigadeReview)
    .where(eq(brigadeReview.userId, userId))
    .orderBy(desc(brigadeReview.createdAt), desc(brigadeReview.id))
    .limit(PUBLIC_REVIEWS_LIMIT);

  return rows.map((row) => ({
    id: row.id,
    authorName: row.authorName,
    text: row.text,
    createdAtLabel: formatRuDate(row.createdAt),
  }));
}

/**
 * The public view of one resolved page. A hidden section costs no query: the
 * owner switched it off, so the page does not read its data at all.
 */
export async function buildPublicBrigadeView(
  resolved: ResolvedBrigade,
): Promise<PublicBrigadeView> {
  const { page, profile, ownerName, brand } = resolved;

  const [prices, portfolio, reviews] = await Promise.all([
    page.showPrices ? priceHighlights(page.userId) : Promise.resolve([]),
    page.showPortfolio
      ? portfolioObjects(page.userId, page.slug)
      : Promise.resolve([]),
    page.showReviews ? publicReviews(page.userId) : Promise.resolve([]),
  ]);

  return {
    slug: page.slug,
    name: profile?.displayName?.trim() || ownerName || "Бригада",
    description: page.description,
    logo: profile?.logoDataUrl ?? null,
    prices,
    portfolio,
    reviews,
    contacts: {
      phone: page.showPhone ? (profile?.phone ?? null) : null,
      email: page.showEmail ? (profile?.email ?? null) : null,
      address: page.showAddress ? (profile?.address ?? null) : null,
    },
    show: {
      prices: page.showPrices,
      portfolio: page.showPortfolio,
      reviews: page.showReviews,
      contacts: page.showContacts,
      leadForm: page.showLeadForm,
    },
    accentColor: brand.accentColor,
    showServiceBrand: brand.showServiceBrand,
  };
}

export type PublicPortfolioPhoto = {
  id: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
};

/**
 * A photo may only be served when it belongs to a selected object, to one of
 * that object's completed estimates, and is marked client-visible. Anything
 * else is the same null as a photo that never existed.
 */
export async function findPublicPortfolioPhoto(
  userId: string,
  photoId: string,
): Promise<PublicPortfolioPhoto | null> {
  const [row] = await db
    .select({
      id: estimateAttachment.id,
      storageKey: estimateAttachment.storageKey,
      mimeType: estimateAttachment.mimeType,
      sizeBytes: estimateAttachment.sizeBytes,
    })
    .from(brigadePortfolioObject)
    .innerJoin(siteObject, eq(siteObject.id, brigadePortfolioObject.objectId))
    .innerJoin(
      estimate,
      and(
        eq(estimate.objectId, siteObject.id),
        eq(estimate.status, "completed"),
      ),
    )
    .innerJoin(
      estimateAttachment,
      and(
        eq(estimateAttachment.estimateId, estimate.id),
        eq(estimateAttachment.clientVisible, true),
      ),
    )
    .where(
      and(
        eq(brigadePortfolioObject.userId, userId),
        eq(siteObject.userId, userId),
        eq(estimateAttachment.id, photoId),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function createBrigadeLead(
  page: BrigadePageRow,
  input: LeadInput,
): Promise<BrigadeLeadRow> {
  const [row] = await db
    .insert(brigadeLead)
    .values({
      id: randomUUID(),
      userId: page.userId,
      pageId: page.id,
      name: input.name,
      phone: input.phone,
      message: input.message,
      source: input.source,
    })
    .returning();

  return row!;
}

export async function listBrigadeLeads(
  userId: string,
  limit = LEAD_INBOX_LIMIT,
): Promise<BrigadeLeadRow[]> {
  return db
    .select()
    .from(brigadeLead)
    .where(eq(brigadeLead.userId, userId))
    .orderBy(desc(brigadeLead.createdAt), desc(brigadeLead.id))
    .limit(limit);
}

export async function countBrigadeLeads(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)` })
    .from(brigadeLead)
    .where(eq(brigadeLead.userId, userId));

  return Number(row?.value ?? 0);
}

/** A lead inbox is only readable by the owner; a foreign page is not listed. */
export async function listLeadsForPageIds(
  userId: string,
  pageIds: readonly string[],
): Promise<BrigadeLeadRow[]> {
  if (pageIds.length === 0) return [];

  return db
    .select()
    .from(brigadeLead)
    .where(
      and(
        eq(brigadeLead.userId, userId),
        inArray(brigadeLead.pageId, [...pageIds]),
      ),
    )
    .orderBy(desc(brigadeLead.createdAt), desc(brigadeLead.id));
}
