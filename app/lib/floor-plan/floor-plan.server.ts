import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
} from "drizzle-orm";

import { monthStart, recordAiCall } from "../ai/ai.server";
import { parseFloorPlanResponse, type AiProvider } from "../ai/provider";
import { aiProviderFromEnv } from "../ai/provider.server";
import { aiConfig, aiCostMicros } from "../ai/config.server";
import { getEntitlements } from "../billing/entitlement.server";
import { db } from "../db/db.server";
import { aiCall } from "../db/ai-schema";
import {
  estimate,
  estimateItem,
  estimateSection,
} from "../db/estimates-schema";
import { floorPlan, floorRoom } from "../db/floor-plan-schema";
import { priceItem } from "../db/price-list-schema";
import {
  assertEstimateCreationAllowedInTransaction,
  EstimateLimitError,
  type EstimateAccess,
} from "../estimates/estimate-access.server";
import { creatorForWorkspace } from "../team/team.server";
import {
  FLOOR_PLAN_RETENTION_DAYS,
  buildFloorPlanSections,
  cleanFloorPlanText,
  floorPlanTitleFromFileName,
  validateFloorPlanFile,
  type RoomMeasurement,
} from "./floor-plan";
import {
  createUploadStorageKey,
  deleteUploadBytes,
  readUploadBytes,
  saveUploadBytes,
} from "../photos/storage.server";

/**
 * Floor-plan persistence and the parse/estimate orchestration.
 *
 * Ownership is enforced here, like the photo module: a foreign plan is the
 * same answer as a missing one. The uploaded file is written before its row
 * and unlinked if the row cannot be written; deleting the row always tries to
 * unlink the file. The database never stores the original path, only a
 * generated key and the detected MIME.
 */

export type FloorPlanRow = typeof floorPlan.$inferSelect;
export type FloorRoomRow = typeof floorRoom.$inferSelect;
export type FloorPlanView = { plan: FloorPlanRow; rooms: FloorRoomRow[] };

export type FloorPlanQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type CreateFloorPlanResult =
  | { ok: true; planId: string }
  | { ok: false; error: string };

export type FloorPlanUpload = {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
};

const MAX_PLAN_TITLE = 120;
const MAX_ROOMS = 50;
const MAX_WORKS = 100;

function shortError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown provider error";

  return error.message.replace(/\s+/gu, " ").slice(0, 300);
}

function safeFileName(fileName: string): string {
  return cleanFloorPlanText(fileName.split(/[\\/]/).pop() ?? "", 160);
}

export async function getFloorPlanQuota(
  userId: string,
  now: Date = new Date(),
): Promise<FloorPlanQuota> {
  const entitlements = await getEntitlements(userId, now);
  const [row] = await db
    .select({ value: count() })
    .from(aiCall)
    .where(
      and(
        eq(aiCall.userId, userId),
        eq(aiCall.kind, "floor_plan"),
        eq(aiCall.status, "ok"),
        eq(aiCall.charged, true),
        gte(aiCall.createdAt, monthStart(now)),
      ),
    );
  const limit = entitlements.limits.aiFloorPlansPerMonth;
  const used = row?.value ?? 0;

  return { limit, used, remaining: Math.max(0, limit - used) };
}

async function findPlan(
  userId: string,
  planId: string,
): Promise<FloorPlanRow | null> {
  const [row] = await db
    .select()
    .from(floorPlan)
    .where(and(eq(floorPlan.id, planId), eq(floorPlan.userId, userId)))
    .limit(1);

  return row ?? null;
}

export async function getFloorPlanForUser(
  userId: string,
  planId: string,
): Promise<FloorPlanView | null> {
  const plan = await findPlan(userId, planId);

  if (!plan) return null;

  const rooms = await db
    .select()
    .from(floorRoom)
    .where(eq(floorRoom.planId, planId))
    .orderBy(asc(floorRoom.position), asc(floorRoom.id));

  return { plan, rooms };
}

export async function listFloorPlans(userId: string): Promise<FloorPlanRow[]> {
  return db
    .select()
    .from(floorPlan)
    .where(eq(floorPlan.userId, userId))
    .orderBy(desc(floorPlan.createdAt), desc(floorPlan.id));
}

/**
 * Create a plan with or without a file. The file is validated and written
 * first; an insert failure removes it so no orphan blob is left behind.
 */
