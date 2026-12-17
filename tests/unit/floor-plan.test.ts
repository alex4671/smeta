process.env.DATABASE_URL = ":memory:";

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryHasFile, memoryStorageReset } from "../helpers/memory-storage";
import type { AiFloorPlanRoom, AiProvider } from "../../app/lib/ai/provider";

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
type AiSchema = typeof import("../../app/lib/db/ai-schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type PriceListSchema = typeof import("../../app/lib/db/price-list-schema");
type FloorPlanSchema = typeof import("../../app/lib/db/floor-plan-schema");
type FloorPlanDomain = typeof import("../../app/lib/floor-plan/floor-plan");
type FloorPlanServer =
  typeof import("../../app/lib/floor-plan/floor-plan.server");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type PriceItems = typeof import("../../app/lib/price-list/price-items.server");

let db: Db;
let authSchema: AuthSchema;
let aiSchema: AiSchema;
let estimatesSchema: EstimatesSchema;
let priceListSchema: PriceListSchema;
let floorPlanSchema: FloorPlanSchema;
let domain: FloorPlanDomain;
let server: FloorPlanServer;
let estimates: Estimates;
let priceItems: PriceItems;

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");

function fakeProvider(
  rooms: AiFloorPlanRoom[] = [
    { name: "Гостиная", areaMilli: 20_500, doors: 1, windows: 2, arches: 0 },
  ],
): AiProvider & { parseFloorPlan: ReturnType<typeof vi.fn> } {
  const parseFloorPlan = vi.fn<AiProvider["parseFloorPlan"]>(async () => ({
    title: "Планировка",
    rooms,
    questions: [],
    usage: { inputTokens: 1_200, outputTokens: 400 },
  }));

  return {
    id: "local",
    model: "fake-floor-plan-model",
    draftEstimate: async () => ({
      title: "",
      questions: [],
      lines: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    }),
    parsePriceList: async () => ({ supported: false, reason: "later" }),
    auditEstimate: async () => ({ supported: false, reason: "later" }),
    parseFloorPlan,
  };
}

async function seedUser(id: string) {
  await db.insert(authSchema.user).values({
    id,
    name: "Ada",
    email: id + "@example.com",
    emailVerified: false,
  });
}

async function createWork(
  overrides: Partial<
    import("../../app/lib/price-list/inputs").PriceItemInput
  > = {},
  userId = "user-a",
) {
  const result = await priceItems.createPriceItem(userId, {
    kind: "work",
    name: "Шпаклёвка стен",
    unit: "м²",
    priceMinor: 30_000,
    costMinor: 12_000,
    category: "Отделка",
    sku: null,
    supplier: null,
    ...overrides,
  });

  if (!result.ok) throw new Error("work not created");

  return result.id;
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  aiSchema = await import("../../app/lib/db/ai-schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  priceListSchema = await import("../../app/lib/db/price-list-schema");
  floorPlanSchema = await import("../../app/lib/db/floor-plan-schema");
  domain = await import("../../app/lib/floor-plan/floor-plan");
  server = await import("../../app/lib/floor-plan/floor-plan.server");
  estimates = await import("../../app/lib/estimates/estimates.server");
  priceItems = await import("../../app/lib/price-list/price-items.server");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  memoryStorageReset();
  await db.delete(floorPlanSchema.floorRoom);
  await db.delete(floorPlanSchema.floorPlan);
  await db.delete(aiSchema.aiCall);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(priceListSchema.priceItem);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("floor-plan file boundary", () => {
  it("accepts a photo and a PDF only when the bytes match the declared type", () => {
    expect(domain.validateFloorPlanFile("image/png", PNG_BYTES)).toEqual({
      ok: true,
      mimeType: "image/png",
      extension: "png",
    });
    expect(domain.validateFloorPlanFile("application/pdf", PDF_BYTES)).toEqual({
      ok: true,
      mimeType: "application/pdf",
      extension: "pdf",
    });

    expect(domain.validateFloorPlanFile("image/jpeg", PNG_BYTES)).toMatchObject(
      { ok: false },
    );
    expect(domain.validateFloorPlanFile("text/plain", PNG_BYTES)).toMatchObject(
      { ok: false },
    );
    expect(
      domain.validateFloorPlanFile("image/png", new Uint8Array()),
    ).toMatchObject({ ok: false });
    expect(
      domain.validateFloorPlanFile(
        "image/png",
        new Uint8Array(domain.FLOOR_PLAN_MAX_BYTES + 1),
      ),
    ).toMatchObject({ ok: false, error: expect.stringContaining("10 МБ") });
  });

  it("refuses a request whose declared body is over the cap", () => {
    const request = new Request("http://localhost/floor-plans", {
      method: "POST",
      headers: {
        "content-length": String(domain.FLOOR_PLAN_REQUEST_MAX_BYTES + 1),
      },
    });

    expect(domain.exceedsFloorPlanRequestLimit(request)).toBe(true);
    expect(
      domain.exceedsFloorPlanRequestLimit(
        new Request("http://localhost/floor-plans", { method: "POST" }),
      ),
    ).toBe(false);
  });
});

describe("room measurements", () => {
  it("reads the Russian comma and keeps the area in thousandths", () => {
    expect(
      domain.parseRoomInput({
        name: "  Гостиная ",
        area: "20,5",
        doors: "1",
        windows: "2",
        arches: "",
      }),
    ).toEqual({
      ok: true,
      room: {
        name: "Гостиная",
        areaMilli: 20_500,
        doors: 1,
        windows: 2,
        arches: 0,
      },
    });
  });

  it("rejects a missing name, a zero area and impossible openings", () => {
    expect(
      domain.parseRoomInput({
        name: "",
        area: "10",
        doors: "",
        windows: "",
        arches: "",
      }),
    ).toMatchObject({ ok: false });
    expect(
      domain.parseRoomInput({
        name: "Кухня",
        area: "0",
        doors: "",
        windows: "",
        arches: "",
      }),
    ).toMatchObject({ ok: false });
    expect(
      domain.parseRoomInput({
        name: "Кухня",
        area: "10",
        doors: "51",
        windows: "",
        arches: "",
      }),
    ).toMatchObject({ ok: false });
  });

  it("reads repeated rows, ignores a blank row and names the broken one", () => {
    const form = new FormData();

    form.set("roomCount", "3");
    form.set("room-0-name", "Гостиная");
    form.set("room-0-area", "20");
    form.set("room-0-doors", "1");
    form.set("room-1-name", "");
    form.set("room-2-name", "Кухня");
    form.set("room-2-area", "10");
    form.set("room-2-windows", "2");

    expect(domain.parseRoomsFromForm(form)).toEqual({
      ok: true,
      rooms: [
        {
          name: "Гостиная",
          areaMilli: 20_000,
          doors: 1,
          windows: 0,
          arches: 0,
        },
        { name: "Кухня", areaMilli: 10_000, doors: 0, windows: 2, arches: 0 },
      ],
    });

    form.set("room-2-area", "-1");

    expect(domain.parseRoomsFromForm(form)).toMatchObject({
      ok: false,
      error: expect.stringContaining("Комната 3"),
    });
  });
});

describe("rooms to estimate lines", () => {
  const rooms = [
    { name: "Гостиная", areaMilli: 20_500, doors: 1, windows: 2, arches: 0 },
    { name: "Кухня", areaMilli: 10_000, doors: 0, windows: 0, arches: 1 },
  ];
  const works = [
    {
      id: "area",
      name: "Шпаклёвка стен",
      unit: "м²",
      priceMinor: 30_000,
      costMinor: 12_000,
      category: "Отделка",
    },
    {
      id: "piece",
      name: "Установка двери",
      unit: "шт.",
      priceMinor: 500_000,
      costMinor: 200_000,
      category: "Монтаж",
    },
    {
      id: "linear",
      name: "Плинтус",
      unit: "м.п.",
      priceMinor: 50_000,
      costMinor: 20_000,
      category: "Отделка",
    },
  ];

  it("multiplies area works by area and piece works by openings", () => {
    const draft = domain.buildFloorPlanSections(rooms, works);

    expect(draft.sections.map((section) => section.title)).toEqual([
      "Гостиная",
      "Кухня",
    ]);
    expect(draft.sections[0].items).toMatchObject([
      { id: "area", quantityMilli: 20_500 },
      { id: "piece", quantityMilli: 3_000 },
    ]);
    expect(draft.sections[1].items).toMatchObject([
      { id: "area", quantityMilli: 10_000 },
      { id: "piece", quantityMilli: 1_000 },
    ]);
    expect(draft.skippedWorks).toEqual(["Плинтус"]);
    expect(draft.lineCount).toBe(4);
  });

  it("skips a piece work in a room with no openings instead of inventing one", () => {
    const draft = domain.buildFloorPlanSections(
      [{ name: "Кладовая", areaMilli: 3_000, doors: 0, windows: 0, arches: 0 }],
      [works[1]],
    );

    expect(draft.sections).toEqual([]);
    expect(draft.lineCount).toBe(0);
  });

  it("derives a safe title from a full path", () => {
    expect(domain.floorPlanTitleFromFileName("C:\\docs\\plan.pdf")).toBe(
      "plan",
    );
    expect(domain.floorPlanTitleFromFileName("")).toBe("Планировка");
  });
});

async function createPlanWithFile(userId = "user-a") {
  const created = await server.createFloorPlan(userId, {
    title: "Квартира",
    file: { fileName: "plan.png", mimeType: "image/png", bytes: PNG_BYTES },
  });

  if (!created.ok) throw new Error(created.error);

  return created.planId;
}

describe("floor-plan storage", () => {
  it("stores a validated file outside public and reads it back", async () => {
    const planId = await createPlanWithFile();
    const view = await server.getFloorPlanForUser("user-a", planId);

    expect(view?.plan).toMatchObject({
      title: "Квартира",
      fileName: "plan.png",
      mimeType: "image/png",
      sizeBytes: PNG_BYTES.byteLength,
    });
    expect(view?.plan.storageKey).toMatch(
      /^users\/user-a\/floor-plans\/[0-9a-f-]{36}\.png$/,
    );

    const read = await server.readFloorPlanFile("user-a", planId);

    expect(read?.mimeType).toBe("image/png");
    expect([...(read?.bytes ?? [])]).toEqual([...PNG_BYTES]);
    expect(memoryHasFile(view?.plan.storageKey ?? "missing")).toBe(true);
    expect(await server.readFloorPlanFile("user-b", planId)).toBeNull();
  });

  it("refuses an invalid file and writes no row", async () => {
    const created = await server.createFloorPlan("user-a", {
      file: {
        fileName: "plan.png",
        mimeType: "image/jpeg",
        bytes: PNG_BYTES,
      },
    });

    expect(created).toMatchObject({ ok: false });
    expect(await server.listFloorPlans("user-a")).toEqual([]);
  });

  it("replaces and clears rooms, and refuses a foreign plan", async () => {
    const created = await server.createFloorPlan("user-a");

    if (!created.ok) throw new Error(created.error);

    const rooms = [
      { name: "Гостиная", areaMilli: 20_000, doors: 1, windows: 1, arches: 0 },
      { name: "Кухня", areaMilli: 10_000, doors: 1, windows: 0, arches: 0 },
    ];

    expect(
      await server.replaceFloorPlanRooms("user-a", created.planId, rooms),
    ).toBe(true);
    expect(
      (await server.getFloorPlanForUser("user-a", created.planId))?.rooms.map(
        (room) => room.name,
      ),
    ).toEqual(["Гостиная", "Кухня"]);

    expect(
      await server.replaceFloorPlanRooms("user-b", created.planId, rooms),
    ).toBe(false);
    expect(
      await server.replaceFloorPlanRooms("user-a", created.planId, []),
    ).toBe(true);
    expect(
      (await server.getFloorPlanForUser("user-a", created.planId))?.rooms,
    ).toEqual([]);
  });

  it("deletes the row and its file", async () => {
    const planId = await createPlanWithFile();
    const view = await server.getFloorPlanForUser("user-a", planId);

    expect(await server.deleteFloorPlan("user-b", planId)).toBe(false);
    expect(await server.deleteFloorPlan("user-a", planId)).toBe(true);
    expect(await server.getFloorPlanForUser("user-a", planId)).toBeNull();
    expect(await server.readFloorPlanFile("user-a", planId)).toBeNull();
    expect(memoryHasFile(view?.plan.storageKey ?? "missing")).toBe(false);
  });
});

describe("floor-plan parse", () => {
  it("reports unsupported without charging or touching manual rooms", async () => {
    const planId = await createPlanWithFile();
    const provider: AiProvider = {
      ...fakeProvider(),
      parseFloorPlan: async () => ({
        supported: false,
        reason: "Компьютерное зрение не подключено.",
      }),
    };

    await server.replaceFloorPlanRooms("user-a", planId, [
      { name: "Гостиная", areaMilli: 20_000, doors: 0, windows: 0, arches: 0 },
    ]);

    const result = await server.runFloorPlanParse("user-a", planId, {
      provider,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "unsupported",
      message: "Компьютерное зрение не подключено.",
    });
    expect(await db.select().from(aiSchema.aiCall)).toEqual([]);
    expect(
      (await server.getFloorPlanForUser("user-a", planId))?.rooms[0].name,
    ).toBe("Гостиная");
  });

  it("records the model, tokens and cost, and stores the recognised rooms", async () => {
    const planId = await createPlanWithFile();
    const provider = fakeProvider([
      { name: "Гостиная", areaMilli: 20_500, doors: 1, windows: 2, arches: 0 },
      { name: "Кухня", areaMilli: 10_000, doors: 1, windows: 0, arches: 0 },
    ]);

    const result = await server.runFloorPlanParse("user-a", planId, {
      provider,
    });

    expect(result).toMatchObject({ ok: true, rooms: 2 });
    expect(provider.parseFloorPlan).toHaveBeenCalledTimes(1);
    expect(provider.parseFloorPlan.mock.calls[0][0]).toMatchObject({
      mimeType: "image/png",
      fileName: "plan.png",
    });

    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: "floor_plan",
      provider: "local",
      model: "fake-floor-plan-model",
      status: "ok",
      charged: true,
      inputTokens: 1_200,
      outputTokens: 400,
    });
    expect(calls[0].costMicros).toBeGreaterThan(0);
    expect(
      (await server.getFloorPlanForUser("user-a", planId))?.rooms.map(
        (room) => [room.name, room.areaMilli],
      ),
    ).toEqual([
      ["Гостиная", 20_500],
      ["Кухня", 10_000],
    ]);
    expect(await server.getFloorPlanQuota("user-a")).toMatchObject({
      limit: 3,
      used: 1,
      remaining: 2,
    });
  });

  it("stops at the plan limit before calling the provider again", async () => {
    const planId = await createPlanWithFile();
    const provider = fakeProvider();

    for (let index = 0; index < 3; index += 1) {
      expect(
        await server.runFloorPlanParse("user-a", planId, { provider }),
      ).toMatchObject({ ok: true });
    }

    const refused = await server.runFloorPlanParse("user-a", planId, {
      provider,
    });

    expect(refused).toMatchObject({ ok: false, reason: "quota" });
    expect(provider.parseFloorPlan).toHaveBeenCalledTimes(3);
  });

  it("keeps the manual rooms and logs an error when the provider fails", async () => {
    const planId = await createPlanWithFile();
    const provider: AiProvider = {
      ...fakeProvider(),
      parseFloorPlan: async () => {
        throw new Error("provider exploded");
      },
    };

    await server.replaceFloorPlanRooms("user-a", planId, [
      { name: "Гостиная", areaMilli: 20_000, doors: 0, windows: 0, arches: 0 },
    ]);

    const result = await server.runFloorPlanParse("user-a", planId, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "provider" });
    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      kind: "floor_plan",
      status: "error",
      charged: false,
      costMicros: 0,
    });
    expect(
      (await server.getFloorPlanForUser("user-a", planId))?.rooms[0].name,
    ).toBe("Гостиная");
  });

  it("does not charge when the provider sends no rooms", async () => {
    const planId = await createPlanWithFile();
    const provider = fakeProvider([]);

    const result = await server.runFloorPlanParse("user-a", planId, {
      provider,
    });

    expect(result).toMatchObject({ ok: false, reason: "provider" });
    const calls = await db.select().from(aiSchema.aiCall);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ status: "ok", charged: false });
  });
});

