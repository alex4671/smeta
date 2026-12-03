#!/usr/bin/env node
/**
 * Operator tool for promo codes. There is deliberately no admin UI: this
 * script and the SQL in docs/ops/promo-codes.md are the only ways to create a
 * code, and neither is reachable from the public app.
 *
 * Usage:
 *   node scripts/promo-codes.mjs list
 *   node scripts/promo-codes.mjs create --code WINTER20 --percent 20 \
 *     --max-uses 100 --per-user 1 --ends 2027-01-31
 *   node scripts/promo-codes.mjs create --code GIFT500 --fixed 500 --max-uses 10
 *   node scripts/promo-codes.mjs deactivate --code WINTER20
 *
 * Amounts for --fixed are roubles; the table stores kopecks. Dates are
 * inclusive ISO days (UTC). Omit --ends or --starts for an open window.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import Database from "better-sqlite3";

const databaseUrl = process.env.DATABASE_URL ?? "./data/app.db";

if (databaseUrl !== ":memory:")
  mkdirSync(dirname(databaseUrl), { recursive: true });

const db = new Database(databaseUrl);
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function valueOf(args, name) {
  const index = args.indexOf("--" + name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

function integerOf(args, name, { min = 1 } = {}) {
  const raw = valueOf(args, name);
  if (raw === null) return null;

  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    fail("--" + name + " must be an integer >= " + min);
  }

  return value;
}

function dateOf(args, name) {
  const raw = valueOf(args, name);
  if (raw === null) return null;

  const date = new Date(raw + "T00:00:00.000Z");
  if (Number.isNaN(date.getTime())) fail("--" + name + " must be an ISO date");
  return date.getTime();
}

function normalizeCode(raw) {
  if (!raw) fail("--code is required");
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    fail("--code must be 3-40 ASCII letters, digits, '-' or '_'");
  }
  return code;
}

function create(args) {
  const code = normalizeCode(valueOf(args, "code"));
  const percent = integerOf(args, "percent", { min: 1 });
  const fixedRub = integerOf(args, "fixed", { min: 1 });

  if (percent === null && fixedRub === null) {
    fail("set --percent (1..99) or --fixed <roubles>");
  }
  if (percent !== null && fixedRub !== null) {
    fail("set only one of --percent and --fixed");
  }
  if (percent !== null && percent > 99) fail("--percent must be 1..99");

  const maxUses = integerOf(args, "max-uses");
  const perUser = integerOf(args, "per-user") ?? 1;
  const startsAt = dateOf(args, "starts");
  const endsAt = dateOf(args, "ends");
  const note = valueOf(args, "note");
  const now = Date.now();

  if (startsAt !== null && endsAt !== null && endsAt < startsAt) {
    fail("--ends must not precede --starts");
  }

  db.prepare(
    `insert into promo_code (
      id, code, kind, percent_off, amount_off_minor, max_uses, per_user_limit,
      starts_at, ends_at, active, note, created_at, updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(
    randomUUID(),
    code,
    percent !== null ? "percent" : "fixed",
    percent,
    fixedRub === null ? null : fixedRub * 100,
    maxUses,
    perUser,
    startsAt,
    endsAt,
    note,
    now,
    now,
  );

  console.log(
    "Created " +
      code +
      " (" +
      (percent !== null ? percent + "%" : fixedRub + " ₽") +
      ", max " +
      (maxUses ?? "∞") +
      ", per user " +
      perUser +
      ")",
  );
  list([]);
}

function deactivate(args) {
  const code = normalizeCode(valueOf(args, "code"));
  const result = db
    .prepare("update promo_code set active = 0, updated_at = ? where code = ?")
    .run(Date.now(), code);

  if (result.changes === 0) fail("No promo code " + code);

  console.log("Deactivated " + code);
}

function list() {
  const rows = db
    .prepare(
      `select code, kind, percent_off, amount_off_minor, max_uses,
              per_user_limit, starts_at, ends_at, active,
              (select count(*) from promo_redemption r
                where r.promo_id = p.id and r.status = 'applied') as applied
         from promo_code p
        order by created_at desc`,
    )
    .all();

  if (rows.length === 0) {
    console.log("No promo codes.");
    return;
  }

  for (const row of rows) {
    const discount =
      row.kind === "percent"
        ? row.percent_off + "%"
        : row.amount_off_minor / 100 + " ₽";
    console.log(
      [
        row.code,
        discount,
        "uses " + row.applied + "/" + (row.max_uses ?? "∞"),
        "per-user " + row.per_user_limit,
        row.active ? "active" : "inactive",
        row.starts_at ? "from " + new Date(row.starts_at).toISOString() : "",
        row.ends_at ? "to " + new Date(row.ends_at).toISOString() : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }
}

const [command, ...args] = process.argv.slice(2);

try {
  if (command === "create") create(args);
  else if (command === "list") list(args);
  else if (command === "deactivate") deactivate(args);
  else fail("Commands: list, create, deactivate");
} finally {
  db.close();
}
