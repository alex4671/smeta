/**
 * The work schedule of one estimate: pure rules for dates, dependencies,
 * derived phases and reminders.
 *
 * Planning and evidence are deliberately separate. A stage may be marked done
 * by the crew, optionally with the act that closed it, but the customer's
 * "выполнено" percentage is computed from issued acts. This module therefore
 * answers "what is due, what is blocked, what is late", never "what percent of
 * the estimate is complete".
 */
import { parseDateInput, type ParseResult } from "../estimates/inputs";

export const SCHEDULE_TASK_KINDS = ["stage", "task"] as const;
export type ScheduleTaskKind = (typeof SCHEDULE_TASK_KINDS)[number];

export const SCHEDULE_TASK_STATUSES = [
  "planned",
  "in_progress",
  "done",
  "canceled",
] as const;
export type ScheduleTaskStatus = (typeof SCHEDULE_TASK_STATUSES)[number];

/** The offsets the owner may choose; null means no reminder at all. */
export const SCHEDULE_REMINDER_DAYS = [0, 1, 3, 7] as const;
export type ScheduleReminderDays = (typeof SCHEDULE_REMINDER_DAYS)[number];

export const SCHEDULE_TITLE_MAX = 200;
export const SCHEDULE_DESCRIPTION_MAX = 2000;

const DAY_MS = 86_400_000;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value.trim() : "";
}

function nullableId(formData: FormData, name: string): string | null {
  const value = text(formData, name);

  return value.length === 0 ? null : value;
}

export function readScheduleTaskKind(value: unknown): ScheduleTaskKind | null {
  return typeof value === "string" &&
    (SCHEDULE_TASK_KINDS as readonly string[]).includes(value)
    ? (value as ScheduleTaskKind)
    : null;
}

export function readScheduleTaskStatus(
  value: unknown,
): ScheduleTaskStatus | null {
  return typeof value === "string" &&
    (SCHEDULE_TASK_STATUSES as readonly string[]).includes(value)
    ? (value as ScheduleTaskStatus)
    : null;
}

export function readReminderDays(value: unknown): ScheduleReminderDays | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;

  const days = Number(value);

  return (SCHEDULE_REMINDER_DAYS as readonly number[]).includes(days)
    ? (days as ScheduleReminderDays)
    : null;
}

export function scheduleTaskKindLabel(kind: string): string {
  return kind === "task" ? "Задача" : "Этап";
}

export type ScheduleInput = {
  kind: ScheduleTaskKind;
  title: string;
  description: string;
  startDate: Date;
  dueDate: Date;
  status: ScheduleTaskStatus;
  clientVisible: boolean;
  reminderDaysBefore: ScheduleReminderDays | null;
  sectionId: string | null;
  dependencyIds: string[];
};

/**
 * Parse the create/edit form. A dependency is an estimate task id; the server
 * module additionally proves that every id belongs to the same estimate and
 * that the resulting graph has no cycle.
 */
