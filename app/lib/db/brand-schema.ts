import { sql } from "drizzle-orm";
import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./schema";

/**
 * White-label settings for one owner. The brand name, accent colour and the
 * custom domain live here; the logo, contacts, signature and seal stay on
 * `contractor_profile`, because they already describe the contractor and are
 * printed on every document. Reading a brand therefore joins the two rows
 * instead of copying the assets.
 *
 * A custom domain is only routing when it has a verification stamp. The token
 * is written when the domain is saved (or replaced) and is checked by an
 * explicit DNS TXT or well-known-file request; there is no background
 * automation. `domainVerifiedAt` is the one stored fact, so the phases are
 * derived: no domain is "none", a domain without a stamp is "pending", and a
 * stamped domain is "verified".
 */
export const brandSettings = sqliteTable(
  "brand_settings",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Null means the profile's display name is used. */
    brandName: text("brand_name"),
    /** "#rrggbb"; validated before it reaches the row. */
    accentColor: text("accent_color").default("#2563eb").notNull(),
    /** Lower-case hostname without a scheme, a path or a port. */
    customDomain: text("custom_domain"),
    /** The value the DNS TXT record or the well-known file must contain. */
    domainToken: text("domain_token"),
    /** Set once ownership was proven; null while pending or absent. */
    domainVerifiedAt: integer("domain_verified_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql.raw("(cast(unixepoch('subsecond') * 1000 as integer))"))
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("brand_settings_userId_unique").on(table.userId),
    // SQLite treats every null as distinct, so owners without a domain do not
    // collide. A live domain belongs to exactly one owner.
    uniqueIndex("brand_settings_customDomain_unique").on(table.customDomain),
  ],
);
