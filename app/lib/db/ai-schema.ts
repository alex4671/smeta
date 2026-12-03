import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * One model call, for quota, cost and support.
 *
 * The row deliberately keeps no prompt, answer, description, client name or
 * phone: only the provider, model, token counts, price in integer
 * micro-rubles, whether the call consumed a draft from the plan, and the
 * outcome. A failed provider call is logged too, so support can see an outage
 * without reading the user's property description.
 *
 * Retention: the product keeps these rows for 90 days, then prunes them. The
 * description itself lives only in the request and in the response that
 * renders the preview; it is not persisted before the user saves.
 */
export const AI_CALL_RETENTION_DAYS = 90;

export const aiCall = sqliteTable(
  "ai_call",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** draft | parse_price_list | audit; only draft exists in this ticket. */
    kind: text("kind").default("draft").notNull(),
    /** local | openai-compatible. */
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** ok | error; a quota refusal never reaches the provider. */
    status: text("status").default("ok").notNull(),
    /** True only for a completed draft, so clarifications are free. */
    charged: integer("charged", { mode: "boolean" }).default(false).notNull(),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    /** Integer micro-rubles: 1 RUB = 1 000 000. */
    costMicros: integer("cost_micros").default(0).notNull(),
    durationMs: integer("duration_ms").default(0).notNull(),
    /** A short, safe reason; never the provider's body or the user's text. */
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
  },
  (table) => [
    index("ai_call_userId_createdAt_idx").on(table.userId, table.createdAt),
    index("ai_call_userId_charged_createdAt_idx").on(
      table.userId,
      table.charged,
      table.createdAt,
    ),
  ],
);
