process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type ShareView = typeof import("../../app/lib/estimates/share-view");
type ShareViewServer =
  typeof import("../../app/lib/estimates/share-view.server");
type ShareMessage = typeof import("../../app/lib/estimates/share-message");
type ShareQr = typeof import("../../app/lib/estimates/share-qr.server");
type ShareTokenServer =
  typeof import("../../app/lib/estimates/share-token.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let shareView: ShareView;
let shareViewServer: ShareViewServer;
let shareMessage: ShareMessage;
let shareQr: ShareQr;
let shareTokenServer: ShareTokenServer;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://localhost/s/token", { headers });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  shareView = await import("../../app/lib/estimates/share-view");
  shareViewServer = await import("../../app/lib/estimates/share-view.server");
  shareMessage = await import("../../app/lib/estimates/share-message");
  shareQr = await import("../../app/lib/estimates/share-qr.server");
  shareTokenServer = await import("../../app/lib/estimates/share-token.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.shareView);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
});

describe("share link expiry", () => {
  it("reads the four offered choices and defaults a missing field to 30 days", () => {
    expect(shareView.parseShareLinkExpiry("7")).toEqual({
      ok: true,
      days: 7,
    });
    expect(shareView.parseShareLinkExpiry("30")).toEqual({
      ok: true,
      days: 30,
    });
    expect(shareView.parseShareLinkExpiry("90")).toEqual({
      ok: true,
      days: 90,
    });
    expect(shareView.parseShareLinkExpiry("never")).toEqual({
      ok: true,
      days: null,
    });
    expect(shareView.parseShareLinkExpiry(null)).toEqual({
      ok: true,
      days: 30,
    });
    expect(shareView.parseShareLinkExpiry("")).toEqual({
      ok: true,
      days: 30,
    });
    expect(shareView.parseShareLinkExpiry("365")).toEqual({
      ok: false,
      error: "Выберите срок действия ссылки.",
    });
  });

  it("turns a day count into a server timestamp and never into null", () => {
    const now = new Date("2026-12-03T09:00:00.000Z");
    const thirty = shareView.resolveShareLinkExpiry(30, now);

    expect(thirty?.toISOString()).toBe("2027-01-02T09:00:00.000Z");
    expect(shareView.resolveShareLinkExpiry(null, now)).toBeNull();
  });

  it("agrees the count word with the event total", () => {
    expect(shareView.formatShareViewCount(0)).toBe("0 раз");
    expect(shareView.formatShareViewCount(1)).toBe("1 раз");
    expect(shareView.formatShareViewCount(2)).toBe("2 раза");
    expect(shareView.formatShareViewCount(4)).toBe("4 раза");
    expect(shareView.formatShareViewCount(5)).toBe("5 раз");
    expect(shareView.formatShareViewCount(11)).toBe("11 раз");
    expect(shareView.formatShareViewCount(21)).toBe("21 раз");
    expect(shareView.formatShareViewCount(22)).toBe("22 раза");
  });

  it("bounds a header value and treats blank as absent", () => {
    expect(shareView.boundedShareText("  hello  ")).toBe("hello");
    expect(shareView.boundedShareText("   ")).toBeNull();
    expect(shareView.boundedShareText(null)).toBeNull();
    expect(shareView.boundedShareText("x".repeat(600))).toHaveLength(512);
  });
});

const SHARE_URL =
  "https://smeta.example/s/v2.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBB";

function shareMessageText() {
  return shareMessage.buildShareMessage("Ремонт квартиры", "12 500 ₽");
}

