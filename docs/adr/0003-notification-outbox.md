# 3. Product notifications: a separate outbox with leases

- Status: accepted
- Date: 2026-12-02

## Context

Product events — an estimate was opened, approved or paid — need to reach the
contractor over email, Telegram or push. The billing notices already have a
small claim marker in `billing_event`, but that table answers a different
question: a payment webhook and a billing email share one uniqueness namespace,
and a mail row is claimed before the send and never retried. Billing mail must
not be rewritten to grow retries, a lease, per-channel rows or preferences, and
product notifications must not be able to collide with a payment event.

The app still runs one process per SQLite file (ADR-0001), so the work has to
run inside that process. Email already goes through Nightmail and the template
registry; Telegram and web push are later tickets.

## Decision

### Two tables, never `billing_event`

`notification_event` stores one row per product event, unique on
`(event_type, object_id)`. `notification_delivery` stores one row per event and
channel, unique on `(event_id, channel)`. A duplicate event therefore writes
nothing, and a duplicate channel cannot be added later. `billing_event` keeps
its webhook and billing-mail meanings unchanged.

Rejected: adding retry columns to `billing_event`. A mail row and a webhook row
already share that table under one unique index; mixing two more state machines
there would make every billing query reason about unrelated rows.

### Emit once, send separately

`emitNotification` validates nothing about the route that calls it; it writes
the event and the delivery rows in one synchronous transaction. The caller
chooses `objectId` as the stable identity of the event (estimate id, approval
id, payment id plus attempt). The in-process tick then claims due deliveries,
sends, and settles them.

Rejected: sending inside the request. A slow mailbox would hold the user's
action open, and a failed send would either fail the action or be lost.
Consequence: a caller reports success after the event is durable, not after the
message is delivered.

### Claim under a lease, settle by outcome

A delivery is claimable while it is `pending`/`failed` and due, or while it is
`claimed` and its lease has expired. The conditional update writes
`state = claimed`, a random `claimToken`, `claimedAt`, `leaseUntil`, and
`attempts + 1`. The send happens after the claim, never inside a database
transaction. An expired lease is retried; a live lease is left alone.

Rejected: a permanent `claimed` marker like the billing mail's. That marker
makes a crashed send unsendable forever. The lease allows recovery, and the
Nightmail idempotency key is the delivery id, so a retry after a crash between
send and bookkeeping cannot produce a second email.

Failures use a shared ladder (1 minute, then 5, 30 minutes, 2 and 6 hours) and
become terminal after five claims. A skip — unconfigured channel, disabled
preference, missing recipient, rate limit — is terminal and never retried.

### Channels are capabilities, not promises

Email is real and reuses `sendTemplateEmail`. Push is represented in the schema
and the tick, but its sender is a stub: an unconfigured channel skips with
`unconfigured`, and a configured channel still skips with `not_implemented`.

Ticket 25 filled the Telegram seam. A configured bot delivers real messages
through `app/lib/telegram/`; a user without a linked chat skips with
`not_linked` and spends no retries, and a failed Bot API call uses the same
backoff ladder as email. The chat id is stored as an HMAC plus an AES-GCM
ciphertext, and the bot token stays in the server environment.

### Dedupe plus a burst guard

The unique event is the main dedupe. In addition, emitting counts deliveries
created for the user and channel in the last hour; above the configured limit
the new delivery is written as `skipped` with `rate_limited`. The count is per
channel, so a chatty email stream cannot silence a payment push.

### Digest is one email per window

A user who opts into a digest gets one email per fixed window (one day by
default), not one email per event. The tick batches every due email delivery
for that user, sends one `notification-digest` message, marks each included
delivery `sent` with the same `digestId`, and records the window on the
preference row. The idempotency key is user plus window start, so a retry of the
same window cannot send twice. Telegram and push are not digested.

Rejected: a separate digest table. The delivery rows already carry the batch
identity and the state; a second table would duplicate them and create a place
for the two to disagree.

### One clock, started like billing

`ensureNotificationScheduler` follows the billing scheduler: one interval per
process, started from `entry.server`'s boot hook and lazily from the
authenticated layout, with a status included in `/api/health`. It is
independent of the billing clock; an unconfigured shop does not stop product
notifications, and a failing outbox tick does not stop renewals.

## Consequences

- A new product event costs one event row and three delivery rows; the two
  skipped channel rows are the record that the channel was considered.
- The outbox can be retried safely because the claim is conditional and the
  provider key is stable, but a delivery that never reaches the provider keeps
  its attempt budget and ends `failed`.
- Preferences are read at emit time. Turning a channel off stops future
  deliveries; a delivery already pending still sends. Turning a channel back on
  starts with the next event.
- Telegram and push need no schema change when ticket 25 replaces the stub; the
  delivery rows, states and retry policy are already there.