async function planWithRooms() {
  const planId = await createPlanWithFile();

  await server.replaceFloorPlanRooms("user-a", planId, [
    { name: "Гостиная", areaMilli: 20_000, doors: 1, windows: 1, arches: 0 },
    { name: "Кухня", areaMilli: 10_000, doors: 0, windows: 0, arches: 1 },
  ]);

  return planId;
}

describe("estimate from confirmed rooms", () => {
  it("creates a draft with one section per room and catalogue prices", async () => {
    const planId = await planWithRooms();
    const areaWork = await createWork();
    const pieceWork = await createWork({
      name: "Установка двери",
      unit: "шт.",
      priceMinor: 500_000,
      costMinor: 200_000,
      category: "Монтаж",
    });
    const linearWork = await createWork({
      name: "Плинтус",
      unit: "м.п.",
      priceMinor: 50_000,
      category: "Отделка",
    });

    const created = await server.createEstimateFromFloorPlan("user-a", planId, [
      areaWork,
      pieceWork,
      linearWork,
      "missing",
    ]);

    expect(created).toMatchObject({
      ok: true,
      lineCount: 4,
      skippedWorks: ["Плинтус"],
    });

    if (!created.ok) throw new Error("estimate not created");

    const detail = await estimates.getEstimateForUser(
      "user-a",
      created.estimateId,
    );

    expect(detail).toMatchObject({
      title: "Квартира",
      status: "draft",
      sentAt: null,
    });
    expect(detail?.sections.map((section) => section.title)).toEqual([
      "Гостиная",
      "Кухня",
    ]);
    expect(detail?.sections[0].items).toMatchObject([
      {
        name: "Шпаклёвка стен",
        unit: "м²",
        quantityMilli: 20_000,
        unitPriceMinor: 30_000,
      },
      {
        name: "Установка двери",
        unit: "шт.",
        quantityMilli: 2_000,
        unitPriceMinor: 500_000,
      },
    ]);
    expect(detail?.sections[1].items).toMatchObject([
      { name: "Шпаклёвка стен", quantityMilli: 10_000 },
      { name: "Установка двери", quantityMilli: 1_000 },
    ]);
  });

  it("refuses an empty selection and a plan without rooms", async () => {
    const planId = await planWithRooms();
    const work = await createWork();

    expect(
      await server.createEstimateFromFloorPlan("user-a", planId, []),
    ).toMatchObject({ ok: false, reason: "empty" });

    const emptyPlan = await server.createFloorPlan("user-a");

    if (!emptyPlan.ok) throw new Error(emptyPlan.error);

    expect(
      await server.createEstimateFromFloorPlan("user-a", emptyPlan.planId, [
        work,
      ]),
    ).toMatchObject({ ok: false, reason: "no_rooms" });
  });

  it("applies the free estimate limit inside the same path", async () => {
    const planId = await planWithRooms();
    const work = await createWork();

    for (let index = 0; index < 3; index += 1) {
      await db.insert(estimatesSchema.estimate).values({
        id: "estimate-" + index,
        userId: "user-a",
        title: "Существующая",
      });
    }

    expect(
      await server.createEstimateFromFloorPlan("user-a", planId, [work]),
    ).toMatchObject({ ok: false, reason: "limit" });
  });

  it("refuses another user's plan", async () => {
    const planId = await planWithRooms();
    const work = await createWork({}, "user-b");

    expect(
      await server.createEstimateFromFloorPlan("user-b", planId, [work]),
    ).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("floor-plan retention", () => {
  it("removes expired rows and their files", async () => {
    const expiredId = await createPlanWithFile();
    const expired = await server.getFloorPlanForUser("user-a", expiredId);
    const recentId = await createPlanWithFile();

    const removed = await server.pruneFloorPlans(
      new Date(Date.now() + 31 * 24 * 60 * 60 * 1_000),
      30,
    );

    expect(removed).toBe(2);
    expect(await server.getFloorPlanForUser("user-a", expiredId)).toBeNull();
    expect(await server.getFloorPlanForUser("user-a", recentId)).toBeNull();
    expect(memoryHasFile(expired?.plan.storageKey ?? "missing")).toBe(false);
  });

  it("keeps a plan inside the retention window", async () => {
    const planId = await createPlanWithFile();

    expect(await server.pruneFloorPlans(new Date(), 30)).toBe(0);
    expect(await server.getFloorPlanForUser("user-a", planId)).not.toBeNull();
  });
});