export async function createFloorPlan(
  userId: string,
  input: { title?: string; file?: FloorPlanUpload } = {},
): Promise<CreateFloorPlanResult> {
  const id = randomUUID();
  const fallbackTitle = input.file
    ? floorPlanTitleFromFileName(input.file.fileName)
    : "Планировка";
  const title =
    cleanFloorPlanText(input.title ?? "", MAX_PLAN_TITLE) || fallbackTitle;

  if (!input.file) {
    await db.insert(floorPlan).values({ id, userId, title });
    return { ok: true, planId: id };
  }

  const validation = validateFloorPlanFile(
    input.file.mimeType,
    input.file.bytes,
  );

  if (!validation.ok) return { ok: false, error: validation.error };

  const storageKey = createUploadStorageKey(
    userId,
    "floor-plans",
    validation.extension,
  );

  await saveUploadBytes(storageKey, input.file.bytes);

  try {
    await db.insert(floorPlan).values({
      id,
      userId,
      title,
      fileName: safeFileName(input.file.fileName),
      mimeType: validation.mimeType,
      sizeBytes: input.file.bytes.byteLength,
      storageKey,
    });
  } catch (error) {
    await deleteUploadBytes(storageKey);
    throw error;
  }

  return { ok: true, planId: id };
}

/** Replace the reference file; the previous file is unlinked after commit. */
export async function replaceFloorPlanFile(
  userId: string,
  planId: string,
  file: FloorPlanUpload,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const plan = await findPlan(userId, planId);

  if (!plan) return { ok: false, error: "Планировка не найдена." };

  const validation = validateFloorPlanFile(file.mimeType, file.bytes);

  if (!validation.ok) return { ok: false, error: validation.error };

  const storageKey = createUploadStorageKey(
    userId,
    "floor-plans",
    validation.extension,
  );

  await saveUploadBytes(storageKey, file.bytes);

  try {
    await db
      .update(floorPlan)
      .set({
        fileName: safeFileName(file.fileName),
        mimeType: validation.mimeType,
        sizeBytes: file.bytes.byteLength,
        storageKey,
        updatedAt: new Date(),
      })
      .where(and(eq(floorPlan.id, planId), eq(floorPlan.userId, userId)));
  } catch (error) {
    await deleteUploadBytes(storageKey);
    throw error;
  }

  if (plan.storageKey) await deleteUploadBytes(plan.storageKey);

  return { ok: true };
}

export async function readFloorPlanFile(
  userId: string,
  planId: string,
): Promise<{
  fileName: string;
  mimeType: string;
  bytes: Buffer;
} | null> {
  const plan = await findPlan(userId, planId);

  if (!plan || !plan.storageKey || !plan.mimeType) return null;

  const bytes = await readUploadBytes(plan.storageKey);

  if (!bytes) return null;

  return {
    fileName: plan.fileName ?? "plan",
    mimeType: plan.mimeType,
    bytes,
  };
}

/** Replace every room in one transaction; an empty list clears the plan. */
export async function replaceFloorPlanRooms(
  userId: string,
  planId: string,
  rooms: readonly RoomMeasurement[],
): Promise<boolean> {
  const plan = await findPlan(userId, planId);

  if (!plan) return false;

  const values = rooms.slice(0, MAX_ROOMS).map((room, position) => ({
    id: randomUUID(),
    planId,
    name: cleanFloorPlanText(room.name, 80),
    areaMilli: Math.max(0, Math.trunc(room.areaMilli)),
    doors: Math.max(0, Math.trunc(room.doors)),
    windows: Math.max(0, Math.trunc(room.windows)),
    arches: Math.max(0, Math.trunc(room.arches)),
    position,
  }));

  db.transaction((tx) => {
    tx.delete(floorRoom).where(eq(floorRoom.planId, planId)).run();

    if (values.length > 0) {
      tx.insert(floorRoom).values(values).run();
    }

    tx.update(floorPlan)
      .set({ updatedAt: new Date() })
      .where(eq(floorPlan.id, planId))
      .run();
  });

  return true;
}

export type FloorPlanParseRun =
  | {
      ok: true;
      rooms: number;
      quota: FloorPlanQuota;
      questions: string[];
    }
  | {
      ok: false;
      reason: "not_found" | "no_file" | "quota" | "unsupported" | "provider";
      message: string;
      quota: FloorPlanQuota;
    };

export type FloorPlanParseDeps = {
  provider?: AiProvider;
  now?: Date;
};

/**
 * Ask the provider to recognise the uploaded plan. Every real provider in this
 * deployment answers "unsupported" because it cannot read pixels or PDF
 * geometry; the route then keeps the manual room form right beside the file.
 * A fake provider in tests may return rooms, which are validated here and
 * stored as an editable draft — never sent anywhere automatically.
 */
