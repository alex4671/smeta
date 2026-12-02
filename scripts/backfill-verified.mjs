import Database from "better-sqlite3";

/**
 * One-off migration helper: a deployment that requires a confirmed address
 * before sign-in treats every account created before verification was wired
 * up as unconfirmed (email_verified = 0).
 *
 * Run it deliberately:
 *   node scripts/backfill-verified.mjs --all
 *   node scripts/backfill-verified.mjs --before 2026-01-01
 *
 * --all trusts every existing address. --before only trusts accounts created
 * before a cut-off you have reviewed. Both print the number of rows changed.
 */

const args = process.argv.slice(2);
const all = args.includes("--all");
const beforeIndex = args.indexOf("--before");
const beforeValue =
  args.find((arg) => arg.startsWith("--before="))?.slice("--before=".length) ??
  (beforeIndex === -1 ? undefined : args[beforeIndex + 1]);

if (!all && !beforeValue) {
  console.error(
    "Usage: node scripts/backfill-verified.mjs --all | --before <YYYY-MM-DD>",
  );
  process.exit(1);
}

let cutoff;
if (!all) {
  cutoff = new Date(beforeValue);
  if (Number.isNaN(cutoff.getTime())) {
    console.error("--before must be a date, for example 2026-01-01");
    process.exit(1);
  }
}

const databaseUrl = process.env.DATABASE_URL ?? "./data/app.db";
const db = new Database(databaseUrl);

try {
  const result = all
    ? db
        .prepare(
          "update user set email_verified = 1, updated_at = ? where email_verified = 0",
        )
        .run(Date.now())
    : db
        .prepare(
          "update user set email_verified = 1, updated_at = ? where email_verified = 0 and created_at < ?",
        )
        .run(Date.now(), cutoff.getTime());

  console.log(
    "Marked " +
      result.changes +
      " account(s) verified in " +
      databaseUrl +
      (all ? " (all)." : " (created before " + cutoff.toISOString() + ")."),
  );
} finally {
  db.close();
}
