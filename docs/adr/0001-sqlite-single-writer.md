# 1. SQLite, one writer, one app instance

- Status: accepted
- Date: 2026-11-30

## Context

Sessions, credentials, verification tokens and the audit trail live in a
SQLite file (better-sqlite3) behind Drizzle. SQLite allows many concurrent
readers but exactly one writer at a time; in WAL mode a writer does not block
readers, but two writers still serialize.

The app also keeps auth rate-limit counters in process memory
(`app/lib/auth/rate-limit.server.ts`). That is only correct while one process
owns the counters.

## Decision

Run exactly one application process per database file.

- The SQLite connection enables WAL, a 5s busy timeout and foreign keys
  (`app/lib/db/db.server.ts`).
- The in-memory rate limiter stays. A shared limiter would add a write to every
  credential attempt without buying anything at one instance.
- The Better Auth rate-limit table exists (`rateLimit`) and is configured with
  database storage, so mounting the auth handler later does not need a schema
  change.
- Session cookie caching is deliberately not enabled. It would cut one session
  read per request but delay revocation by the cache window, which weakens the
  "revoke this session now" controls on the account page.

## Consequences

- Scaling out means changing the database first: move to Postgres (or a
  serverless driver), and back the app limiter with shared storage (the
  `rateLimit` table or Redis). Multiple processes sharing one SQLite file may
  work for reads, but the rate limiter would then be per process and could be
  bypassed by hitting another instance.
- Backups must copy the database and its `-wal` file together, or use SQLite's
  online backup API.
- If a second instance is unavoidable before the Postgres move, move the
  limiter to the `rateLimit` table first and accept the extra writes.