export async function runFloorPlanParse(
  userId: string,
  planId: string,
  deps: FloorPlanParseDeps = {},
): Promise<FloorPlanParseRun> {
  const now = deps.now ?? new Date();
  const quota = await getFloorPlanQuota(userId, now);
  const plan = await findPlan(userId, planId);

  if (!plan) {
    return {
      ok: false,
      reason: "not_found",
      message: "Планировка не найдена.",
      quota,
    };
  }

  if (!plan.storageKey || !plan.mimeType) {
    return {
      ok: false,
      reason: "no_file",
      message:
        "Сначала загрузите фото или PDF планировки. Комнаты можно ввести вручную и без файла.",
      quota,
    };
  }

  if (quota.remaining <= 0) {
    return {
      ok: false,
      reason: "quota",
      message:
        "Лимит распознаваний планировки на этот месяц исчерпан. Введите комнаты вручную — это не ограничено.",
      quota,
    };
  }

  const bytes = await readUploadBytes(plan.storageKey);

  if (!bytes) {
    return {
      ok: false,
      reason: "no_file",
      message: "Файл планировки не найден. Загрузите его снова.",
      quota,
    };
  }

  const provider = deps.provider ?? aiProviderFromEnv();
  const started = Date.now();

  try {
    const response = await provider.parseFloorPlan({
      fileName: safeFileName(plan.fileName ?? "plan"),
      mimeType: plan.mimeType,
      bytes: new Uint8Array(bytes),
    });

    if (response.supported === false) {
      return {
        ok: false,
        reason: "unsupported",
        message: response.reason,
        quota,
      };
    }

    const parsed = parseFloorPlanResponse(response);
    const config = aiConfig();
    const costMicros = aiCostMicros(parsed.usage, config);
    const charged = parsed.rooms.length > 0;

    await recordAiCall({
      userId,
      kind: "floor_plan",
      provider: provider.id,
      model: provider.model,
      status: "ok",
      charged,
      inputTokens: parsed.usage.inputTokens,
      outputTokens: parsed.usage.outputTokens,
      costMicros,
      durationMs: Date.now() - started,
    });

    if (parsed.rooms.length === 0) {
      return {
        ok: false,
        reason: "provider",
        message:
          "Не удалось выделить комнаты. Размеры сохранены нетронутыми — введите или поправьте их вручную.",
        quota: await getFloorPlanQuota(userId, now),
      };
    }

    await replaceFloorPlanRooms(userId, planId, parsed.rooms);

    return {
      ok: true,
      rooms: parsed.rooms.length,
      questions: parsed.questions,
      quota: await getFloorPlanQuota(userId, now),
    };
  } catch (error) {
    await recordAiCall({
      userId,
      kind: "floor_plan",
      provider: provider.id,
      model: provider.model,
      status: "error",
      charged: false,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      durationMs: Date.now() - started,
      error: shortError(error),
    });

    return {
      ok: false,
      reason: "provider",
      message:
        "Не удалось распознать планировку. Размеры сохранены — введите комнаты вручную или попробуйте позже.",
      quota: await getFloorPlanQuota(userId, now),
    };
  }
}

export type FloorPlanWorkRow = {
  id: string;
  name: string;
  unit: string;
  priceMinor: number;
  costMinor: number;
  category: string;
};

/** Only active works can become room lines; materials are not guessed. */
export async function listFloorPlanWorks(
  userId: string,
): Promise<FloorPlanWorkRow[]> {
  const rows = await db
    .select({
      id: priceItem.id,
      name: priceItem.name,
      unit: priceItem.unit,
      priceMinor: priceItem.priceMinor,
      costMinor: priceItem.costMinor,
      category: priceItem.category,
    })
    .from(priceItem)
    .where(
      and(
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "work"),
        isNull(priceItem.archivedAt),
      ),
    )
    .orderBy(asc(priceItem.category), asc(priceItem.name));

  return rows;
}

export type CreateFloorPlanEstimateResult =
  | {
      ok: true;
      estimateId: string;
      lineCount: number;
      skippedWorks: string[];
    }
  | {
      ok: false;
      reason: "not_found" | "no_rooms" | "empty" | "limit";
      message: string;
      access?: EstimateAccess;
      skippedWorks?: string[];
    };

/**
 * Build a normal draft estimate from the confirmed rooms and the works the
 * contractor ticked. Every line copies the catalogue price, so the result is
 * a priced draft the user still edits and sends by hand.
 */
