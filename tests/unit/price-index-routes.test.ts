process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { rebuildPriceIndex } from "../../app/lib/price-index/rebuild.server";
import { loader as indexLoader } from "../../app/routes/ceny._index";
import { loader as regionLoader } from "../../app/routes/ceny.$region";
import {
  loader as categoryLoader,
  meta as categoryMeta,
} from "../../app/routes/ceny.$region_.$category";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type PriceIndexSchema = typeof import("../../app/lib/db/price-index-schema");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let priceIndexSchema: PriceIndexSchema;

async function seedUser(id: string) {
  await db
    .insert(authSchema.user)
    .values({
      id,
      name: "Ada",
      email: id + "@example.com",
      emailVerified: false,
    })
    .onConflictDoNothing()
    .run();
}

async function seedProfile(userId: string, region: string | null) {
  await db
    .insert(estimatesSchema.contractorProfile)
    .values({
      id: "profile-" + userId,
      userId,
      displayName: "Бригада",
      region,
    })
    .onConflictDoNothing()
    .run();
}

async function seedPriceItem(
  userId: string,
  name: string,
  priceMinor: number,
  {
    region = "moskva",
    category = "Плитка",
    unit = "м²",
  }: { region?: string; category?: string; unit?: string } = {},
) {
  await seedUser(userId);
  await seedProfile(userId, region);
  await db.insert(priceListSchema.priceItem).values({
    id: "item-" + userId + "-" + name,
    userId,
    kind: "work",
    name,
    normalizedName: name.toLocaleLowerCase("ru-RU"),
    unit,
    priceMinor,
    costMinor: 50_000,
    category,
  });
}

/** Ten prices from three contractors, the smallest publishable sample. */
async function seedPublishable(region = "moskva", category = "Плитка") {
  const prices = [
    100_000, 110_000, 120_000, 130_000, 140_000, 150_000, 160_000, 170_000,
    180_000, 190_000,
  ];

  for (const [index, price] of prices.entries()) {
    await seedPriceItem("owner-" + (index % 3), "Работа-" + index, price, {
      region,
      category,
    });
  }
}

async function seedThin(region = "tatarstan", category = "Плитка") {
  for (const [index, price] of [100_000, 120_000, 140_000, 160_000].entries()) {
    await seedPriceItem("thin-" + (index % 3), "Тонкая-" + index, price, {
      region,
      category,
    });
  }
}

type Loader = (args: unknown) => Promise<unknown>;
type Meta = (args: unknown) => Array<Record<string, unknown>>;

async function callLoader(
  loader: unknown,
  path: string,
  params: Record<string, string>,
) {
  return (loader as Loader)({
    request: new Request("http://localhost" + path),
    params,
    context: {},
  }) as Promise<Record<string, unknown>>;
}

function metaOf(loaderData: unknown) {
  return (categoryMeta as Meta)({ loaderData });
}

function metaContent(descriptors: Array<Record<string, unknown>>, key: string) {
  return descriptors.find((descriptor) => descriptor.name === key)?.content;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  priceIndexSchema = await import("../../app/lib/db/price-index-schema");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(priceIndexSchema.priceIndexAggregate);
  await db.delete(priceIndexSchema.priceIndexState);
  await db.delete(priceListSchema.priceItem);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
});

describe("public category page", () => {
  it("serves the median, the range and the sample above the threshold", async () => {
    await seedPublishable();
    await rebuildPriceIndex();

    const data = await callLoader(categoryLoader, "/ceny/moskva/plitka", {
      region: "moskva",
      category: "plitka",
    });
    const groups = data.groups as Array<Record<string, unknown>>;

    expect(data).toMatchObject({
      name: "Москва",
      label: "Плитка",
      published: true,
    });
    expect(groups[0]).toMatchObject({
      published: true,
      unit: "м²",
      sampleCount: 10,
      medianMinor: 145_000,
      p25Minor: 120_000,
      p75Minor: 170_000,
    });

    const descriptors = metaOf(data);

    expect(
      descriptors.find((descriptor) => "title" in descriptor)?.title,
    ).toContain("Плитка");
    expect(metaContent(descriptors, "robots")).toBe("index, follow");
    expect(
      descriptors.find((descriptor) => descriptor.rel === "canonical")?.href,
    ).toBe("http://localhost/ceny/moskva/plitka");
  });

  it("shows no figure and noindex below the threshold", async () => {
    await seedThin();
    await rebuildPriceIndex();

    const data = await callLoader(categoryLoader, "/ceny/tatarstan/plitka", {
      region: "tatarstan",
      category: "plitka",
    });
    const groups = data.groups as Array<Record<string, unknown>>;

    expect(data.published).toBe(false);
    expect(groups[0]).toMatchObject({ published: false, unit: "м²" });
    expect(groups[0]).not.toHaveProperty("medianMinor");
    expect(groups[0]).not.toHaveProperty("sampleCount");

    const descriptors = metaOf(data);

    expect(metaContent(descriptors, "robots")).toBe("noindex, follow");
    expect(
      descriptors.find((descriptor) => "title" in descriptor)?.title,
    ).toContain("мало данных");
  });

  it("answers an unknown region or category with 404", async () => {
    await seedPublishable();
    await rebuildPriceIndex();

    for (const [region, category] of [
      ["atlantis", "plitka"],
      ["moskva", "okna"],
    ] as const) {
      const thrown = await callLoader(
        categoryLoader,
        "/ceny/" + region + "/" + category,
        { region, category },
      ).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(404);
    }
  });
});

describe("public region page", () => {
  it("lists the categories of the region", async () => {
    await seedPublishable();
    await rebuildPriceIndex();

    const data = await callLoader(regionLoader, "/ceny/moskva", {
      region: "moskva",
    });
    const groups = data.groups as Array<Record<string, unknown>>;

    expect(data).toMatchObject({ code: "moskva", name: "Москва" });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      published: true,
      categorySlug: "plitka",
    });
  });

  it("answers an unknown region with 404", async () => {
    const thrown = await callLoader(regionLoader, "/ceny/atlantis", {
      region: "atlantis",
    }).catch((error: unknown) => error);

    expect((thrown as Response).status).toBe(404);
  });
});

describe("public index page", () => {
  it("links only regions that have a publishable figure", async () => {
    await seedPublishable();
    await seedThin();
    await rebuildPriceIndex();

    const data = await callLoader(indexLoader, "/ceny", {});
    const regions = data.regions as Array<Record<string, unknown>>;

    expect(regions).toEqual([
      expect.objectContaining({
        code: "moskva",
        name: "Москва",
        categories: 1,
      }),
    ]);
  });
});