describe("share message", () => {
  it("names the estimate and its formatted total", () => {
    expect(shareMessageText()).toBe(
      "Смета «Ремонт квартиры» на сумму 12 500 ₽.",
    );
  });

  it("builds a WhatsApp click-to-chat link with the address in the text", () => {
    const href = shareMessage.whatsappShareHref(shareMessageText(), SHARE_URL);

    expect(href.startsWith("https://wa.me/?text=")).toBe(true);

    const text = decodeURIComponent(href.slice("https://wa.me/?text=".length));

    expect(text).toContain(shareMessageText());
    expect(text).toContain(SHARE_URL);
  });

  it("builds a Telegram share link with the address as its own parameter", () => {
    const href = shareMessage.telegramShareHref(shareMessageText(), SHARE_URL);
    const parsed = new URL(href);

    expect(parsed.origin + parsed.pathname).toBe("https://t.me/share/url");
    expect(parsed.searchParams.get("url")).toBe(SHARE_URL);
    expect(parsed.searchParams.get("text")).toBe(shareMessageText());
  });
});

describe("share QR", () => {
  it("renders the same image for the same public address after a re-download", () => {
    expect(shareQr.qrPngDataUrl(SHARE_URL)).toBe(
      shareQr.qrPngDataUrl(SHARE_URL),
    );
  });

  it("rebuilds the same signed token for a repeated PDF render", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const issued = await shareTokenServer.issueShareLink("user-a", estimateId);

    const first = await shareTokenServer.getActiveShareLink(estimateId);
    const second = await shareTokenServer.getActiveShareLink(estimateId);

    expect(first?.token).toBe(issued!.token);
    expect(second?.token).toBe(first?.token);
  });
});

describe("share view events", () => {
  it("stores the moment, referrer, user agent and a salted hash, not the address", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");
    const viewedAt = new Date("2026-12-03T10:15:00.000Z");

    const recorded = await shareViewServer.recordShareView({
      estimateId,
      now: viewedAt,
      request: requestWith({
        "x-forwarded-for": "203.0.113.9",
        referer: "https://example.com/chat",
        "user-agent": "Mozilla/5.0 (iPhone)",
      }),
    });

    expect(recorded).toBe(true);

    const rows = await db.select().from(estimatesSchema.shareView);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.viewedAt).toEqual(viewedAt);
    expect(rows[0]?.referrer).toBe("https://example.com/chat");
    expect(rows[0]?.userAgent).toBe("Mozilla/5.0 (iPhone)");
    expect(rows[0]?.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.ipHash).not.toContain("203.0.113.9");
  });

  it("stores no hash when the address is unknown and bounds a huge header", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");

    await shareViewServer.recordShareView({
      estimateId,
      request: requestWith({ referer: "x".repeat(900) }),
    });

    const [row] = await db.select().from(estimatesSchema.shareView);

    expect(row?.ipHash).toBeNull();
    expect(row?.referrer).toHaveLength(512);
    expect(row?.userAgent).toBeNull();
  });

  it("derives the owner's total and first/last opening from the events", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const estimateId = await estimates.createEstimate("user-a");
    const first = new Date("2026-12-01T10:00:00.000Z");
    const last = new Date("2026-12-03T18:30:00.000Z");

    await shareViewServer.recordShareView({
      estimateId,
      now: last,
      request: requestWith({ "x-forwarded-for": "203.0.113.9" }),
    });
    await shareViewServer.recordShareView({
      estimateId,
      now: first,
      request: requestWith({ "x-forwarded-for": "203.0.113.9" }),
    });

    expect(
      await shareViewServer.getShareViewSummary("user-a", estimateId),
    ).toEqual({ count: 2, firstViewedAt: first, lastViewedAt: last });
    expect(
      await shareViewServer.getShareViewSummary("user-b", estimateId),
    ).toBeNull();
    expect(
      await shareViewServer.getShareViewSummary("user-a", "missing"),
    ).toBeNull();
  });

  it("writes one row per recorded opening", async () => {
    await seedUser("user-a");
    const estimateId = await estimates.createEstimate("user-a");

    await shareViewServer.recordShareView({
      estimateId,
      now: new Date("2026-12-03T10:00:00.000Z"),
      request: requestWith({ "x-forwarded-for": "203.0.113.9" }),
    });

    const summary = await shareViewServer.getShareViewSummary(
      "user-a",
      estimateId,
    );

    expect(summary?.count).toBe(1);
    expect(await db.select().from(estimatesSchema.shareView)).toHaveLength(1);
  });
});
