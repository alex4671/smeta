import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray } from "drizzle-orm";

import { appLink } from "../auth/urls";
import { db } from "../db/db.server";
import { estimateAct } from "../db/acts-schema";
import {
  estimateScheduleDependency,
  estimateScheduleTask,
} from "../db/schedule-schema";
import { estimate, estimateSection } from "../db/estimates-schema";
import { emitNotification } from "../notifications/outbox.server";
import { formatRuDate } from "../utils/dates";
import {
  createsDependencyCycle,
  reminderIsDue,
  reminderObjectId,
  scheduleTaskPhase,
  summarizeSchedule,
  type ScheduleDependencyEdge,
  type ScheduleInput,
  type SchedulePhase,
  type ScheduleSummary,
} from "./schedule";

export type ScheduleTaskRow = typeof estimateScheduleTask.$inferSelect;
export type ScheduleDependencyRow =
  typeof estimateScheduleDependency.$inferSelect;

export type ScheduleTaskView = {
  task: ScheduleTaskRow;
  dependencyIds: string[];
  phase: SchedulePhase;
};

export type ScheduleView = {
  tasks: ScheduleTaskView[];
  edges: ScheduleDependencyEdge[];
  summary: ScheduleSummary;
};

export type ScheduleMutationResult =
  | { ok: true; taskId: string }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid"; message: string };

async function ownedEstimateIds(
  userId: string,
  estimateId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: estimate.id })
    .from(estimate)
    .where(and(eq(estimate.id, estimateId), eq(estimate.userId, userId)))
    .limit(1);

  return row?.id ?? null;
}