export function parseScheduleTaskInput(
  formData: FormData,
): ParseResult<ScheduleInput> {
  const title = text(formData, "title");

  if (title.length === 0) {
    return { ok: false, error: "Укажите название этапа." };
  }

  if (title.length > SCHEDULE_TITLE_MAX) {
    return {
      ok: false,
      error: "Название этапа не длиннее " + SCHEDULE_TITLE_MAX + " символов.",
    };
  }

  const description = text(formData, "description");

  if (description.length > SCHEDULE_DESCRIPTION_MAX) {
    return {
      ok: false,
      error:
        "Внутренняя заметка не длиннее " +
        SCHEDULE_DESCRIPTION_MAX +
        " символов.",
    };
  }

  const kind = readScheduleTaskKind(text(formData, "kind") || "stage");

  if (!kind) return { ok: false, error: "Выберите вид этапа." };

  const start = parseDateInput(text(formData, "startDate"));

  if (!start.ok) return start;
  if (!start.value) return { ok: false, error: "Укажите дату начала этапа." };

  const due = parseDateInput(text(formData, "dueDate"));

  if (!due.ok) return due;
  if (!due.value) return { ok: false, error: "Укажите срок этапа." };

  if (start.value.getTime() > due.value.getTime()) {
    return { ok: false, error: "Начало этапа не может быть позже срока." };
  }

  const rawStatus = text(formData, "status");
  const status =
    rawStatus.length === 0 ? "planned" : readScheduleTaskStatus(rawStatus);

  if (!status) return { ok: false, error: "Неизвестный статус этапа." };

  const rawReminder = text(formData, "reminderDaysBefore");
  const reminderDaysBefore =
    rawReminder.length === 0 ? null : readReminderDays(rawReminder);

  if (rawReminder.length > 0 && reminderDaysBefore === null) {
    return { ok: false, error: "Выберите допустимое напоминание." };
  }

  const dependencyIds = [
    ...new Set(
      formData
        .getAll("dependsOn")
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  ];

  return {
    ok: true,
    value: {
      kind,
      title,
      description,
      startDate: start.value,
      dueDate: due.value,
      status,
      clientVisible: formData.get("clientVisible") === "1",
      reminderDaysBefore,
      sectionId: nullableId(formData, "sectionId"),
      dependencyIds,
    },
  };
}

export type ScheduleTaskLike = {
  id: string;
  status: string;
  dueDate: Date | string | number;
  startDate: Date | string | number;
};

export type ScheduleDependencyEdge = {
  taskId: string;
  dependsOnTaskId: string;
};

export type SchedulePhase =
  | "planned"
  | "in_progress"
  | "blocked"
  | "overdue"
  | "done"
  | "canceled";

function asDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Midnight UTC as a whole day number, so a time of day never moves a phase. */
export function utcDayIndex(value: Date | string | number): number {
  const date = asDate(value);

  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      DAY_MS,
  );
}

function dependenciesOf(
  taskId: string,
  edges: readonly ScheduleDependencyEdge[],
): string[] {
  return edges
    .filter((edge) => edge.taskId === taskId)
    .map((edge) => edge.dependsOnTaskId);
}

/** Predecessors that have not finished and were not canceled. */
export function blockingDependencies(
  taskId: string,
  edges: readonly ScheduleDependencyEdge[],
  tasks: ReadonlyMap<string, ScheduleTaskLike>,
): string[] {
  return dependenciesOf(taskId, edges).filter((id) => {
    const task = tasks.get(id);

    return task ? task.status !== "done" && task.status !== "canceled" : false;
  });
}

/**
 * The one named phase of a task. An unfinished task whose predecessor is still
 * open is blocked; a past-due unfinished task is overdue even when it is also
 * blocked, because the date is the more urgent fact.
 */
export function scheduleTaskPhase(
  task: ScheduleTaskLike,
  edges: readonly ScheduleDependencyEdge[],
  tasks: ReadonlyMap<string, ScheduleTaskLike>,
  today: Date | string | number = new Date(),
): SchedulePhase {
  if (task.status === "done") return "done";
  if (task.status === "canceled") return "canceled";
  if (utcDayIndex(task.dueDate) < utcDayIndex(today)) return "overdue";
  if (blockingDependencies(task.id, edges, tasks).length > 0) {
    return "blocked";
  }

  return task.status === "in_progress" ? "in_progress" : "planned";
}

export function schedulePhaseLabel(phase: SchedulePhase): string {
  switch (phase) {
    case "done":
      return "Выполнен";
    case "canceled":
      return "Отменён";
    case "overdue":
      return "Просрочен";
    case "blocked":
      return "Ждёт предыдущий этап";
    case "in_progress":
      return "В работе";
    case "planned":
    default:
      return "Запланирован";
  }
}

/**
 * Adding taskId -> dependsOnTaskId creates a cycle when the proposed
 * predecessor already depends on the task, directly or transitively.
 */
