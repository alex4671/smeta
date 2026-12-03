import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { siteObject } from "./clients-schema";
import { user } from "./schema";

/**
 * The public brigade page and the data that only it needs.
 *
 * The page is a thin configuration row, not a copy of the product: the crew
 * name and its contacts stay on the contractor profile, prices stay on price
 * items, and portfolio photos stay on estimate attachments. This table owns
 * the address, the switches and the description; the rest is joined on read,
 * so editing a price or replacing a photo changes the page without a second
 * write.
 *
 * Leads are the one new record the public side writes. A review is written by
 * the owner from the settings screen, never by a visitor.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

const createdAt = () =>
  timestamp("created_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .notNull();

const updatedAt = () =>
  timestamp("updated_at")
    .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
    .$onUpdate(() => new Date())
    .notNull();

export const brigadePage = sqliteTable(
  "brigade_page",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Latin lower-case address; the unique index is the URL identity. */
    slug: text("slug").notNull(),
    /** The owner's one switch: a disabled page answers 404 to visitors. */
    enabled: integer("enabled", { mode: "boolean" }).default(false).notNull(),
    /** Free text shown under the crew name, at most 1 000 characters. */
    description: text("description").default("").notNull(),
    showPrices: integer("show_prices", { mode: "boolean" })
      .default(true)
      .notNull(),
    showPortfolio: integer("show_portfolio", { mode: "boolean" })
      .default(true)
      .notNull(),
    showReviews: integer("show_reviews", { mode: "boolean" })
      .default(true)
      .notNull(),
    showContacts: integer("show_contacts", { mode: "boolean" })
      .default(true)
      .notNull(),
    showLeadForm: integer("show_lead_form", { mode: "boolean" })
      .default(true)
      .notNull(),
    /** Contacts are opt-in field by field: the profile holds all of them. */
    showPhone: integer("show_phone", { mode: "boolean" })
      .default(true)
      .notNull(),
    showEmail: integer("show_email", { mode: "boolean" })
      .default(false)
      .notNull(),
    showAddress: integer("show_address", { mode: "boolean" })
      .default(false)
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("brigade_page_userId_unique").on(table.userId),
    uniqueIndex("brigade_page_slug_unique").on(table.slug),
  ],
);

/**
 * One owner-written review. The author name is free text, not a client link:
 * a review may come from a customer who has no card in the product.
 */
export const brigadeReview = sqliteTable(
  "brigade_review",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("brigade_review_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

/**
 * The owner's portfolio choice: which completed objects appear, in which
 * order. The object itself, its address and its photos stay in their own
 * tables; deleting an object removes the choice through the cascade.
 */
export const brigadePortfolioObject = sqliteTable(
  "brigade_portfolio_object",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    objectId: text("object_id")
      .notNull()
      .references(() => siteObject.id, { onDelete: "cascade" }),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("brigade_portfolio_userId_objectId_unique").on(
      table.userId,
      table.objectId,
    ),
    index("brigade_portfolio_userId_position_idx").on(
      table.userId,
      table.position,
    ),
  ],
);

/**
 * A lead from the public form. The source column names the surface that
 * produced it, so a later landing page or Telegram link can share the same
 * inbox.
 */
export const brigadeLead = sqliteTable(
  "brigade_lead",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pageId: text("page_id")
      .notNull()
      .references(() => brigadePage.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    message: text("message").default("").notNull(),
    source: text("source").default("brigade-page").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("brigade_lead_userId_createdAt_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);
