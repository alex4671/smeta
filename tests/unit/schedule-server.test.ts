process.env.DATABASE_URL = ":memory:";

import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

type Db = (typeof import("../../app/lib/db/db.server"))["db"];
type AuthSchema = typeof import("../../app/lib/db/schema");
type EstimatesSchema = typeof import("../../app/lib/db/estimates-schema");
type ActsSchema = typeof import("../../app/lib/db/acts-schema");
type ScheduleSchema = typeof import("../../app/lib/db/schedule-schema");
type Estimates = typeof import("../../app/lib/estimates/estimates.server");
type Acts = typeof import("../../app/lib/acts/acts.server");
type Schedule = typeof import("../../app/lib/schedule/schedule.server");
type ScheduleDomain = typeof import("../../app/lib/schedule/schedule");

let db: Db;
let authSchema: AuthSchema;
let estimatesSchema: EstimatesSchema;
let actsSchema: ActsSchema;
let scheduleSchema: ScheduleSchema;
let estimates: Estimates;
let acts: Acts;
let schedule: Schedule;
let domain: ScheduleDomain;

const day = (iso: string) => new Date(iso + "T00:00:00.000Z");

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
  const sectionId = await estimates.addSection(userId, estimateId, "Работы");

  if (!sectionId) throw new Error("section not created");

  await estimates.addItem(userId, estimateId, sectionId, {
    name: "Поклейка обоев",
    unit: "м²",
    quantityMilli: 10_000,
    unitPriceMinor: 100_000,
  });

  return { estimateId, sectionId };
}

function input(
  overrides: Partial<Parameters<typeof schedule.addScheduleTask>[2]> = {},
): Parameters<typeof schedule.addScheduleTask>[2] {
  return {
    kind: "stage",
    title: "Штукатурка стен",
    description: "",
    startDate: day("2026-12-01"),
    dueDate: day("2026-12-10"),
    status: "planned",
    clientVisible: true,
    reminderDaysBefore: null,
    sectionId: null,
    dependencyIds: [],
    ...overrides,
  };
}

async function itemsOf(userId: string, estimateId: string) {
  const detail = await estimates.getEstimateForUser(userId, estimateId);

  return detail?.sections.flatMap((section) => section.items) ?? [];
}

beforeAll(async () => {
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const dbModule = await import("../../app/lib/db/db.server");

  db = dbModule.db;
  authSchema = await import("../../app/lib/db/schema");
  estimatesSchema = await import("../../app/lib/db/estimates-schema");
  actsSchema = await import("../../app/lib/db/acts-schema");
  scheduleSchema = await import("../../app/lib/db/schedule-schema");
  estimates = await import("../../app/lib/estimates/estimates.server");
  acts = await import("../../app/lib/acts/acts.server");
  schedule = await import("../../app/lib/schedule/schedule.server");
  domain = await import("../../app/lib/schedule/schedule");

  migrate(db, { migrationsFolder: "./drizzle" });
});

beforeEach(async () => {
  await db.delete(scheduleSchema.estimateScheduleDependency);
  await db.delete(scheduleSchema.estimateScheduleTask);
  await db.delete(actsSchema.estimateAct);
  await db.delete(estimatesSchema.estimateApproval);
  await db.delete(estimatesSchema.estimateRevision);
  await db.delete(estimatesSchema.shareLink);
  await db.delete(estimatesSchema.estimateItem);
  await db.delete(estimatesSchema.estimateSection);
  await db.delete(estimatesSchema.estimate);
  await db.delete(estimatesSchema.contractorProfile);
  await db.delete(authSchema.user);
  await seedUser("user-a");
  await seedUser("user-b");
});

describe("schedule reads and writes", () => {
  it("creates stages with dates and dependencies", async () => {
    const { estimateId } = await seedEstimate();
    const first = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Демонтаж" }),
    );
    const second = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({
        title: "Штукатурка",
        startDate: day("2026-12-11"),
        dueDate: day("2026-12-20"),
        dependencyIds: first.ok ? [first.taskId] : [],
      }),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    const view = await schedule.listScheduleTasks(
      "user-a",
      estimateId,
      day("2026-12-05"),
    );

    expect(view?.tasks).toHaveLength(2);
    expect(
      view?.tasks.find((entry) => entry.task.title === "Штукатурка"),
    ).toMatchObject({
      phase: "blocked",
      dependencyIds: [first.ok ? first.taskId : ""],
    });
    expect(view?.summary).toMatchObject({ total: 2, blocked: 1, overdue: 0 });
  });

  it("refuses a dependency cycle and a foreign estimate", async () => {
    const { estimateId } = await seedEstimate();
    const first = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Первый" }),
    );

    if (!first.ok) throw new Error("first failed");

    const second = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Второй", dependencyIds: [first.taskId] }),
    );

    if (!second.ok) throw new Error("second failed");

    const cycle = await schedule.updateScheduleTask(
      "user-a",
      estimateId,
      first.taskId,
      input({ title: "Первый", dependencyIds: [second.taskId] }),
    );

    expect(cycle).toMatchObject({
      ok: false,
      reason: "invalid",
      message: expect.stringContaining("замкнутый круг"),
    });

    const foreign = await schedule.addScheduleTask(
      "user-b",
      estimateId,
      input({ title: "Чужой" }),
    );

    expect(foreign).toEqual({ ok: false, reason: "not_found" });
    expect(await schedule.listScheduleTasks("user-b", estimateId)).toBeNull();
  });

  it("keeps a stage when its estimate section is deleted", async () => {
    const { estimateId, sectionId } = await seedEstimate();
    const created = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Штукатурка", sectionId }),
    );

    if (!created.ok) throw new Error("task failed");

    expect(await estimates.deleteSection("user-a", estimateId, sectionId)).toBe(
      true,
    );

    const view = await schedule.listScheduleTasks("user-a", estimateId);

    expect(view?.tasks[0]?.task).toMatchObject({
      title: "Штукатурка",
      sectionId: null,
      sectionTitle: "Работы",
    });
  });
});

