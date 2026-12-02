#!/usr/bin/env node
/**
 * Manual renewal smoke test for a test shop.
 *
 * Backdates one subscription's period end, then runs the renewal pass once.
 * There is no HTTP server and no waiting for the scheduler interval: the
 * script loads the real server modules through Vite and calls the tick
 * directly, against the same database and provider configuration as the app.
 *
 * Usage:
 *   npm run billing:renewal:test -- --email you@example.com
 *   npm run billing:renewal:test -- --email you@example.com --minutes-ago 60
 *   npm run billing:renewal:test -- --email you@example.com --due 2026-01-01
 *   npm run billing:renewal:test -- --email you@example.com --subscription <id>
 *   npm run billing:renewal:test -- --email you@example.com --full
 *   npm run billing:renewal:test -- --email you@example.com --dry-run
 *
 * The default runs only runRenewalTick, so an unrelated pending payment,
 * refund or pre-charge notice is not touched. --full runs runBillingTick
 * exactly as production does: settlement, pending sweep, refunds, notices,
 * then renewals.
 *
 * Safety: the script refuses to run unless BILLING_ALLOW_TEST_PAYMENTS is
 * true. Pass --allow-live only when you deliberately want a real card
 * charged. Renewals are forced on for this one run, so the scheduler switch
 * does not have to be enabled in the app.
 *
 * The subscription needs a stored payment method from a completed checkout.
 * A successful charge sends the normal charge-succeeded email; a decline
 * sends the failure notices. Use a mailbox you control.
 */

import { resolve } from "node:path";

import Database from "better-sqlite3";
import { createServer, loadEnv } from "vite";

const MINUTE_MS = 60_000;
const DEFAULT_MINUTES_AGO = 5;

function fail(message) {
  console.error("billing-renewal-test: " + message);
  process.exit(1);
}

function usage() {
  const lines = [
    "Usage:",
    "  npm run billing:renewal:test -- --email <address> [options]",
    "",
    "Options:",
    "  --email <address>       User whose subscription to test (required).",
    "  --subscription <id>     Pick a specific subscription, not the newest active.",
    "  --minutes-ago <n>       Set the period end this many minutes in the past",
    "                          (default " + DEFAULT_MINUTES_AGO + ").",
    "  --due <iso-date>        Set an explicit period end.",
    "  --full                  Run runBillingTick instead of runRenewalTick.",
    "  --dry-run               Show what would happen; write nothing.",
    "  --allow-live            Bypass the test-payments guard. Charges a real card.",
    "  --help                  Show this help.",
    "",
    "The app's .env / .env.local are loaded in development mode. Point",
    "YOOKASSA_* at a test shop and set BILLING_ALLOW_TEST_PAYMENTS=true.",
    "A successful run advances period_index by one, writes a renewal payment",
    "and sends the charge-succeeded email to the user. Use a mailbox you control.",
  ];

  for (const line of lines) console.log(line);
}

function parseArgs(argv) {
  const options = {
    email: null,
    subscriptionId: null,
    due: null,
    minutesAgo: DEFAULT_MINUTES_AGO,
    full: false,
    dryRun: false,
    allowLive: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;

      if (index >= argv.length) fail("missing value for " + arg);

      return argv[index];
    };

    switch (arg) {
      case "--email":
        options.email = value();
        break;
      case "--subscription":
        options.subscriptionId = value();
        break;
      case "--due":
        options.due = value();
        break;
      case "--minutes-ago": {
        const parsed = Number(value());

        if (!Number.isFinite(parsed) || parsed < 0) {
          fail("--minutes-ago must be a non-negative number");
        }

        options.minutesAgo = parsed;
        break;
      }
      case "--full":
        options.full = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--allow-live":
        options.allowLive = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        fail("unknown option " + arg + " (try --help)");
    }
  }

  return options;
}

function envTrue(name) {
  const value = process.env[name]?.toLowerCase();

  return value === "true" || value === "1" || value === "yes";
}

function formatDate(value) {
  if (value === null || value === undefined) return "null";

  const date = new Date(Number(value));

  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function formatMinor(amountMinor, currency) {
  if (!Number.isSafeInteger(amountMinor)) return String(amountMinor);

  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100);
  const minor = (absolute % 100).toString().padStart(2, "0");

  return sign + major + "." + minor + " " + currency;
}

function printSubscription(label, row) {
  console.log(
    label +
      ": status=" +
      row.status +
      " periodIndex=" +
      row.period_index +
      " currentPeriodEnd=" +
      formatDate(row.current_period_end) +
      " retryCount=" +
      row.retry_count +
      " nextRetryAt=" +
      formatDate(row.next_retry_at) +
      " renewalClaimedAt=" +
      formatDate(row.renewal_claimed_at),
  );
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  usage();
  process.exit(0);
}

if (!options.email) fail("--email is required (try --help)");

// Load the same files npm run dev loads. Existing shell variables win.
const fileEnv = loadEnv("development", process.cwd(), "");

for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

if (!envTrue("BILLING_ALLOW_TEST_PAYMENTS") && !options.allowLive) {
  fail(
    "refusing to run: BILLING_ALLOW_TEST_PAYMENTS is not true. " +
      "Use a YooKassa test shop, or pass --allow-live to charge a real card.",
  );
}

if (!process.env.YOOKASSA_SHOP_ID || !process.env.YOOKASSA_SECRET_KEY) {
  fail("YOOKASSA_SHOP_ID and YOOKASSA_SECRET_KEY must be set.");
}

