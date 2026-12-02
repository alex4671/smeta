process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type Schema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Profile = typeof import("../../app/lib/profile/profile.server");

let db: Db;
let schema: Schema;
let estimatesSchema: EstimatesSchema;
let profile: Profile;

async function seedUser(id: string) {
  await db.insert(schema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  schema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  profile = await import("../../app/lib/profile/profile.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(schema.user);
});

const input = {
  displayName: "Бригада Ивана",
  phone: "+7 900 111-22-33",
  email: "brigada@example.com",
  address: "г. Москва, ул. Строителей, 7",
};

describe("contractor profile persistence", () => {
  it("returns null before the user saves anything", async () => {
    await seedUser("user-a");

    expect(await profile.getProfileForUser("user-a")).toBeNull();
  });

  it("keeps one row per user and updates it in place", async () => {
    await seedUser("user-a");

    await profile.saveProfile("user-a", input);
    await profile.saveProfile("user-a", {
      ...input,
      phone: "+7 900 000-00-00",
    });

    const rows = await db.select().from(estimatesSchema.contractorProfile);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.phone).toBe("+7 900 000-00-00");
    expect(await profile.getProfileForUser("user-a")).toMatchObject({
      displayName: "Бригада Ивана",
      email: "brigada@example.com",
    });
  });

  it("stores and clears the logo without touching the contacts", async () => {
    await seedUser("user-a");
    await profile.saveProfile("user-a", input);

    await profile.saveProfileLogo("user-a", "data:image/png;base64,AAAA");
    expect((await profile.getProfileForUser("user-a"))?.logoDataUrl).toBe(
      "data:image/png;base64,AAAA",
    );

    await profile.deleteProfileLogo("user-a");
    const saved = await profile.getProfileForUser("user-a");

    expect(saved?.logoDataUrl).toBeNull();
    expect(saved?.displayName).toBe("Бригада Ивана");
  });

  it("creates the row for a logo uploaded before the contacts", async () => {
    await seedUser("user-a");

    await profile.saveProfileLogo("user-a", "data:image/jpeg;base64,BBBB");

    expect((await profile.getProfileForUser("user-a"))?.logoDataUrl).toBe(
      "data:image/jpeg;base64,BBBB",
    );
  });

  it("scopes the profile to its owner", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    await profile.saveProfile("user-a", input);

    expect(await profile.getProfileForUser("user-b")).toBeNull();
  });
});
