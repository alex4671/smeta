# 2. Billing architecture: our state, a thin gateway

- Status: accepted
- Date: 2026-11-30

## Context

YooKassa is a payment API, not a subscription service. It offers payments and
refunds but no plan, no subscription, no cancellation endpoint and no schedule.
A saved card is an identifier we may present again; forgetting the identifier is
the only way to stop a repeat charge. Every rule that the word "subscription"
implies — when to charge, whether to retry, how to stop — therefore has to live
in this application.

The application already runs one process per SQLite database file (ADR-0001).
It must work with the browser closed: a payment can be confirmed after the tab
is gone. The provider notifies asynchronously with an unsigned request. The
legal form — self-employed or a sole proprietor or company — is still undecided,
and self-employed receipts cannot be automated.

## Decision

### The provider is a payment pipe; the subscription is ours

We keep the subscription, its period and its status in our schema, and drive
them from payments and the clock. A renewal is a new payment request carrying
the stored method identifier. Cancellation is a write on our side — clearing the
stored identifier and the consent — not a provider call.

Rejected: relying on a provider-side subscription object or schedule. It does
not exist for this provider, and if it did it would put retry and cancellation
policy outside our code. Consequence: the state machine, period arithmetic and
cancellation paths are ours to test and operate; a credential change invalidates
every stored method because identifiers are shop-scoped.

### No provider SDK

`app/lib/billing/gateway.server.ts` is the only module that speaks to the
provider, over the platform's `fetch`, for four endpoints. It owns the
authentication headers, the timeout, the decimal conversion and the error
classification.

Rejected: the published TypeScript SDK. It is a thin wrapper over the same HTTP
API, pulls a large dependency tree including an exact-pinned HTTP client with
known advisories, ships no automated tests, and discards the two error fields
that explain a rejected request. Consequence: the wire format and error mapping
are ours to maintain; swapping in a library later is a one-module change, and
every billing test mocks the network at this seam.

### Renewals run inside the one application process

An interval inside the process, started once at server boot through the entry
module's `boot` hook (with a lazy start kept for `react-router dev`), selects
due subscriptions and charges them. Renewals are on by default; set
`BILLING_RENEWALS_ENABLED=false` to stop repeat charges without disabling the
sweep or the clock. Each due subscription is claimed with a conditional update
whose affected-row count is checked before any provider call; no database
write transaction spans that call. The interval stops on SIGINT/SIGTERM, so
shutdown cannot begin a charge.

Three operational guards bound the risk of a late or stuck clock:

- `/api/health` carries `billing.lastTickAt` and `billing.stale` (no tick for
  two intervals), so external monitoring can alert without a second clock in
  the application.
- Access survives for `BILLING_ENTITLEMENT_GRACE_MINUTES` (default 30) after an
  active period ends, so a renewal that runs minutes late does not lock the
  payer out. A cancelling subscription gets no grace: nothing is coming.
- Every tick with renewals enabled counts renewable rows already past their
  period end plus that grace and logs `scheduler.overdue` when the count is
  above zero: the "scheduler is behind" signal a heartbeat cannot give while
  ticks keep arriving.

Rejected: an external scheduler, worker or queue. At one instance it adds a
secret, a network dependency and a failure mode without buying reliability.
Consequence: this depends on ADR-0001's one process per database file.
Correctness does not rest on the latch, because the claim is conditional;
running a second instance would require moving the claim to shared storage,
which ADR-0001 already implies by requiring Postgres before scaling out. The
first step beyond one instance is an external cron calling an HMAC-protected
tick endpoint; because the claim is conditional, that move changes only the
trigger and keeps the charging code as it is.

### Notifications are hints: allowlisted, then re-fetched

The webhook route accepts POST only, rejects an address outside the published
ranges, parses the body defensively, records a billing event keyed on event plus
object identifier, and then re-fetches the object with our credentials. The
re-fetched object, never the body, is what changes state.

Rejected: trusting the notification body, or reusing the same-origin helper. The
provider signs nothing and shares no secret; the helper treats a missing
`Origin` as same-origin, and a server-to-server request has no `Origin` at all.
Consequence: a forged body can at most cause a fetch, not a state change;
duplicate delivery during the provider's retry window is expected, so every
handler is idempotent; and the address allowlist is configuration so tests can
drive the route.

### Money is integer minor units

Amounts are stored, compared and computed as integer minor units. The gateway
adapter is the only place that converts to the provider's decimal string. Prices
come from the server-owned plan catalogue and are frozen onto the subscription
at purchase.

Rejected: floating-point rubles, and trusting a client-supplied amount. Floats
drift under arithmetic and comparisons; a client amount is attacker-controlled.
Consequence: refunds and receipts recompute from integers and cannot disagree by
a kopeck; the conversion sits at the two edges — provider wire and display — and
a later price change never rewrites an existing subscription.

### The legal entity is a launch-time setting

One setting, `BILLING_FISCAL_MODE`, chooses receipt behaviour: `none` for
self-employed status, where the product issues no receipt and the per-charge
receipt is an explicit manual routine, or `provider` for a sole proprietor or
company, where every charge and partial refund carries a provider-issued receipt.
Annual sales are a second, independent switch.

Rejected: assuming one legal form at build time, or automating self-employed
receipts. The form is undecided, and receipts for self-employed status cannot be
issued by the provider on our behalf. Consequence: the schema, gateway, tick and
states contain no entity assumption; changing the form is configuration plus an
operations routine, and both fiscal behaviours must be tested.

**Relationship to ADR-0001.** This record depends on ADR-0001 and does not
contradict it. The in-process renewal tick is the same one-process-per-database
decision applied to billing, and the claim ensures a retry or overlapping pass
cannot double-charge even if a second process appears. Adding a second instance
remains a database change first, as ADR-0001 requires.

## Consequences

- Billing correctness lives in our code: a missed renewal, a double charge or a
  cancellation that does not stop a charge is our bug, not the provider's. The
  flow, gateway and renewal-tick seams are the tests that matter.
- The single-process assumption is shared with auth. Scaling out means moving
  the renewal claim and the rate limiter to shared storage; the latch is not a
  distributed lock.
- No SDK means four endpoint shapes and their errors are maintained here, but
  there is no dependency tree and no hidden HTTP client; every network test
  mocks one module.
- An unauthenticated webhook is safe only because nothing in the body is
  trusted. A provider outage delays activation, and the sweep covers a browser
  that never returns.
- Integer amounts keep refund and receipt arithmetic exact; display and wire
  formatting are the only places that produce decimals.
- Fiscal mode changes without a schema migration, but `provider` mode requires
  complete tax configuration and a payer email, while `none` mode requires a
  documented manual routine. Neither is silently assumed at launch.
