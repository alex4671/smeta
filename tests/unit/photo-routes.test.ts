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
import { seedProPlan } from "./plan-fixture";

vi.mock("../../app/lib/auth/session.server", () => ({
  requireUser: () => ({ id: "user-a" }),
}));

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

import { action as editorAction } from "../../app/routes/_app.estimates.$id";
import { loader as ownerPhotoLoader } from "../../app/routes/_app.photos.$id";
import { loader as sharePhotoLoader } from "../../app/routes/s.$token_.photos.$id";
import { resetRateLimits } from "../../app/lib/auth/rate-limit.server";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Photos = typeof import("../../app/lib/photos/photos.server");
type Share = typeof import("../../app/lib/estimates/share-token.server");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let estimates: Estimates;
let photos: Photos;
let share: Share;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl9sAAAAASUVORK5CYII=",
  "base64",
);

type RouteHandler = (args: unknown) => Promise<unknown>;

async function run(
  handler: unknown,
  request: Request,
  params: Record<string, string>,
): Promise<{ result?: unknown; thrown?: Response }> {
  try {
    const result = await (handler as RouteHandler)({
      request,
      params,
      context: {},
    });

    return { result };
  } catch (error) {
    if (error instanceof Response) return { thrown: error };

    throw error;
  }
}

function uploadForm(
  fields: Record<string, string>,
  file?: { bytes: Uint8Array; name: string; type: string },
): FormData {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) data.append(name, value);

  if (file) {
    const copy = new ArrayBuffer(file.bytes.byteLength);

    new Uint8Array(copy).set(file.bytes);
    data.append("file", new File([copy], file.name, { type: file.type }));
  }

  return data;
}

function postEstimate(
  estimateId: string,
  body: FormData,
): Promise<{ result?: unknown; thrown?: Response }> {
  return run(
    editorAction,
    new Request("http://localhost/estimates/" + estimateId, {
      method: "POST",
      body,
    }),
    { id: estimateId },
  );
}

function statusOf(result: unknown): number | undefined {
  return (result as { init?: { status?: number } }).init?.status ?? 200;
}

function dataOf(result: unknown): Record<string, unknown> {
  return (result as { data?: Record<string, unknown> }).data ?? {};
}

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

  return { estimateId, sectionId };
}

async function uploadThroughEditor(
  estimateId: string,
  overrides: Record<string, string> = {},
  file = { bytes: new Uint8Array(PNG), name: "photo.png", type: "image/png" },
) {
  return postEstimate(
    estimateId,
    uploadForm(
      {
        intent: "upload-photo",
        target: "estimate",
        kind: "after",
        clientVisible: "1",
        ...overrides,
      },
      file,
    ),
  );
}

async function photoIdOf(estimateId: string, userId = "user-a") {
  const rows = await photos.listPhotosForEstimate(userId, estimateId);

  if (!rows?.[0]) throw new Error("photo not uploaded");

  return rows[0].id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  photos = await import("../../app/lib/photos/photos.server");
  share = await import("../../app/lib/estimates/share-token.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

afterAll(() => {
  memoryStorageReset();
});

beforeEach(async () => {
  resetRateLimits();
  memoryStorageReset();
  await db.delete(estimatesSchema.estimateAttachment);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedProPlan(db, "user-a");
  await seedUser("user-b");
});

describe("photo upload route", () => {
  it("uploads a photo and exposes only metadata to the editor loader", async () => {
    const { estimateId, sectionId } = await seedEstimate();

    const outcome = await uploadThroughEditor(estimateId, {
      target: "section:" + sectionId,
      kind: "before",
    });

    expect(outcome.thrown).toBeUndefined();
    expect(statusOf(outcome.result)).toBe(200);

    const rows = await photos.listPhotosForEstimate("user-a", estimateId);

    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      kind: "before",
      sectionId,
      clientVisible: true,
    });
    expect(rows?.[0]?.storageKey).toBeTruthy();
    expect(memoryHasFile(rows![0]!.storageKey)).toBe(true);
  });

  it("rejects a file whose signature disagrees with its declared type", async () => {
    const { estimateId } = await seedEstimate();

    const outcome = await uploadThroughEditor(
      estimateId,
      {},
      {
        bytes: Buffer.from("not an image"),
        name: "fake.png",
        type: "image/png",
      },
    );

    expect(statusOf(outcome.result)).toBe(400);
    expect(String(dataOf(outcome.result).error)).toContain("JPEG");
    expect(await photos.listPhotosForEstimate("user-a", estimateId)).toEqual(
      [],
    );
  });

  it("answers a foreign estimate with 404", async () => {
    const { estimateId } = await seedEstimate("user-b");

    const outcome = await uploadThroughEditor(estimateId);

    expect(outcome.thrown?.status).toBe(404);
  });

  it("toggles visibility and deletes a photo through the editor action", async () => {
    const { estimateId } = await seedEstimate();
    await uploadThroughEditor(estimateId);
    const photoId = await photoIdOf(estimateId);

    const toggled = await postEstimate(
      estimateId,
      uploadForm({
        intent: "set-photo-visibility",
        photoId,
        visible: "0",
      }),
    );

    expect(toggled.thrown).toBeUndefined();
    expect(await photos.getClientVisiblePhoto(estimateId, photoId)).toBeNull();

    const deleted = await postEstimate(
      estimateId,
      uploadForm({ intent: "delete-photo", photoId }),
    );

    expect(deleted.thrown).toBeUndefined();
    expect(await photos.listPhotosForEstimate("user-a", estimateId)).toEqual(
      [],
    );
  });
});