// This script is an explicit one-off tick, so it runs even if the background
// scheduler was disabled with BILLING_RENEWALS_ENABLED=false.
process.env.BILLING_RENEWALS_ENABLED = "true";

const databaseUrl = process.env.DATABASE_URL ?? "./data/app.db";

if (databaseUrl === ":memory:") {
  fail("DATABASE_URL is :memory:; point it at the app database.");
}

const db = new Database(databaseUrl);

try {
  const user = db
    .prepare("select id, email from user where email = ? collate nocase")
    .get(options.email);

  if (!user) fail("no user with email " + options.email);

  const rows = db
    .prepare(
      "select id, plan_id, status, cancel_at_period_end, payment_method_id, " +
        "current_period_end, period_index, retry_count, next_retry_at, " +
        "renewal_claimed_at, is_test from subscription where user_id = ? " +
        "order by created_at desc",
    )
    .all(user.id);

  const matching = options.subscriptionId
    ? rows.filter((row) => row.id === options.subscriptionId)
    : rows;

  if (matching.length === 0) {
    fail(
      options.subscriptionId
        ? "no subscription " + options.subscriptionId + " for " + options.email
        : "no subscription for " + options.email,
    );
  }

  const subscription =
    matching.find(
      (row) =>
        row.status === "active" &&
        row.cancel_at_period_end === 0 &&
        row.payment_method_id,
    ) ?? matching[0];

  if (
    subscription.status !== "active" ||
    subscription.cancel_at_period_end === 1 ||
    !subscription.payment_method_id
  ) {
    fail(
      "subscription " +
        subscription.id +
        " is not renewable (status=" +
        subscription.status +
        ", cancelAtPeriodEnd=" +
        subscription.cancel_at_period_end +
        ", paymentMethod=" +
        (subscription.payment_method_id ? "set" : "missing") +
        ").",
    );
  }

  const now = Date.now();
  let dueMs;

  if (options.due) {
    dueMs = Date.parse(options.due);

    if (Number.isNaN(dueMs)) {
      fail("--due must be an ISO date, e.g. 2026-01-01T00:00:00Z");
    }
  } else {
    dueMs = now - options.minutesAgo * MINUTE_MS;
  }

  console.log(
    "subscription: " + subscription.id + " (" + subscription.plan_id + ")",
  );
  console.log(
    "user:         " + user.email + " (isTest=" + subscription.is_test + ")",
  );
  printSubscription("before", subscription);
  console.log("backdate to:  " + new Date(dueMs).toISOString());
  console.log(
    "tick:         " + (options.full ? "runBillingTick" : "runRenewalTick"),
  );

  if (options.dryRun) {
    console.log("dry run: nothing written.");
    process.exit(0);
  }

  const updated = db
    .prepare(
      "update subscription set current_period_end = ?, " +
        "renewal_claimed_at = null, updated_at = ? where id = ?",
    )
    .run(dueMs, now, subscription.id);

  if (updated.changes !== 1) {
    fail("could not backdate subscription " + subscription.id);
  }

  const server = await createServer({
    configFile: resolve(process.cwd(), "vite.config.ts"),
    appType: "custom",
    logLevel: "error",
    server: { middlewareMode: true },
  });

  let result;

  try {
    if (options.full) {
      const scheduler = await server.ssrLoadModule(
        "/app/lib/billing/scheduler.server.ts",
      );

      result = await scheduler.runBillingTick(new Date(now));
    } else {
      const renewals = await server.ssrLoadModule(
        "/app/lib/billing/renewals.server.ts",
      );

      result = await renewals.runRenewalTick(new Date(now));
    }
  } finally {
    await server.close();
  }

  const after = db
    .prepare(
      "select status, period_index, current_period_end, retry_count, " +
        "next_retry_at, renewal_claimed_at, last_failure_reason " +
        "from subscription where id = ?",
    )
    .get(subscription.id);

  const payments = db
    .prepare(
      "select kind, status, attempt, period_index, amount_minor, currency, " +
        "is_test, provider_payment_id, failure_reason, created_at " +
        "from payment where subscription_id = ? " +
        "order by created_at desc, attempt desc limit 5",
    )
    .all(subscription.id);

  const renewalResult = options.full ? result.renewals : result;

  console.log("");
  console.log("tick result:", JSON.stringify(result, null, 2));
  printSubscription("after", after);

  if (payments.length === 0) {
    console.log("payments:     none");
  } else {
    console.log("payments:");

    for (const payment of payments) {
      console.log(
        "  " +
          formatDate(payment.created_at) +
          "  " +
          payment.kind +
          " attempt=" +
          payment.attempt +
          " period=" +
          payment.period_index +
          " " +
          payment.status +
          " " +
          formatMinor(payment.amount_minor, payment.currency) +
          " isTest=" +
          payment.is_test +
          (payment.failure_reason ? " reason=" + payment.failure_reason : ""),
      );
    }
  }

  if (renewalResult?.charged === 0) {
    console.error("");
    console.error(
      "No renewal was charged. Read the tick result and the payment rows above.",
    );
    process.exitCode = 1;
  }

  if (!options.full && renewalResult?.enabled === false) {
    console.error("");
    console.error("Renewals were disabled in configuration; nothing ran.");
    process.exitCode = 1;
  }

  if (!options.full && !options.allowLive && payments[0]?.is_test === 0) {
    console.error("");
    console.error(
      "WARNING: the provider marked this charge as live (test=false). " +
        "Check that YOOKASSA_* points at a test shop.",
    );
  }
} finally {
  db.close();
}
