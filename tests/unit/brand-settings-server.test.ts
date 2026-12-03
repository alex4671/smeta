process.env.DATABASE_URL = ":memory:";

import { randomUUID } from "node:crypto";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type BillingSchema = typeof import("../../app/lib/db/billing-schema");
type BrandSchema = typeof import("../../app/lib/db/brand-schema");
type Brand = typeof import("../../app/lib/brand/brand-settings.server");
type Domain = typeof import("../../app/lib/brand/domain");

let db: Db;
let authSchema: AuthSchema;
let billingSchema: BillingSchema;
let brandSchema: BrandSchema;
let brand: Brand;
let domain: Domain;

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedSubscription(userId: string, planId = "business-monthly") {
  const now = Date.now();

  await db.insert(billingSchema.subscription).values({
    id: randomUUID(),
    userId,
    planId,
    status: "active",
    amountMinor: 699_000,
    currency: "RUB",
    interval: "month",
    intervalMonths: 1,
    currentPeriodStart: new Date(now - 10 * DAY_MS),
    currentPeriodEnd: new Date(now + 20 * DAY_MS),
    paymentMethodId: "method-1",
    cardLast4: "4242",
    cardBrand: "Visa",
    cardExpiryMonth: 12,
    cardExpiryYear: 2030,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  billingSchema = await import("../../app/lib/db/billing-schema");
  brandSchema = await import("../../app/lib/db/brand-schema");
  brand = await import("../../app/lib/brand/brand-settings.server");
  domain = await import("../../app/lib/brand/domain");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(brandSchema.brandSettings);
  await db.delete(billingSchema.subscription);
  await db.delete(authSchema.user);
});

describe("brand settings persistence", () => {
  it("keeps one row per owner and scopes the read", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    await brand.saveBrandSettings("user-a", {
      brandName: "СтройМастер",
      accentColor: "#c2410c",
    });
    await brand.saveBrandSettings("user-a", {
      brandName: "СтройМастер Плюс",
      accentColor: "#aabbcc",
    });

    expect(await brand.getBrandSettings("user-a")).toMatchObject({
      brandName: "СтройМастер Плюс",
      accentColor: "#aabbcc",
    });
    expect(await brand.getBrandSettings("user-b")).toBeNull();
  });

  it("stores a pending domain with a fresh token and instructions", async () => {
    await seedUser("user-a");

    const saved = await brand.setCustomDomain("user-a", "Master.RU.");

    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    expect(saved.settings.customDomain).toBe("master.ru");
    expect(saved.settings.domainVerifiedAt).toBeNull();
    expect(saved.instructions.dnsRecordName).toBe("_smeta.master.ru");
    expect(saved.settings.domainToken).not.toBeNull();
    expect(domain.isVerificationToken(saved.settings.domainToken ?? "")).toBe(
      true,
    );
    expect(await brand.getBrandSettings("user-a")).toMatchObject({
      customDomain: "master.ru",
      domainVerifiedAt: null,
    });
  });

  it("refuses a domain another owner already claimed", async () => {
    await seedUser("user-a");
    await seedUser("user-b");

    expect((await brand.setCustomDomain("user-a", "master.ru")).ok).toBe(true);

    const taken = await brand.setCustomDomain("user-b", "www.master.ru");

    // www.master.ru and master.ru are the same saved host for one owner, so a
    // second owner cannot claim the alias either once normalised.
    expect(taken.ok).toBe(false);
  });
});

describe("domain proof", () => {
  it("verifies a TXT answer and routes both apex and www", async () => {
    await seedUser("user-a");
    await seedSubscription("user-a");
    const saved = await brand.setCustomDomain("user-a", "master.ru");

    if (!saved.ok) throw new Error("domain was not saved");
    const token = saved.settings.domainToken!;

    expect(
      await brand.verifyDomainForUser("user-a", "dns", {
        resolveTxt: async () => [[token]],
      }),
    ).toMatchObject({ ok: true });

    expect(brand.brandDomainPhase(await brand.getBrandSettings("user-a"))).toBe(
      "verified",
    );
    expect((await brand.findVerifiedBrandByHost("master.ru"))?.userId).toBe(
      "user-a",
    );
    expect(
      (await brand.findVerifiedBrandByHost("www.master.ru:443"))?.userId,
    ).toBe("user-a");
  });

  it("verifies a well-known file and rejects a wrong body", async () => {
    await seedUser("user-a");
    await seedSubscription("user-a");
    const saved = await brand.setCustomDomain("user-a", "master.ru");

    if (!saved.ok) throw new Error("domain was not saved");
    const token = saved.settings.domainToken!;

    expect(
      await brand.verifyDomainForUser("user-a", "file", {
        fetchText: async () => "not-the-token",
      }),
    ).toMatchObject({ ok: false });

    expect(brand.brandDomainPhase(await brand.getBrandSettings("user-a"))).toBe(
      "pending",
    );

    expect(
      await brand.verifyDomainForUser("user-a", "file", {
        fetchText: async () => "  " + token + "\n",
      }),
    ).toMatchObject({ ok: true });
  });

  it("stops routing a verified domain after a downgrade", async () => {
    await seedUser("user-a");
    await seedSubscription("user-a");
    const saved = await brand.setCustomDomain("user-a", "master.ru");

    if (!saved.ok) throw new Error("domain was not saved");

    await brand.verifyDomainForUser("user-a", "dns", {
      resolveTxt: async () => [[saved.settings.domainToken!]],
    });

    expect(await brand.findVerifiedBrandByHost("master.ru")).not.toBeNull();

    await db.delete(billingSchema.subscription);

    expect(await brand.findVerifiedBrandByHost("master.ru")).toBeNull();
  });

  it("resets the stamp when the domain changes", async () => {
    await seedUser("user-a");
    await seedSubscription("user-a");
    const saved = await brand.setCustomDomain("user-a", "master.ru");

    if (!saved.ok) throw new Error("domain was not saved");
    await brand.verifyDomainForUser("user-a", "dns", {
      resolveTxt: async () => [[saved.settings.domainToken!]],
    });

    const changed = await brand.setCustomDomain("user-a", "new-master.ru");

    if (!changed.ok) throw new Error("domain was not changed");

    expect(changed.settings.domainVerifiedAt).toBeNull();
    expect(await brand.findVerifiedBrandByHost("master.ru")).toBeNull();
  });

  it("answers a missing domain and a foreign owner with a sentence", async () => {
    await seedUser("user-a");

    expect(await brand.verifyDomainForUser("user-a", "dns")).toMatchObject({
      ok: false,
      error: "Сначала укажите свой домен.",
    });
    expect(await brand.getBrandSettings("user-b")).toBeNull();
  });
});