describe("customer visibility", () => {
  it("returns only visible stages and never leaks a hidden predecessor title", async () => {
    const { estimateId } = await seedEstimate();
    const hidden = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Внутренняя закупка", clientVisible: false }),
    );

    if (!hidden.ok) throw new Error("hidden failed");

    await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({
        title: "Укладка плитки",
        startDate: day("2026-12-11"),
        dueDate: day("2026-12-20"),
        clientVisible: true,
        dependencyIds: [hidden.taskId],
      }),
    );

    const publicRows = await schedule.listPublicScheduleTasks(
      estimateId,
      day("2026-12-05"),
    );

    expect(publicRows).toHaveLength(1);
    expect(publicRows[0]).toMatchObject({
      phase: "blocked",
      dependencyTitles: [],
    });
    expect(publicRows[0]?.task.title).toBe("Укладка плитки");
    expect(JSON.stringify(publicRows)).not.toContain("Внутренняя закупка");
  });
});

describe("completion and acts", () => {
  it("links a completed stage to this estimate's act and rejects a foreign one", async () => {
    const { estimateId } = await seedEstimate();
    const items = await itemsOf("user-a", estimateId);
    const itemId = items[0]?.id;

    if (!itemId) throw new Error("item missing");

    const issued = await acts.issueAct("user-a", estimateId, {
      periodStart: day("2026-12-01"),
      periodEnd: day("2026-12-05"),
      confirmDuplicate: false,
      lines: [{ lineId: itemId, quantityMilli: 2_000 }],
    });

    if (!issued.ok) throw new Error("act failed");

    const created = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Поклейка" }),
    );

    if (!created.ok) throw new Error("task failed");

    const completed = await schedule.completeScheduleTask(
      "user-a",
      estimateId,
      created.taskId,
      issued.act.id,
    );

    expect(completed).toEqual({ ok: true, taskId: created.taskId });

    const view = await schedule.listScheduleTasks("user-a", estimateId);

    expect(view?.tasks[0]?.task).toMatchObject({
      status: "done",
      completedActId: issued.act.id,
    });
    expect(view?.tasks[0]?.task.completedAt).toBeInstanceOf(Date);

    const own = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Вторая" }),
    );

    if (!own.ok) throw new Error("own failed");

    expect(
      await schedule.completeScheduleTask(
        "user-b",
        estimateId,
        own.taskId,
        issued.act.id,
      ),
    ).toEqual({ ok: false, reason: "not_found" });
    expect(
      await schedule.completeScheduleTask(
        "user-a",
        estimateId,
        own.taskId,
        "missing-act",
      ),
    ).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("reopens a completed stage and clears the act link", async () => {
    const { estimateId } = await seedEstimate();
    const created = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({ title: "Этап" }),
    );

    if (!created.ok) throw new Error("task failed");

    await schedule.completeScheduleTask(
      "user-a",
      estimateId,
      created.taskId,
      null,
    );
    expect(
      await schedule.reopenScheduleTask("user-a", estimateId, created.taskId),
    ).toBe(true);

    const view = await schedule.listScheduleTasks("user-a", estimateId);

    expect(view?.tasks[0]?.task).toMatchObject({
      status: "planned",
      completedAt: null,
      completedActId: null,
    });
  });
});

describe("reminders", () => {
  it("emits one outbox event per deadline even when the tick repeats", async () => {
    const { estimateId } = await seedEstimate();
    const created = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({
        title: "Стяжка пола",
        dueDate: day("2026-12-10"),
        reminderDaysBefore: 1,
      }),
    );

    if (!created.ok) throw new Error("task failed");

    const notificationsSchema =
      await import("../../app/lib/db/notifications-schema");
    const first = await schedule.runScheduleReminderTick(day("2026-12-09"));
    const second = await schedule.runScheduleReminderTick(day("2026-12-09"));
    const events = await db
      .select()
      .from(notificationsSchema.notificationEvent)
      .where(
        eq(notificationsSchema.notificationEvent.eventType, "schedule.due"),
      );

    expect(first).toMatchObject({ checked: 1, created: 1, failed: 0 });
    expect(second).toMatchObject({ checked: 1, created: 0, failed: 0 });
    expect(events).toHaveLength(1);
    expect(events[0]?.objectId).toBe(
      domain.reminderObjectId({
        id: created.taskId,
        dueDate: day("2026-12-10"),
        reminderDaysBefore: 1,
      }),
    );
    expect(JSON.parse(events[0]?.payload ?? "{}")).toMatchObject({
      taskTitle: "Стяжка пола",
      dueDateLabel: "10.12.2026",
      daysBefore: 1,
    });
  });

  it("skips a completed stage and a stage without a reminder", async () => {
    const { estimateId } = await seedEstimate();
    const done = await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({
        title: "Готово",
        dueDate: day("2026-12-10"),
        reminderDaysBefore: 0,
      }),
    );

    if (!done.ok) throw new Error("task failed");

    await schedule.completeScheduleTask(
      "user-a",
      estimateId,
      done.taskId,
      null,
    );
    await schedule.addScheduleTask(
      "user-a",
      estimateId,
      input({
        title: "Без напоминания",
        dueDate: day("2026-12-10"),
        reminderDaysBefore: null,
      }),
    );

    const result = await schedule.runScheduleReminderTick(day("2026-12-10"));

    expect(result).toMatchObject({ checked: 0, created: 0 });
  });
});