async function ownedTask(
  userId: string,
  estimateId: string,
  taskId: string,
): Promise<ScheduleTaskRow | null> {
  const [row] = await db
    .select()
    .from(estimateScheduleTask)
    .where(
      and(
        eq(estimateScheduleTask.id, taskId),
        eq(estimateScheduleTask.estimateId, estimateId),
        eq(estimateScheduleTask.userId, userId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function rowsForEstimate(estimateId: string): Promise<{
  tasks: ScheduleTaskRow[];
  edges: ScheduleDependencyEdge[];
}> {
  const tasks = await db
    .select()
    .from(estimateScheduleTask)
    .where(eq(estimateScheduleTask.estimateId, estimateId))
    .orderBy(
      asc(estimateScheduleTask.startDate),
      asc(estimateScheduleTask.position),
      asc(estimateScheduleTask.createdAt),
    );
  const taskIds = tasks.map((task) => task.id);

  if (taskIds.length === 0) return { tasks, edges: [] };

  const dependencyRows = await db
    .select({
      taskId: estimateScheduleDependency.taskId,
      dependsOnTaskId: estimateScheduleDependency.dependsOnTaskId,
    })
    .from(estimateScheduleDependency)
    .where(inArray(estimateScheduleDependency.taskId, taskIds));

  return { tasks, edges: dependencyRows };
}

/** The owner's full schedule, with the derived phase of every stage. */
export async function listScheduleTasks(
  userId: string,
  estimateId: string,
  today: Date = new Date(),
): Promise<ScheduleView | null> {
  if (!(await ownedEstimateIds(userId, estimateId))) return null;

  const { tasks, edges } = await rowsForEstimate(estimateId);
  const byId = new Map(tasks.map((task) => [task.id, task] as const));

  return {
    tasks: tasks.map((task) => ({
      task,
      dependencyIds: edges
        .filter((edge) => edge.taskId === task.id)
        .map((edge) => edge.dependsOnTaskId),
      phase: scheduleTaskPhase(task, edges, byId, today),
    })),
    edges,
    summary: summarizeSchedule(tasks, edges, today),
  };
}

/**
 * The customer's side: only client-visible tasks. Dependencies on hidden
 * tasks still gate the phase, but their titles never leave the server.
 */
export async function listPublicScheduleTasks(
  estimateId: string,
  today: Date = new Date(),
): Promise<
  Array<{
    task: ScheduleTaskRow;
    phase: SchedulePhase;
    dependencyIds: string[];
    dependencyTitles: string[];
  }>
> {
  const { tasks, edges } = await rowsForEstimate(estimateId);
  const byId = new Map(tasks.map((task) => [task.id, task] as const));
  const visible = tasks.filter((task) => task.clientVisible);
  const visibleIds = new Set(visible.map((task) => task.id));

  return visible.map((task) => {
    const dependencyIds = edges
      .filter((edge) => edge.taskId === task.id)
      .map((edge) => edge.dependsOnTaskId);

    return {
      task,
      phase: scheduleTaskPhase(task, edges, byId, today),
      dependencyIds,
      dependencyTitles: dependencyIds
        .filter((id) => visibleIds.has(id))
        .map((id) => byId.get(id)?.title ?? "")
        .filter((title) => title.length > 0),
    };
  });
}

async function validateReferences(
  userId: string,
  estimateId: string,
  input: ScheduleInput,
  taskId: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (input.sectionId) {
    const [section] = await db
      .select({ id: estimateSection.id })
      .from(estimateSection)
      .where(
        and(
          eq(estimateSection.id, input.sectionId),
          eq(estimateSection.estimateId, estimateId),
        ),
      )
      .limit(1);

    if (!section) {
      return {
        ok: false,
        message: "Раздел не найден в этой смете. Обновите страницу.",
      };
    }
  }

  if (input.dependencyIds.length === 0) return { ok: true };

  if (taskId && input.dependencyIds.includes(taskId)) {
    return { ok: false, message: "Этап не может зависеть сам от себя." };
  }

  const dependencies = await db
    .select({ id: estimateScheduleTask.id })
    .from(estimateScheduleTask)
    .where(
      and(
        eq(estimateScheduleTask.estimateId, estimateId),
        eq(estimateScheduleTask.userId, userId),
        inArray(estimateScheduleTask.id, input.dependencyIds),
      ),
    );

  if (dependencies.length !== input.dependencyIds.length) {
    return {
      ok: false,
      message: "Выбранный предыдущий этап не найден. Обновите страницу.",
    };
  }

  const { edges } = await rowsForEstimate(estimateId);
  const others = taskId
    ? edges.filter((edge) => edge.taskId !== taskId)
    : edges;

  for (const dependencyId of input.dependencyIds) {
    if (taskId && createsDependencyCycle(others, taskId, dependencyId)) {
      return {
        ok: false,
        message:
          "Этап не может зависеть от этапа, который уже ждёт его: получится замкнутый круг.",
      };
    }
  }

  return { ok: true };
}

async function sectionTitleOf(
  estimateId: string,
  sectionId: string | null,
): Promise<string> {
  if (!sectionId) return "";

  const [section] = await db
    .select({ title: estimateSection.title })
    .from(estimateSection)
    .where(
      and(
        eq(estimateSection.id, sectionId),
        eq(estimateSection.estimateId, estimateId),
      ),
    )
    .limit(1);

  return section?.title ?? "";
}

export async function addScheduleTask(
  userId: string,
  estimateId: string,
  input: ScheduleInput,
): Promise<ScheduleMutationResult> {
  if (!(await ownedEstimateIds(userId, estimateId))) {
    return { ok: false, reason: "not_found" };
  }

  const valid = await validateReferences(userId, estimateId, input, null);

  if (!valid.ok) {
    return { ok: false, reason: "invalid", message: valid.message };
  }

  const sectionTitle = await sectionTitleOf(estimateId, input.sectionId);
  const existing = await db
    .select({ id: estimateScheduleTask.id })
    .from(estimateScheduleTask)
    .where(eq(estimateScheduleTask.estimateId, estimateId));
  const id = randomUUID();
  const now = new Date();

  db.transaction((tx) => {
    tx.insert(estimateScheduleTask)
      .values({
        id,
        userId,
        estimateId,
        kind: input.kind,
        title: input.title,
        description: input.description,
        startDate: input.startDate,
        dueDate: input.dueDate,
        status: input.status,
        clientVisible: input.clientVisible,
        reminderDaysBefore: input.reminderDaysBefore,
        sectionId: input.sectionId,
        sectionTitle,
        completedAt: input.status === "done" ? now : null,
        position: existing.length,
      })
      .run();

    if (input.dependencyIds.length > 0) {
      tx.insert(estimateScheduleDependency)
        .values(
          input.dependencyIds.map((dependsOnTaskId) => ({
            id: randomUUID(),
            taskId: id,
            dependsOnTaskId,
          })),
        )
        .run();
    }
  });

  return { ok: true, taskId: id };
}

export async function updateScheduleTask(
  userId: string,
  estimateId: string,
  taskId: string,
  input: ScheduleInput,
): Promise<ScheduleMutationResult> {
  const current = await ownedTask(userId, estimateId, taskId);

  if (!current) return { ok: false, reason: "not_found" };

  const valid = await validateReferences(userId, estimateId, input, taskId);

  if (!valid.ok) {
    return { ok: false, reason: "invalid", message: valid.message };
  }

  const sectionTitle = await sectionTitleOf(estimateId, input.sectionId);
  const now = new Date();
  const completedAt =
    input.status === "done" ? (current.completedAt ?? now) : null;
  const completedActId =
    input.status === "done" ? current.completedActId : null;

  db.transaction((tx) => {
    tx.update(estimateScheduleTask)
      .set({
        kind: input.kind,
        title: input.title,
        description: input.description,
        startDate: input.startDate,
        dueDate: input.dueDate,
        status: input.status,
        clientVisible: input.clientVisible,
        reminderDaysBefore: input.reminderDaysBefore,
        sectionId: input.sectionId,
        sectionTitle,
        completedAt,
        completedActId,
        updatedAt: now,
      })
      .where(
        and(
          eq(estimateScheduleTask.id, taskId),
          eq(estimateScheduleTask.estimateId, estimateId),
          eq(estimateScheduleTask.userId, userId),
        ),
      )
      .run();

    tx.delete(estimateScheduleDependency)
      .where(eq(estimateScheduleDependency.taskId, taskId))
      .run();

    if (input.dependencyIds.length > 0) {
      tx.insert(estimateScheduleDependency)
        .values(
          input.dependencyIds.map((dependsOnTaskId) => ({
            id: randomUUID(),
            taskId,
            dependsOnTaskId,
          })),
        )
        .run();
    }
  });

  return { ok: true, taskId };
}

export async function deleteScheduleTask(
  userId: string,
  estimateId: string,
  taskId: string,
): Promise<boolean> {
  const current = await ownedTask(userId, estimateId, taskId);

  if (!current) return false;

  await db
    .delete(estimateScheduleTask)
    .where(
      and(
        eq(estimateScheduleTask.id, taskId),
        eq(estimateScheduleTask.estimateId, estimateId),
        eq(estimateScheduleTask.userId, userId),
      ),
    )
    .run();

  return true;
}

/**
 * Mark a stage done, optionally naming the act that closed it. The act must
 * be one of this estimate's acts; a foreign or missing act is a rejected
 * write, never a silent unlink.
 */
export async function completeScheduleTask(
  userId: string,
  estimateId: string,
  taskId: string,
  actId: string | null,
): Promise<ScheduleMutationResult> {
  const current = await ownedTask(userId, estimateId, taskId);

  if (!current) return { ok: false, reason: "not_found" };

  if (actId) {
    const [act] = await db
      .select({ id: estimateAct.id })
      .from(estimateAct)
      .where(
        and(
          eq(estimateAct.id, actId),
          eq(estimateAct.estimateId, estimateId),
          eq(estimateAct.userId, userId),
        ),
      )
      .limit(1);

    if (!act) {
      return {
        ok: false,
        reason: "invalid",
        message: "Акт не найден в этой смете. Обновите страницу.",
      };
    }
  }

  const now = new Date();

  await db
    .update(estimateScheduleTask)
    .set({
      status: "done",
      completedAt: current.completedAt ?? now,
      completedActId: actId,
      updatedAt: now,
    })
    .where(
      and(
        eq(estimateScheduleTask.id, taskId),
        eq(estimateScheduleTask.estimateId, estimateId),
        eq(estimateScheduleTask.userId, userId),
      ),
    )
    .run();

  return { ok: true, taskId };
}

export async function reopenScheduleTask(
  userId: string,
  estimateId: string,
  taskId: string,
): Promise<boolean> {
  const current = await ownedTask(userId, estimateId, taskId);

  if (!current) return false;

  await db
    .update(estimateScheduleTask)
    .set({
      status: "planned",
      completedAt: null,
      completedActId: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(estimateScheduleTask.id, taskId),
        eq(estimateScheduleTask.estimateId, estimateId),
        eq(estimateScheduleTask.userId, userId),
      ),
    )
    .run();

  return true;
}

export type ReminderTickResult = {
  checked: number;
  created: number;
  failed: number;
};

/**
 * One reminder pass. Only an open task whose reminder day is today is
 * considered; the outbox deduplicates by task, due date and offset, so a
 * repeated tick never sends a second message for the same deadline.
 */
export async function runScheduleReminderTick(
  now: Date = new Date(),
): Promise<ReminderTickResult> {
  const rows = await db
    .select({
      task: estimateScheduleTask,
      estimateTitle: estimate.title,
    })
    .from(estimateScheduleTask)
    .innerJoin(estimate, eq(estimate.id, estimateScheduleTask.estimateId));

  let checked = 0;
  let created = 0;
  let failed = 0;

  for (const row of rows) {
    if (!reminderIsDue(row.task, now)) continue;

    checked += 1;

    try {
      const result = await emitNotification({
        userId: row.task.userId,
        eventType: "schedule.due",
        objectId: reminderObjectId(row.task),
        payload: {
          estimateTitle: row.estimateTitle,
          estimateUrl: appLink("/estimates/" + row.task.estimateId),
          taskTitle: row.task.title,
          dueDateLabel: formatRuDate(row.task.dueDate),
          daysBefore: row.task.reminderDaysBefore ?? 0,
          occurredAt: now.toISOString(),
        },
      });

      if (result.created) created += 1;
    } catch {
      failed += 1;
    }
  }

  return { checked, created, failed };
}
