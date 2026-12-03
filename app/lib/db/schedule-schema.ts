import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { estimateAct } from "./acts-schema";
import { estimate, estimateSection } from "./estimates-schema";
import { user } from "./schema";

/**
 * The work schedule of one estimate: stages and tasks with dates, one or more
 * predecessors, an optional estimate section, and an optional link to the act
 * that closed the stage.
 *
 * The schedule is planning data, not progress evidence. Completion is recorded
 * here (with the act that closed it when one exists), while the customer's
 * percentage stays derived from issued acts in the acts module. A task keeps a
 * copy of its section title so deleting a line or section leaves the stage
 * readable instead of silently taking it away.
 *
 * Reminders are opt-in per task: null means no reminder, and the stored day
 * offset is validated by the domain module. The outbox makes the actual send
 * idempotent per task and due date.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

export const estimateScheduleTask = sqliteTable(
  "estimate_schedule_task",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimate.id, { onDelete: "cascade" }),
    /** stage | task. The label is presentation; both share the same rules. */
    kind: text("kind").default("stage").notNull(),
    title: text("title").notNull(),
    /** Internal note for the crew; never shown on the public portal. */
    description: text("description").default("").notNull(),
    startDate: timestamp("start_date").notNull(),
    dueDate: timestamp("due_date").notNull(),
    /** planned | in_progress | done | canceled. Overdue and blocked derive. */
    status: text("status").default("planned").notNull(),
    /** Whether the stage appears in the customer's portal. */
    clientVisible: integer("client_visible", { mode: "boolean" })
      .default(true)
      .notNull(),
    /** Days before the due date to remind; null means no reminder. */
    reminderDaysBefore: integer("reminder_days_before"),
    /** The estimate section this stage belongs to; deleting it keeps the task. */
    sectionId: text("section_id").references(() => estimateSection.id, {
      onDelete: "set null",
    }),
    /** A fallback title so a deleted section still has a readable label. */
    sectionTitle: text("section_title").default("").notNull(),
    completedAt: timestamp("completed_at"),
    /** The act that closed the stage, when the owner linked one. */
    completedActId: text("completed_act_id").references(() => estimateAct.id, {
      onDelete: "set null",
    }),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("estimate_schedule_task_estimate_start_idx").on(
      table.estimateId,
      table.startDate,
      table.position,
    ),
    index("estimate_schedule_task_estimate_visible_idx").on(
      table.estimateId,
      table.clientVisible,
    ),
    index("estimate_schedule_task_userId_idx").on(table.userId),
    index("estimate_schedule_task_due_reminder_idx").on(
      table.status,
      table.reminderDaysBefore,
      table.dueDate,
    ),
    index("estimate_schedule_task_completedAct_idx").on(table.completedActId),
  ],
);

/**
 * One predecessor edge between two stages of the same estimate. The unique
 * index refuses the same edge twice; the server module refuses the cycle that
 * would make the schedule impossible to start.
 */
export const estimateScheduleDependency = sqliteTable(
  "estimate_schedule_dependency",
  {
    id: text("id").primaryKey(),
    /** The dependent stage. */
    taskId: text("task_id")
      .notNull()
      .references(() => estimateScheduleTask.id, { onDelete: "cascade" }),
    /** The stage that must finish first. */
    dependsOnTaskId: text("depends_on_task_id")
      .notNull()
      .references(() => estimateScheduleTask.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("estimate_schedule_dependency_edge_unique").on(
      table.taskId,
      table.dependsOnTaskId,
    ),
    index("estimate_schedule_dependency_dependsOn_idx").on(
      table.dependsOnTaskId,
    ),
  ],
);