export async function createEstimateFromFloorPlan(
  userId: string,
  planId: string,
  workIds: readonly string[],
): Promise<CreateFloorPlanEstimateResult> {
  const view = await getFloorPlanForUser(userId, planId);

  if (!view) {
    return {
      ok: false,
      reason: "not_found",
      message: "Планировка не найдена.",
    };
  }

  if (view.rooms.length === 0) {
    return {
      ok: false,
      reason: "no_rooms",
      message: "Добавьте хотя бы одну комнату с площадью.",
    };
  }

  const uniqueIds = [...new Set(workIds)].slice(0, MAX_WORKS);

  if (uniqueIds.length === 0) {
    return {
      ok: false,
      reason: "empty",
      message: "Выберите хотя бы одну работу для сметы.",
    };
  }

  const rows = await db
    .select()
    .from(priceItem)
    .where(
      and(
        eq(priceItem.userId, userId),
        eq(priceItem.kind, "work"),
        isNull(priceItem.archivedAt),
        inArray(priceItem.id, uniqueIds),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const works = uniqueIds.flatMap((id) => {
    const row = byId.get(id);

    return row
      ? [
          {
            id: row.id,
            name: row.name,
            unit: row.unit,
            priceMinor: row.priceMinor,
            costMinor: row.costMinor,
            category: row.category,
          },
        ]
      : [];
  });
  const rooms: RoomMeasurement[] = view.rooms.map((room) => ({
    name: room.name,
    areaMilli: room.areaMilli,
    doors: room.doors,
    windows: room.windows,
    arches: room.arches,
  }));
  const draft = buildFloorPlanSections(rooms, works);

  if (draft.sections.length === 0) {
    return {
      ok: false,
      reason: "empty",
      message:
        "Из выбранных работ и комнат не получилось строк: проверьте количество проёмов и единицы работ.",
      skippedWorks: draft.skippedWorks,
    };
  }

  const entitlements = await getEntitlements(userId);
  const estimateId = randomUUID();
  const title =
    cleanFloorPlanText(view.plan.title, 200) || "Смета по планировке";

  try {
    db.transaction((tx) => {
      assertEstimateCreationAllowedInTransaction(
        tx,
        userId,
        entitlements.limits.estimates,
      );

      tx.insert(estimate)
        .values({
          id: estimateId,
          userId,
          title,
          createdByUserId: creatorForWorkspace(userId),
        })
        .run();

      draft.sections.forEach((section, sectionPosition) => {
        const sectionId = randomUUID();

        tx.insert(estimateSection)
          .values({
            id: sectionId,
            estimateId,
            title: section.title,
            position: sectionPosition,
          })
          .run();

        section.items.forEach((item, itemPosition) => {
          tx.insert(estimateItem)
            .values({
              id: randomUUID(),
              sectionId,
              name: item.name,
              unit: item.unit,
              quantityMilli: item.quantityMilli,
              unitPriceMinor: item.priceMinor,
              priceItemId: item.id,
              kind: "work",
              costPriceMinor: item.costMinor,
              clientVisible: true,
              position: itemPosition,
            })
            .run();
        });
      });
    });
  } catch (error) {
    if (error instanceof EstimateLimitError) {
      return {
        ok: false,
        reason: "limit",
        message: "На бесплатном тарифе можно создать до трёх смет.",
        access: error.access,
      };
    }

    throw error;
  }

  return {
    ok: true,
    estimateId,
    lineCount: draft.lineCount,
    skippedWorks: draft.skippedWorks,
  };
}

/** Delete the row first, then the file; false means foreign or missing. */
export async function deleteFloorPlan(
  userId: string,
  planId: string,
): Promise<boolean> {
  const plan = await findPlan(userId, planId);

  if (!plan) return false;

  const result = await db
    .delete(floorPlan)
    .where(and(eq(floorPlan.id, planId), eq(floorPlan.userId, userId)))
    .run();

  if (result.changes === 0) return false;

  if (plan.storageKey) await deleteUploadBytes(plan.storageKey);

  return true;
}

/**
 * Delete plans older than the retention window and unlink their files. Rows
 * are read first because the cascade removes the keys with the rows. The tick
 * is idempotent and safe to miss: a later pass deletes whatever remains.
 */
export async function pruneFloorPlans(
  now: Date = new Date(),
  retentionDays: number = FLOOR_PLAN_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1_000);
  const rows = await db
    .select({ id: floorPlan.id, storageKey: floorPlan.storageKey })
    .from(floorPlan)
    .where(lt(floorPlan.createdAt, cutoff));

  if (rows.length === 0) return 0;

  await db.delete(floorPlan).where(lt(floorPlan.createdAt, cutoff));

  await Promise.all(
    rows
      .map((row) => row.storageKey)
      .filter((key): key is string => key !== null)
      .map((key) => deleteUploadBytes(key)),
  );

  return rows.length;
}

/**
 * Read the multipart file field without trusting its client-supplied name or
 * type: those are only checked together with the bytes later.
 */
export async function readFloorPlanUpload(
  formData: FormData,
  field = "file",
): Promise<FloorPlanUpload | null> {
  const value = formData.get(field);

  if (!value || typeof value === "string") return null;

  const file = value as File;
  const bytes = new Uint8Array(await file.arrayBuffer());

  return {
    fileName: file.name,
    mimeType: file.type,
    bytes,
  };
}
