process.env.DATABASE_URL = ":memory:";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { memoryHasFile, memoryStorageReset } from "../helpers/memory-storage";

vi.mock("../../app/lib/photos/storage.server", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../app/lib/photos/storage.server")
    >();
  const memory = await import("../helpers/memory-storage");

  return {
    ...actual,
    saveUploadBytes: memory.memorySaveUploadBytes,
    readUploadBytes: memory.memoryReadUploadBytes,
    deleteUploadBytes: memory.memoryDeleteUploadBytes,
    savePhotoBytes: memory.memorySaveUploadBytes,
    readPhotoBytes: memory.memoryReadUploadBytes,
    deletePhotoBytes: memory.memoryDeleteUploadBytes,
  };
});

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Photos = typeof import("../../app/lib/photos/photos.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let photos: Photos;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32),
]);

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function seedEstimate(userId = "user-a") {
  const estimateId = await estimates.createEstimate(userId);
  const sectionId = await estimates.addSection(userId, estimateId, "Санузел");

  if (!sectionId) throw new Error("section not created");

  const itemId = await estimates.addItem(userId, estimateId, sectionId, {
    name: "Укладка плитки",
    unit: "м²",
    quantityMilli: 1_000,
    unitPriceMinor: 100_000,
  });

  if (!itemId) throw new Error("item not created");

  return { estimateId, sectionId, itemId };
}

function upload(
  userId: string,
  estimateId: string,
  overrides: Partial<Parameters<Photos["uploadPhoto"]>[2]> = {},
) {
  return photos.uploadPhoto(userId, estimateId, {
    declaredMime: "image/png",
    bytes: PNG,
    kind: "after",
    clientVisible: true,
    ...overrides,
  });
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  photos = await import("../../app/lib/photos/photos.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

afterAll(() => {
  delete process.env.PHOTO_OWNER_QUOTA_BYTES;
});

beforeEach(async () => {
  delete process.env.PHOTO_OWNER_QUOTA_BYTES;
  memoryStorageReset();
  await db.delete(estimatesSchema.estimateAttachment);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("photo upload", () => {
  it("stores a validated file outside SQLite and records its metadata", async () => {
    const { estimateId } = await seedEstimate();

    const result = await upload("user-a", estimateId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.photo).toMatchObject({
      userId: "user-a",
      estimateId,
      kind: "after",
      mimeType: "image/png",
      sizeBytes: PNG.byteLength,
      clientVisible: true,
    });
    expect(result.photo.storageKey).toMatch(
      /^users\/user-a\/photos\/[0-9a-f-]{36}\.png$/,
    );
    expect(result.photo.storageKey).not.toContain(estimateId);
    expect(memoryHasFile(result.photo.storageKey)).toBe(true);
  });

  it("attaches to an item and keeps the item's section", async () => {
    const { estimateId, sectionId, itemId } = await seedEstimate();

    const result = await upload("user-a", estimateId, {
      sectionId,
      itemId,
      kind: "hidden_work",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.photo).toMatchObject({ sectionId, itemId });
  });

  it("refuses a foreign estimate, a foreign item and a bad file", async () => {
    const { estimateId, sectionId, itemId } = await seedEstimate("user-b");

    expect(await upload("user-a", estimateId)).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(
      await upload("user-a", (await seedEstimate()).estimateId, {
        itemId,
      }),
    ).toMatchObject({ ok: false, status: 400 });
    const own = await seedEstimate();
    expect(
      await upload("user-a", own.estimateId, {
        declaredMime: "image/png",
        bytes: JPEG,
      }),
    ).toMatchObject({ ok: false, status: 400 });

    void sectionId;
  });

  it("rejects an upload above the owner's quota before writing the file", async () => {
    process.env.PHOTO_OWNER_QUOTA_BYTES = String(PNG.byteLength + 10);
    const { estimateId } = await seedEstimate();

    expect(await upload("user-a", estimateId)).toMatchObject({ ok: true });

    const second = await upload("user-a", estimateId);
    expect(second).toMatchObject({ ok: false, status: 413 });

    const rows = await photos.listPhotosForEstimate("user-a", estimateId);
    expect(rows).toHaveLength(1);
  });

  it("counts the quota across estimates but not across owners", async () => {
    const first = await seedEstimate();
    const second = await seedEstimate();

    process.env.PHOTO_OWNER_QUOTA_BYTES = String(PNG.byteLength + 10);

    expect(await upload("user-a", first.estimateId)).toMatchObject({
      ok: true,
    });
    expect(await upload("user-a", second.estimateId)).toMatchObject({
      ok: false,
      status: 413,
    });
    expect(await upload("user-b", second.estimateId)).toMatchObject({
      ok: false,
      status: 404,
    });

    const foreignOwned = await seedEstimate("user-b");
    expect(await upload("user-b", foreignOwned.estimateId)).toMatchObject({
      ok: true,
    });
  });
});

describe("photo visibility", () => {
  it("returns every photo to the owner and only visible ones to the client", async () => {
    const { estimateId } = await seedEstimate();
    const visible = await upload("user-a", estimateId, { kind: "before" });
    const hidden = await upload("user-a", estimateId, {
      kind: "hidden_work",
      clientVisible: false,
    });

    expect(visible.ok && hidden.ok).toBe(true);

    const ownerRows = await photos.listPhotosForEstimate("user-a", estimateId);
    expect(ownerRows?.map((row) => row.kind)).toEqual([
      "before",
      "hidden_work",
    ]);

    const publicRows = await photos.listClientVisiblePhotos(estimateId);
    expect(publicRows.map((row) => row.kind)).toEqual(["before"]);
  });

  it("toggles client visibility only for the owner", async () => {
    const { estimateId } = await seedEstimate();
    const result = await upload("user-a", estimateId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(
      await photos.setPhotoVisibility("user-b", result.photo.id, false),
    ).toBe(false);
    expect(
      await photos.setPhotoVisibility("user-a", result.photo.id, false),
    ).toBe(true);

    expect(
      await photos.getClientVisiblePhoto(estimateId, result.photo.id),
    ).toBeNull();
    expect(
      await photos.getPhotoForOwner("user-a", result.photo.id),
    ).not.toBeNull();
  });
});

describe("photo deletion", () => {
  it("removes the row and the file together", async () => {
    const { estimateId } = await seedEstimate();
    const result = await upload("user-a", estimateId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(await photos.deletePhoto("user-b", result.photo.id)).toBe(false);
    expect(memoryHasFile(result.photo.storageKey)).toBe(true);

    expect(await photos.deletePhoto("user-a", result.photo.id)).toBe(true);
    expect(memoryHasFile(result.photo.storageKey)).toBe(false);
    expect(await photos.listPhotosForEstimate("user-a", estimateId)).toEqual(
      [],
    );
  });

  it("cleans every file when the estimate is deleted", async () => {
    const { estimateId } = await seedEstimate();
    const first = await upload("user-a", estimateId);
    const second = await upload("user-a", estimateId);

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(await estimates.deleteEstimate("user-a", estimateId)).toBe(true);

    expect(memoryHasFile(first.photo.storageKey)).toBe(false);
    expect(memoryHasFile(second.photo.storageKey)).toBe(false);
    expect(await db.select().from(estimatesSchema.estimateAttachment)).toEqual(
      [],
    );
  });
});