export function createsDependencyCycle(
  edges: readonly ScheduleDependencyEdge[],
  taskId: string,
  dependsOnTaskId: string,
): boolean {
  if (taskId === dependsOnTaskId) return true;

  const visiting = new Set<string>();
  const stack = [dependsOnTaskId];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) break;
    if (current === taskId) return true;
    if (visiting.has(current)) continue;

    visiting.add(current);

    for (const next of dependenciesOf(current, edges)) {
      stack.push(next);
    }
  }

  return false;
}

export type ScheduleSummary = {
  total: number;
  clientVisible: number;
  done: number;
  open: number;
  overdue: number;
  blocked: number;
  nextDueDate: Date | null;
};

export function summarizeSchedule(
  tasks: readonly ScheduleTaskLike[],
  edges: readonly ScheduleDependencyEdge[],
  today: Date | string | number = new Date(),
): ScheduleSummary {
  const byId = new Map(tasks.map((task) => [task.id, task] as const));
  const openTasks = tasks.filter(
    (task) => task.status !== "done" && task.status !== "canceled",
  );
  const nextDue = openTasks
    .filter((task) => utcDayIndex(task.dueDate) >= utcDayIndex(today))
    .map((task) => asDate(task.dueDate));

  // oxlint-disable-next-line unicorn/no-array-sort
  nextDue.sort((left, right) => left.getTime() - right.getTime());

  return {
    total: tasks.length,
    clientVisible: tasks.filter((task) => task.status !== "canceled").length,
    done: tasks.filter((task) => task.status === "done").length,
    open: openTasks.length,
    overdue: openTasks.filter(
      (task) => utcDayIndex(task.dueDate) < utcDayIndex(today),
    ).length,
    blocked: openTasks.filter(
      (task) => blockingDependencies(task.id, edges, byId).length > 0,
    ).length,
    nextDueDate: nextDue[0] ?? null,
  };
}

function isoDay(value: Date | string | number): string {
  const date = asDate(value);

  return [
    date.getUTCFullYear().toString().padStart(4, "0"),
    (date.getUTCMonth() + 1).toString().padStart(2, "0"),
    date.getUTCDate().toString().padStart(2, "0"),
  ].join("-");
}

/** The UTC day the reminder should fire, or null when reminders are off. */
export function reminderDay(
  task: Pick<ScheduleTaskLike, "dueDate"> & {
    reminderDaysBefore: number | null;
  },
): Date | null {
  if (task.reminderDaysBefore === null) return null;

  return new Date(
    asDate(task.dueDate).getTime() - task.reminderDaysBefore * DAY_MS,
  );
}

/**
 * True on the reminder's own day. The window is one calendar day, so a tick
 * that runs every hour at most attempts the same event repeatedly; the outbox
 * uniqueness makes the second attempt a no-op.
 */
export function reminderIsDue(
  task: Pick<ScheduleTaskLike, "dueDate" | "status"> & {
    reminderDaysBefore: number | null;
  },
  now: Date | string | number = new Date(),
): boolean {
  if (task.reminderDaysBefore === null) return false;
  if (task.status === "done" || task.status === "canceled") return false;

  const day = reminderDay(task);

  return day !== null && utcDayIndex(day) === utcDayIndex(now);
}

/** Stable idempotency key: one reminder per task, due date and offset. */
export function reminderObjectId(
  task: Pick<ScheduleTaskLike, "id" | "dueDate"> & {
    reminderDaysBefore: number | null;
  },
): string {
  return (
    "schedule:" +
    task.id +
    ":" +
    isoDay(task.dueDate) +
    ":" +
    (task.reminderDaysBefore ?? "none")
  );
}

export function reminderOffsetLabel(days: number): string {
  if (days <= 0) return "в день срока";
  if (days === 1) return "за день";
  if (days < 5) return "за " + days + " дня";
  return "за " + days + " дней";
}
