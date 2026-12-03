# 7. Customer estimate payments share the gateway, not the subscription

- Status: accepted
- Date: 2026-12-03

## Context

ADR-0002 built subscription billing around one payer: the contractor paying for
access. The product now also takes money from the contractor's customer for an
estimate stage. The two flows use the same provider, the same fiscal receipt
rules and the same webhook endpoint, but they mean different things:

- a subscription payment grants an Entitlement and may be charged again from a
  stored method;
- an estimate payment belongs to one estimate and one stage, never grants
  access and never stores a method.

Putting the customer's money into the subscription tables would make a
customer's payment look like a plan purchase and would let a refund or a retry
touch an Entitlement. A second, independent copy of the gateway, receipt and
webhook rules would drift.

## Decision

Estimate payments get their own aggregate — `estimate_payment` and
`estimate_payment_refund` — and reuse the provider boundary
(`app/lib/billing/gateway.server.ts`), the fiscal decision builder
(`app/lib/billing/receipts.server.ts`) and the single webhook endpoint. The
webhook re-fetches the provider object as ADR-0002 requires, looks for a
subscription row first, then for an estimate row, and applies whichever the
provider id belongs to. No estimate path reads or writes a Subscription, a
plan or an Entitlement.

Money stays integer kopeck and flows through the existing schedule arithmetic:
a payment is allocated to its chosen stage first and to the remaining stages
earliest-first; a partial refund subtracts from the receipt through
`refunded_minor` instead of rewriting history. The provider payment id, the
refund id and the billing event are each unique, so a repeated notification
settles at most once.

Rejected: reusing `payment`/`refund` and adding a nullable estimate id. Those
tables carry subscription-only columns, entitlement activation and dunning
semantics; a nullable branch would make every existing query ask which kind of
money it is looking at.

Rejected: a second webhook route. The provider has one notification URL per
shop; a second endpoint would either duplicate the address and payload guards
or require a router that reintroduces the trust problem ADR-0002 solved.

## Consequences

- One notification endpoint serves two aggregates; its rule is "find the row
  the provider object belongs to", and an unknown object is acknowledged
  without a state change.
- A refund of customer money cannot change subscription access, and a
  subscription dunning sweep cannot settle an estimate.
- The receipt builder is shared, so a tax or email rule changes in one place
  for both flows; the description and amount still come from the aggregate that
  owns the charge.
- The estimate payment tables need their own retention and reporting; they are
  not covered by subscription analytics.