describe("photo serving", () => {
  it("serves an owned photo with its detected type and no storage key", async () => {
    const { estimateId } = await seedEstimate();
    await uploadThroughEditor(estimateId);
    const photoId = await photoIdOf(estimateId);

    const outcome = await run(
      ownerPhotoLoader,
      new Request("http://localhost/photos/" + photoId),
      { id: photoId },
    );

    const response = outcome.result as Response;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array(PNG),
    );
  });

  it("answers a foreign or unknown photo with 404", async () => {
    const foreign = await seedEstimate("user-b");
    const uploaded = await photos.uploadPhoto("user-b", foreign.estimateId, {
      declaredMime: "image/png",
      bytes: new Uint8Array(PNG),
      kind: "after",
      clientVisible: true,
    });

    if (!uploaded.ok) throw new Error("foreign photo not uploaded");
    const photoId = uploaded.photo.id;

    expect(
      (
        await run(
          ownerPhotoLoader,
          new Request("http://localhost/photos/" + photoId),
          { id: photoId },
        )
      ).thrown?.status,
    ).toBe(404);

    expect(
      (
        await run(
          ownerPhotoLoader,
          new Request("http://localhost/photos/missing"),
          { id: "missing" },
        )
      ).thrown?.status,
    ).toBe(404);
  });

  it("serves a visible photo through the share token and hides the rest", async () => {
    const { estimateId } = await seedEstimate();
    await uploadThroughEditor(estimateId, { kind: "after" });
    const visibleId = await photoIdOf(estimateId);
    await uploadThroughEditor(estimateId, {
      kind: "hidden_work",
      clientVisible: "0",
    });
    const all =
      (await photos.listPhotosForEstimate("user-a", estimateId)) ?? [];
    const hiddenId = all.find((row) => row.kind === "hidden_work")!.id;
    const issued = await share.issueShareLink("user-a", estimateId);

    if (!issued) throw new Error("share link not issued");

    const visible = await run(
      sharePhotoLoader,
      new Request(
        "http://localhost/s/" + issued.token + "/photos/" + visibleId,
        { headers: { "x-forwarded-for": "203.0.113.10" } },
      ),
      { token: issued.token, id: visibleId },
    );

    expect((visible.result as Response).status).toBe(200);
    expect((visible.result as Response).headers.get("x-robots-tag")).toBe(
      "noindex, nofollow",
    );

    const hidden = await run(
      sharePhotoLoader,
      new Request(
        "http://localhost/s/" + issued.token + "/photos/" + hiddenId,
        { headers: { "x-forwarded-for": "203.0.113.10" } },
      ),
      { token: issued.token, id: hiddenId },
    );

    expect(hidden.thrown?.status).toBe(404);

    const unknownToken = "a".repeat(43);
    const unknown = await run(
      sharePhotoLoader,
      new Request(
        "http://localhost/s/" + unknownToken + "/photos/" + visibleId,
        { headers: { "x-forwarded-for": "203.0.113.10" } },
      ),
      { token: unknownToken, id: visibleId },
    );

    expect(unknown.thrown?.status).toBe(404);
  });
});
