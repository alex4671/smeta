process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { parseProfileInput } from "../../app/lib/profile/inputs";
import { REGIONS } from "../../app/lib/price-index/regions";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let profile: Profile;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  return data;
}

const base = { displayName: "Бригада Ивана" };

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
  await db.insert(authSchema.user).values({
    id: "user-a",
    name: "Ada",
    email: "ada@example.com",
    emailVerified: false,
  });
});

describe("contractor region input", () => {
  it("accepts a federal subject and leaves an empty choice out of the index", () => {
    const chosen = parseProfileInput(form({ ...base, region: "moskva" }));
    const empty = parseProfileInput(form({ ...base, region: "" }));

    expect(chosen).toEqual({
      ok: true,
      value: {
        displayName: "Бригада Ивана",
        phone: null,
        email: null,
        address: null,
        region: "moskva",
      },
    });
    expect(empty.ok && empty.value.region).toBeNull();
  });

  it("rejects a region that is not on the list", () => {
    const result = parseProfileInput(form({ ...base, region: "atlantis" }));

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("регион");
  });

  it("offers every region as a code/name pair", () => {
    expect(REGIONS.find((region) => region.code === "moskva")?.name).toBe(
      "Москва",
    );
  });
});

describe("contractor region persistence", () => {
  it("saves, keeps and clears the region without touching the contacts", async () => {
    const parsed = parseProfileInput(form({ ...base, region: "tatarstan" }));

    if (!parsed.ok) throw new Error(parsed.error);

    await profile.saveProfile("user-a", parsed.value);

    expect((await profile.getProfileForUser("user-a"))?.region).toBe(
      "tatarstan",
    );

    await profile.saveProfile("user-a", {
      ...parsed.value,
      phone: "+7 900 000-00-00",
    });

    expect(await profile.getProfileForUser("user-a")).toMatchObject({
      region: "tatarstan",
      phone: "+7 900 000-00-00",
    });

    await profile.saveProfile("user-a", { ...parsed.value, region: null });

    expect((await profile.getProfileForUser("user-a"))?.region).toBeNull();
  });
});
