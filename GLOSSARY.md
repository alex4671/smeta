# Glossary

The project's domain language. Entries name concepts, not files; the owning
module is noted so the same word means the same thing in code and in issues.

## Act of performed work

One immutable document that bills the actual volume of selected estimate lines
for a period. It is issued against the version the customer approved, otherwise
the latest saved version, and only when neither exists does issuing save a
fresh snapshot first; the estimate and its versions are never edited. The
printed number is sequential per owner and document year (`АКТ-2026-0001`) and
unique on owner plus number. The JSON snapshot keeps the seller requisites, the
buyer, the estimate heading and variant, the period, the selected lines with
their planned and fact quantities, the line amounts and the totals, so a later
estimate edit never rewrites a delivered act.

A fact quantity closes the line: the sum of every act of the estimate cannot
exceed the planned volume, so the remaining volume is derived, not stored.
Completion is derived from the issued acts too: each line has a volume
percentage, and the document percentage is the billed act totals against the
document total, forced to exactly 100% once every line is closed so the kopeck
rounding of partial acts cannot leave a finished estimate at 99,99%. Issuing an
act for a period that already has one returns a duplicate warning and writes
only after the owner confirms it explicitly. The public page shows the same
progress and serves each act's PDF through the active share link. Owned by
`app/lib/acts/act.ts` (pure money, progress, snapshot and PDF view rules),
`acts.server.ts` (basis, remaining volume, numbering and storage) and the
`estimate_act` table.

## Account flow

The mutations behind `/account`: profile, email change, password change,
session revocation and account deletion. Owned by
`app/lib/auth/account.server.ts`; the route parses an `intent` and renders the
outcome, but does not call Better Auth itself.

## API key

One bearer credential for the public API, owned by a contractor account and
scoped per resource and direction: `estimates:read`, `estimates:write`,
`clients:read`, `clients:write`, `objects:read`, `objects:write`. The
plaintext key is returned once by the creation action and never stored; the
row keeps a SHA-256 hash and a masked prefix for display. Revocation sets a
timestamp, so a delivery or an audit line can still name the credential. A key
is honoured only while its owner has the `api` capability: a downgrade turns
every request into `403 plan_required` without deleting the key. Owned by
`app/lib/integrations/api-key.ts` (scopes), `api-keys.server.ts` (storage,
lookup and revocation) and the `api_key` table.

## Integration API

The owner-scoped HTTP surface under `/api/v1`: estimates (list, read, create,
edit the document block), clients and objects (list, read, create, edit), a
credential check, and a CSV view of the estimate list. Money is integer
kopeck, quantity is integer thousandths, timestamps are ISO strings, lists use
opaque keyset cursors and every error is `{ error: { code, message } }`. The
API never returns cost price or margin. It cannot move an estimate through the
status machine; that stays in the product, where the transitions are checked.
Owned by `app/routes/api.v1.*` and `app/lib/integrations/api-*.ts`.

## Billing event

One bookkeeping row in `billing_event`, unique on event type plus object id,
shared by the webhook endpoint and the billing notices. It carries two
machines. A webhook row is `received` when written, `processed` once the
provider object has been applied and a repeat delivery of a finished row is a
`duplicate` that is acknowledged without touching state; a duplicate whose
earlier attempt died before marking its row may finish the work. A mail row is
`claimed` before the send, then `sent` or `failed`; an unconfigured mailbox,
a missing recipient and an already-claimed notice are `skipped` and never
write or re-send a row. `processedAt` therefore has two meanings: completion
for a webhook, claim for a notice. The additive `state` column carries the
phase, and a legacy mail row is backfilled as `claimed` rather than `sent`.
Owned by `app/lib/billing/webhooks.server.ts` and
`app/lib/billing/billing-emails.server.ts`.

## Billing view

The one named render state of the billing page and its account-page summary:
`free`, `incomplete`, `active`, `active_cancelling`, `past_due`,
`suspended`, `rebind_required`, `canceled` or `test_only`. Each case owns the
details its phase may show — the next charge, the access end, the stored card,
the decline sentence, the attempt count and next retry, the refund history —
and a companion action set says which controls the phase allows. `test_only`
takes precedence over every other case while the switch is off, and a
live-looking phase whose Entitlement has run out renders as `canceled` rather
than claiming access. Owned by `app/lib/billing/billing-view.server.ts`; the
pages switch on the union instead of combining `status`, `cancelAtPeriodEnd`
and `hasProAccess` themselves.

## Brand kit

The owner's white-label appearance: a brand name, one accent colour and a
custom domain. The logo, contacts, signature and seal are not copied into it;
they stay on the contractor profile and are read through the same brand view.
The kit is inert on every tier below «Бизнес»: the billing map's `whiteLabel`
feature decides whether the saved name and colour replace the profile identity,
and a downgrade leaves the row in place but returns the default identity on the
next request. Owned by `app/lib/brand/brand.ts`; `loadBrand` is the one read a
client surface or a PDF route uses.

## Custom domain

A hostname an owner proved control of, stored lower-case without a scheme, a
path or a port. Its phases are `none` (no domain saved), `pending` (saved with a
fresh proof token) and `verified` (the token was seen). A verified domain whose
owner still has `whiteLabel` answers at the apex and at the other `www` spelling;
the root of that host opens the owner's public brigade page, while share and
PDF links keep working on the same host. Owned by `app/lib/brand/domain.ts` and
`app/lib/brand/brand-settings.server.ts`.

## Domain ownership proof

The explicit check that turns a pending custom domain into a verified one: a DNS
TXT record named `_smeta.<domain>` or a file at
`/.well-known/smeta-verification.txt`, both carrying the stored token. The check
runs only when the owner presses the button; there is no background DNS
automation, and a failed or unreachable check leaves the domain pending. Owned
by the domain module's verifiers; the settings route renders the instructions
and the outcome.

## Checkout return view

The one named result the return page renders after the provider sends the
browser back: `active`, `pending`, `card_not_saved`, `test_mode`, `failed`
or `unreachable`. It is derived from the Payment attempt row, the activation
outcome and whether the provider could be reached. `unreachable` is transient
and never stored, and a missing or another user's payment stays a 404 instead
of a view. Owned by `app/lib/billing/checkout-return-view.server.ts`.

## Client and object

One customer and one site as first-class, owner-scoped cards, so an estimate
can share a history, notes, a next action and a debt instead of repeating free
text. An estimate links to a client and an object but keeps its own
`client_name`, `client_phone`, `object_name` and `address` as the
snapshot that the PDF, the public page and saved versions render. Picking a
card copies its current values into the snapshot; renaming or deleting the card
never rewrites an issued document. The card is therefore the source of truth
for identity and history, while the text is the document. Two cards with the
same folded name are never merged automatically: the client list and card warn
about similar names and leave the decision to the owner. Debt is derived from
the totals of open estimates — `sent`, `viewed`, `approved` and
`in_progress` — minus the settled estimate payments tied to those estimates,
clamped at zero; an overpayment on one estimate never turns another
estimate's debt into a credit. The legacy migration creates one card per estimate from its text, never
groups equal names and keeps the text columns untouched. Owned by
`app/lib/clients/clients.ts` (rules), `clients.server.ts` (ownership and
reads) and `app/lib/db/clients-schema.ts`; a foreign or missing card is the
same 404.

## Client portal

The customer's one public page behind a share link: the estimate, the acts and
their derived progress, the photos marked `clientVisible`, the payment
schedule and its derived received/debt figures, and the message thread. It is
not a second view model: the estimate half reuses `buildEstimatePdfView`, the
progress reuses `computeActProgress`, and the money reuses
`getEstimateMoney`, so the page, the PDF and the editor cannot disagree. The
portal never receives cost price, margin or a hidden line/photo; those are
removed before the loader builds its response. Access is the share token and its
existing expiry, revocation, purpose, rate limits and `noindex` headers; there
is no customer account. Owned by `app/routes/s.$token.tsx`, which adapts the
shared domain reads rather than re-deriving money.

## Portal message

One append-only message in the client portal's thread, written either by the
customer from the public page or by the owner from the editor. A customer
message stores the name it was written under, the body, the moment and a
request id; an owner reply stores the same body shape with an empty name. The
request id is rendered into the form and uniquely indexed, so a double tap or a
retried POST returns the existing row instead of writing a second message and
sending a second notification. A customer message emits `estimate.message`
through the notification outbox; a failed notification never rolls the message
back. The thread is read scoped to the estimate and its owner, and the public
read is reachable only after the share token resolves. Owned by
`app/lib/portal/messages.ts` (validation and limits),
`messages.server.ts` (storage, idempotency and notification) and the
`portal_message` table.

## Customer language

The language of one public visit — Russian, English, Turkish or Uzbek Latin.
A customer opens a share link without an account, so the choice is not stored
on a user row: `?lang=` selects it and the `smeta_locale` cookie remembers it
for the next opening. Resolution is explicit and server-side — query parameter,
then cookie, then Russian — with no `Accept-Language` guessing, so a new
visitor always gets the default Russian document. The switcher on the public
page is a row of links that rewrites only `lang`, preserving a revision or
payment parameter.

Only the shell is translated: headings, buttons, statuses, payment and approval
labels, terms and requisites captions, and the PDF layout. Work and material
names, the customer's messages, the contractor's own text and requisites stay
exactly as entered; cost and margin remain owner-only and are unaffected by
the choice. Dictionaries live in code (`app/lib/i18n/messages.ts`) and are
never filled by a machine translation or an external service. The same
language is passed to the estimate, act and invoice PDFs, which register a
font covering Latin Extended-A and the Uzbek modifier letters. Owned by
`app/lib/i18n/locale.ts` and `messages.ts`; the public page and PDF routes
resolve it, the PDF view models receive it as their last argument.

## Consent

Evidence that a payer agreed to a repeat charge, or to the processing of
personal data, at a particular moment. A consent is appended, never edited:
which document version was shown, a hash of the exact wording, the amount,
currency and period agreed to, the timestamp, address and user agent. Only its
revocation is added later, with the channel it came through. The autopayment
consent and the personal-data consent are separate records, and neither is
pre-ticked. Owned by `app/lib/billing/consent.server.ts`; checkout records
them, while cancellation and card removal revoke the autopayment one. Its
named phases are `open` and `revoked`; `currentAutopaymentConsent` returns
the latest open record, and revoking the current consent clears the
Subscription's audit pointer so it never refers to a revoked row.

## Credential flow

The shared sequence behind signing in and signing up: parse the submitted form,
validate it, apply the rate limit, call Better Auth, translate a failed response
into action data, and on success return a document redirect carrying Better
Auth's `Set-Cookie` headers. Owned by
`app/lib/auth/credential-flow.server.ts`. Route modules render the result but do
not repeat the sequence.

## Dunning

The policy for a renewal that failed, which classifies the decline rather than
merely counting attempts. A retryable decline — insufficient funds, an
unavailable issuer, a timeout — moves the subscription to `past_due`, keeps
access for the configured window and schedules the next attempt on the retry
ladder. A permanent decline — an expired card, a revoked permission, a
restricted method, suspected fraud — clears the stored payment method and
requires a new consent. An exhausted ladder suspends. Owned by
`app/lib/billing/dunning.server.ts`; the renewal tick asks it what to do, and
the page only displays the outcome.

## Email verification

Proof that a visitor controls an address. A token is mailed with a link to
`/verify-email`; opening it marks `emailVerified`. Verification is opt-in:
by default a visitor can sign in before confirming, and the dashboard and
account page keep asking. A deployment that sets
`AUTH_REQUIRE_EMAIL_VERIFICATION=true` creates the account but no session, so
the visitor confirms first and then signs in; development never gates sign-in
because it has no mail delivery. A signed-in email change uses the same route to apply the
new address. Delivery lives in `app/lib/auth/email-events.server.ts`; the route
consumes the token, then sends the follow-up mail: the welcome after a first
confirmation, and a notice to the previous address after a change.

## Entitlement

The capability map a user has right now: a tier, a set of feature flags and
numeric limits (estimates, users, AI drafts), derived from the subscription's
stored plan and the clock. Access follows the subscription phase — active while
the period runs, cancelled-at-period-end until the period ends, past due
through the dunning window — and every other case is the free tier, which has no
plan row. Gates read `features` and `limits`, never a plan name. Owned by
`app/lib/billing/entitlements.ts` (the map) and
`app/lib/billing/entitlement.server.ts` (the selector); a payment the provider
flags as test-mode grants no real access.

## Estimate

One priced document for a customer: the document details, the client and the
object, ordered sections and items, and at most one discount or markup. Money
is integer kopecks, quantity is integer thousandths, and totals are never
stored — the editor, the PDF and the public page all recompute them from the
rows with `computeEstimateDocument`. Sections and items carry an integer
`position`, so order is data rather than presentation. Ownership lives in
`app/lib/estimates/estimates.server.ts`; a missing estimate and another user's
estimate are the same 404.

## Budget variant

One of the three offers a contractor sells over one set of works: `standard`,
`comfort` or `premium`. The estimate stores the active variant; a material or
free line stores an optional group, and a line without a group is common to
every offer. Works always belong to every offer. Switching the active variant
selects a different set of material and free lines and recomputes the total with
the ordinary totals module; no line is copied or rewritten, and the line's own
price snapshot never changes. The public share page offers one link with the
three totals and saves the customer's choice as the active variant, which the
owner sees in the editor. Approval records the revision and the variant, and
after approval the variant is frozen until a new version is sent. A work package
line carries the same group, so insertion preserves the offer. Owned by
`app/lib/estimates/variants.ts` (pure selection and side-by-side money),
`variants.server.ts` (the conditional switch and the post-approval lock) and
the `active_variant`/`variant_group` columns.

## Estimate list

The server-side view of the owner's estimates: search over title, number,
client, object and address, filters by status, archive scope and creation
date, sort by newest, oldest, amount or workflow status, and one bounded page
of twenty rows. The total is summed in SQL from the stored lines with the same
half-up arithmetic as `computeEstimateDocument`, so the list never loads every
section and line just to show a number. Owned by
`app/lib/estimates/estimates.server.ts` (`listEstimatePage`); the URL contract
and defaults live in `app/lib/estimates/list-query.ts`.

## Estimate money

Three views of one estimate, all derived and never stored: the client total
applies the one document adjustment to the visible lines, the internal cost
sums every line's purchase price including lines hidden from the client, and
the margin is the client total minus that cost. Only the owner sees cost and
margin. Once a material fact is recorded, the cost used for the margin is the
plan adjusted by that fact (see Material actual); the planned cost stays
readable for the comparison. Owned by `computeEstimateMoney` in
`app/lib/estimates/totals.ts` and `computeEstimateMargin` in
`app/lib/estimates/margin.ts`; `computeEstimateDocument` remains the
client-only arithmetic shared with the PDF and the public page.

## Estimate payment

One actual receipt of money from the contractor's customer, separate from a
subscription payment: an amount in kopeck, the day it arrived, a method
(`online`, `transfer`, `cash`, `other`), a status (`succeeded`, `pending`,
`failed`, `refunded`), an optional comment, the stage the customer chose
(`milestone_id`) and the provider reference for an online charge. A manual
payment is written by the owner as `succeeded` in one transaction. The online
case is opened from the public page by `startOnlinePayment`: the server
re-reads the stage, refuses an amount above its remaining part, writes a
`pending` row first and calls the provider with that row's stable idempotency
key. The provider's payment id is stored on the row, and the partial unique
index on provider plus provider payment id makes a repeated webhook a no-op
instead of a second receipt. `milestone_id` is a preference for allocation,
not a separate ledger: the selected stage is paid first and only the leftover
falls through to the oldest stage. A `pending` attempt reserves its part of
the stage so a double submit cannot open two full-stage charges; only a
`succeeded` row is money received, minus `refunded_minor`. Owned by
`app/lib/payments/payments.server.ts`, `app/lib/payments/online.server.ts`
and the `estimate_payment` table; never touches an Entitlement, a plan or a
Subscription.

## Estimate refund

One request to return money from an `estimate_payment` through the same
provider loop as a subscription refund: a row in `estimate_payment_refund` is
written with a stable idempotency key before the provider call, several partial
refunds may exist for one receipt, and their sum can never exceed the charge.
The provider's refund id is stored on the row, so a repeated `refund.succeeded`
notification settles at most once. A succeeded refund adds to the receipt's
`refunded_minor`; a partial refund leaves the receipt `succeeded` while a full
one also flips it to `refunded`. The schedule and the public page then show
the smaller received amount through the ordinary derived arithmetic. Fiscal
receipts use the same builder as billing: in `provider` mode the refund total
is the exact returned amount and a missing payer address blocks the call rather
than send an invalid receipt. Owned by
`app/lib/payments/online.server.ts` and the `estimate_payment_refund` table.

## Payment milestone

One planned amount in an estimate's schedule: an advance, a stage or the final
remainder, with an integer-kopeck amount, an expected date and an editorial
status `planned` or `canceled`. Paid, partial and overdue are never stored:
the schedule module allocates each settled payment to the stage the customer
chose, when it has one, and then to the remaining active stages by due date,
earliest first; it compares the due day with the calendar day. The plan
may add up to more or less than the estimate total; the signed discrepancy is
shown and never blocks a payment. Owned by `app/lib/payments/schedule.ts` and
the `estimate_payment_milestone` table.

## Payment schedule

The derived money view of one estimate: received (settled payments), expected
(unpaid plan due today or later), overdue (unpaid plan past its due day),
remaining debt (estimate total minus received, clamped at zero), overpayment
(received above the total) and the signed plan-versus-estimate discrepancy.
Every number is recomputed from the milestone and payment rows, so a payment,
a corrected date or a canceled stage changes the view without a stored flag.
The dashboard groups the same numbers by object and only counts expected,
overdue and debt on estimates that are still open to the customer. Owned by
`summarizeSchedule` in `app/lib/payments/schedule.ts`.

## Estimate revision

An immutable snapshot of a whole estimate at one moment: document fields,
sections, every line (including material links, purchase cost and client
visibility), the adjustment and the totals that were shown. It is stored as
JSON, not as live rows, so editing or deleting the document never changes a
saved version; deleting the estimate leaves the snapshot readable by its id for
an approval or an act. A revision carries a monotonic number per estimate, an
optional note, its author and a timestamp. Lines are matched across versions by
their stable line id, which snapshot creation preserves and restore writes back,
so a comparison follows the same line through edits and restores. Restoring
applies the snapshot in one transaction and appends a new revision instead of
rewriting history. Owned by `app/lib/estimates/revisions.ts` (pure snapshot,
comparison and PDF source) and `revisions.server.ts` (storage and restore).

## Estimate approval

The append-only evidence that a customer acted on one immutable estimate
revision from the public link: approved, rejected or asked a question. A row
stores the estimate, owner, revision id and number, the customer's name and
phone, an optional email used only for the copy, the comment or rejection
reason, the exact consent wording and its version, the server-observed time,
IP and user agent. The revision rule is: link the latest saved version, or
snapshot the live document first when the estimate has none. A repeat approval
of the same version returns the existing row, so a double tap or retried POST
never creates a second record. The public action goes through the same status
machine as the owner flow (view, approve, reject); a question writes no
status. Owned by app/lib/estimates/approval.ts (validation and labels) and
approval.server.ts (revision linking, evidence, notification and the
best-effort customer copy).

## Contract of work

One immutable document formed from one estimate revision: the seller's
requisites and signature images, the buyer, the subject, the section summary
with the amount, and the resolved terms. Forming copies the document into a
JSON snapshot and stores its SHA-256; signing and termination never rewrite
that snapshot. A contract is numbered per owner and document year
(`ДГ-2026-0001`) and is unique per owner plus number and per estimate plus
revision. The basis is the version the customer approved, otherwise the latest
saved version, otherwise a fresh snapshot saved for the contract. The printed
number and date are inside the hashed body. Forming a contract also issues the
stable public link when the estimate has none. The public page shows the
newest contract, its PDF and the signature status; revoking the link closes
both. Owned by `app/lib/contracts/contract.ts` (pure rules, snapshot and
numbering), `contract.server.ts` (basis, storage, signing and termination) and
the `estimate_contract` table.

## Simple electronic signature

The customer's confirmation of a contract by a conscious click or a one-time
code sent to an email address. A signature appends the signer's name, phone,
email, method, server time, observed IP and user agent, the exact consent
wording and its version, the document revision and two hashes: the SHA-256 of
the stored snapshot and a SHA-256 over the document hash plus the evidence.
The contract snapshot is never touched, so a repeat signature returns the
existing record and a second tap cannot create a second signature. The click
method records the same evidence without a code. The code method stores only
an HMAC of a six-digit code, expires it after ten minutes, allows five
attempts and consumes it on the first success; a new code invalidates the
previous one. Email reuses the Nightmail channel, so when that channel is not
configured the page says so honestly and offers the click method instead. SMS
is not implemented and is never simulated. `terminated` is a separate status
with its own reason and timestamp; it neither deletes the contract nor changes
the signature, and a terminated contract cannot be signed again. The signed
PDF prints the evidence and the document hash, and stays downloadable through
the active public link. Owned by `app/lib/contracts/` and the
`estimate_contract` / `contract_signature_code` tables.

## Estimate status

The explicit lifecycle of an estimate: `draft → sent → viewed → approved →
in_progress → completed`, plus `rejected` with a required reason and
`archived` set aside. A rejected estimate returns to `draft` before it is sent
again, a repeated view is an allowed no-op that keeps the first open time, and
archiving is reversible — it is not deletion. The policy is pure in
`app/lib/estimates/status.ts`; `status.server.ts` applies it with an ownership
check and a conditional write, so an invalid transition is rejected and writes
nothing. The owner flow may send, start, complete, archive and reopen; a public
action may only view, approve or reject through `applyPublicEstimateStatus`.
Legacy rows and unknown stored values read as `draft`. The phase travels with
`sentAt`, `viewedAt`, `approvedAt`, `completedAt`, `rejectedAt`,
`archivedAt` and `rejectionReason`.

## Material of a work

A material position attached to a work price item with a norm per unit of the
work and a waste percentage. Inserting the work copies every linked material
into the estimate as a material line carrying its own snapshot of name, unit,
client price, purchase cost, norm and waste; the material quantity is the work
quantity × norm × (1 + waste), rounded half up once. A hidden material leaves
the client total but stays in the cost, which is how a material included in a
work price looks. Owned by the `work_material` table in
`app/lib/db/price-list-schema.ts` and by `insertPriceItemLine` and
`attachMaterialToItem` in `app/lib/estimates/estimates.server.ts`.

## Material actual

One recorded purchase of material for an estimate: an integer-kopeck amount,
the day it was spent, an optional supplier and comment, and either one material
line of the estimate or the estimate as a whole. A fact is an append-only row
in `estimate_material_actual`; it never rewrites the line's
`cost_price_minor`, so the plan the document was built on survives the
purchase. The plan is the summary of the lines' purchase cost. The margin uses
an effective cost: each material line of the active budget variant with at
least one fact counts at the sum of its facts, a line without one keeps its
planned cost, and estimate-level facts add on top. A fact outside the active
variant stays listed but does not move that offer's margin. Facts above the
plan lower the margin and remain visible as a positive variance; a negative
margin is shown in red and never blocks editing or sending. Only the owner
reads facts — they are absent from the client page, the PDF, versions and
acts. Owned by `app/lib/estimates/margin.ts` (parsing, plan-versus-fact and
margin), `material-actuals.server.ts` (ownership and storage) and the
`estimate_material_actual` table.

## Mobile wrapper (TWA)

The Android app shell that opens the existing web product in a Trusted Web
Activity — a Chrome Custom Tab without browser chrome. It is not a second
client: login, the estimate list, the editor, PDF and shared links are the same
routes, the session is Chrome's cookie, and the PWA service worker still owns
the offline draft. The wrapper adds only native identity: an `applicationId`,
an icon and splash copied from `public/icons`, version metadata, and one
verified `https://<host>/estimates/*` app-link filter. Android authorises the
package and release certificates through `/.well-known/assetlinks.json`
(Digital Asset Links), served from `ANDROID_APP_PACKAGE` and
`ANDROID_APP_CERT_SHA256`; an empty certificate list means no association
rather than a placeholder fingerprint. Web deployments update the wrapper
content immediately, so a new APK is needed only when native config, icons,
target SDK or dependencies change. Native push is not part of it. Owned by
`mobile/android/`, `app/lib/mobile/assetlinks.server.ts` and the well-known
route.

## Work package

A reusable named set of lines — «ванная под ключ» — that can be saved from a
section or selected lines of an estimate and inserted into another estimate in
one transaction. Each package line snapshots the name, unit, client price,
purchase cost, norm, waste and client visibility it had when saved, and keeps a
nullable link to the price item; archiving or repricing the catalogue position
therefore never changes the package. Insertion creates new estimate lines with
new identifiers and rebuilds work-material parent links, using the package
snapshot rather than the current catalogue price, and never mutates the
package. Editing a package after insertion leaves every estimate that already
used it untouched. The free estimate limit guards creation only, not insertion.
Owned by `app/lib/price-list/packages.server.ts` and the
`price_package`/`price_package_item` tables.

## Estimate template

A fixed set of sections and sample lines — «Ремонт квартиры», «Санузел»,
«Электромонтаж» — copied into a new estimate at creation. A template is data,
not a row: it has no identifiers, cannot be edited and carries deliberately
approximate prices. The copy runs in one transaction after the free-limit
check, so a refused creation writes nothing. Owned by
`app/lib/estimates/templates.ts`; `createEstimateFromTemplate` performs the
copy.

## Fiscal mode

The one setting that decides how receipts are produced, because the legal form
is chosen at launch rather than during the build. `none` is self-employed
status: the product issues no receipt and the per-charge receipt is an explicit
manual routine. `provider` is a sole proprietor or company: every charge and
partial refund carries a provider-issued receipt whose item total equals the
amount. Owned by `app/lib/billing/receipts.server.ts`, selected by
`BILLING_FISCAL_MODE` in `app/lib/billing/config.server.ts`. It changes the
payload the gateway sends, not the schema, the states or the tick. Both a
payment attempt and a refund carry the same receipt phase: `not_required`,
`pending`, `sent` or `failed`. In the self-employed mode `not_required` is
the only reachable phase; in the provider mode the stored state is the phase,
and a blocked receipt leaves the operation in its existing state instead of
sending without one.

## Floor plan

A reference file the contractor uploads — a photo or a PDF — plus the rooms
they confirm by hand. The file is auxiliary, never a source of truth: no part
of the product pretends to read its geometry, and the parse seam answers
"unsupported" unless a provider explicitly supplies rooms. A room carries a
name, an area in integer thousandths of a square metre, and counts of doors,
windows and arches. A draft estimate is then built from the owner's catalogue,
one section per room: a work in м² takes the room's area, a work in шт. takes
its openings, and any other unit is named as skipped rather than multiplied by
a guess. The result is always a draft the contractor checks and edits; nothing
is sent to the customer automatically. The file is stored outside public/ under
a generated key, expires with the plan after 30 days, and is unlinked when the
plan is deleted. Owned by app/lib/floor-plan/floor-plan.ts (rules) and
app/lib/floor-plan/floor-plan.server.ts (storage and orchestration).

## Free estimate limit

The server-side rule that a free account may own at most three estimates; the
limit is the free tier's `limits.estimates` in the Entitlements map, so a paid
tier simply reports `null` instead of the gate knowing a plan name. It is
enforced by `assertEstimateCreationAllowed` in
`app/lib/estimates/estimate-access.server.ts`, which blank creation, template
creation and duplication all call. A refusal is a 402 with the paywall figures,
never a client-side flag. Estimates that already exist stay readable, editable,
exportable and shareable after a downgrade or cancellation; only creating a new
one beyond the limit is refused.

## Initial payment

The first charge of a subscription, and the payment that creates the stored
method. It sends an amount from the server catalogue, capture enabled, a
redirect confirmation with a same-origin return URL, and save-payment-method
enabled; the browser reaches the provider's page through a real link, never by
posting or redirecting a form off-origin. A succeeded initial payment activates
nothing unless the provider reports the method as saved with an identifier.
Owned by `app/lib/billing/checkout.server.ts`; it is one kind of payment row,
the other being a renewal.

## Notification

One product event and its per-channel deliveries, owned by
`app/lib/notifications/outbox.server.ts` and
`app/lib/db/notifications-schema.ts`. An event is unique on type plus object
id, so re-emitting the same type for the same object writes no second row. An
event creates one delivery per channel (`email`, `telegram`, `push`), and a
delivery is unique on event plus channel. Its states are `pending`, `claimed`,
`sent`, `failed` and `skipped`. A tick claims a due delivery under a lease
(`claimedAt`, `leaseUntil`, `claimToken`), increments `attempts`, sends, and
settles it; an expired lease becomes due again, while the provider idempotency
key (the delivery id) prevents a second message. A skip is terminal and carries
a named reason such as `unconfigured`, `channel_disabled` or `no_recipient`.
Failures retry from a shared backoff ladder and become terminal after the
attempt budget. The outbox is separate from `billing_event`: billing mail keeps
its own claim rules, and product notifications never send billing mail.

## Notification digest

One email that batches every due event email for a user inside a fixed window,
owned by the notification outbox. The window is an epoch-based bucket, so the
user gets at most one digest per period; included deliveries are marked `sent`
with the same `digestId`, and the idempotency key is the user plus the window,
so a retry cannot send a second digest. Telegram and push keep their individual
delivery path.

## Password reset

The recovery flow behind `/forgot-password` and `/reset-password`: a generic
request response that does not reveal whether an address exists, a one-use
30 minute token, and a reset that revokes every other session. Owned by
`app/lib/auth/password-reset.server.ts`. Its named phases are `requested`,
`link_opened`, `submitted`, `succeeded` and `invalid` (with a missing,
unknown or expired token); opening a link reads the stored token without
consuming it. The pages sit outside the guest-only guard: being signed in does
not mean the visitor remembers the password, and the link from their inbox
must still open.

## Payment attempt

One row per charge, and one named provider-facing phase derived from it:
`created` before the provider has an identifier, `submitted` once the provider
has the payment but returned no page, `awaiting_provider` while a confirmation
page is open, and `succeeded`, `canceled` or `failed` once settled. The phase is
read by
`app/lib/billing/subscription.server.ts` from the existing columns, so no
migration is needed and the stored status keeps its old spelling. A stored
failure string also maps to a typed payment failure code; an unrecognised
provider reason stays readable as `unknown` rather than being discarded.

## Payment method

The saved card the provider will charge again: an identifier scoped to the shop
plus a masked summary — last four digits, brand and expiry — kept for display.
It is obtained during the initial payment and stored on the subscription, so a
renewal can present the identifier instead of asking the payer again. Clearing
the stored identifier is how autopayments are disabled, because the provider
has no cancellation call. The identifier and summary are owned by
`app/lib/billing/subscription.server.ts`; only
`app/lib/billing/gateway.server.ts` obtains them from the provider, and neither
is written to a log.

## Phase

One named case of a machine's state union, derived from the stored rows plus
the clock and config. A phase is finer grained than a status column: a
Subscription with `status = active` and `cancelAtPeriodEnd = true` is the
`active_cancelling` phase, and a past-due Subscription with no stored method is
`past_due_no_payment_method`. Pages and guards read the phase rather than
re-deriving it from flags. Owned by the module that owns the machine.

## Photo report

A photo attached to an owned estimate, optionally narrowed to one section or
line, with one of four kinds: `before`, `after`, `hidden_work` or `other`.
The bytes live in the single writable upload directory under a generated
`<uuid>.<ext>` key; SQLite stores only the key, detected MIME, size, owner and
the `clientVisible` flag. A hidden photo is never returned through a share
token, and a foreign or hidden photo answers as missing. One owner may store
up to the quota, counted across every estimate. Owned by
`app/lib/photos/photos.server.ts`; the routes only adapt request and response.

## Funnel analytics

The internal read model behind `/analytics`: unique estimates that reached
creation, first send, first public open, customer approval and a received
estimate payment, plus the activation and money rates. The counts are SQL
aggregates over product events and the domain tables; the page never loads the
whole database into memory. A rate with a zero denominator is shown as «—», not
as 0%, because an empty cohort says nothing. Time to the first estimate is
measured from registration to the first estimate; D7 and D30 are a second
estimate created within 7 or 30 days of the first, and only cohorts old enough
for the window are counted. "Share with a link" is estimates with an issued
share link over estimates created in the period. View → approval and approval →
payment require the later event to follow the earlier one on the same estimate.
Churn is paid subscriptions whose access ended in the trailing 30 days over paid
subscriptions active at the start of that window. ARPU is monthly recurring
revenue (annual plans divided by twelve) over active paid subscriptions.
Access is the `ANALYTICS_OWNER_EMAILS` allowlist; a signed-in non-owner sees a 404. Owned by `app/lib/analytics/` and `app/routes/_app.analytics.tsx`.

## Product event

One append-only row in `product_event` that records a funnel step for one
estimate: `estimate.created`, `estimate.sent`, `estimate.viewed`,
`estimate.approved`, `estimate.payment_received` or
`estimate.act_issued`. Only the owner id, the estimate id, the event time and a
stable dedupe key are stored; a customer name, phone, email, address, IP or user
agent never enters the table. Database triggers in migration 0039 write the
events from the domain tables, so every creation path and every status write is
covered without each route calling an emitter, and the migration backfills rows
that already existed. `insert or ignore` on the unique dedupe key makes a
repeated status write, a webhook retry or a second page open a no-op: a funnel
step counts one event per subject. This is deliberately narrower than a share
view: every opening is a `share_view` event, while the funnel keeps the first
opening only. Owned by `app/lib/analytics/product-event.ts`,
`app/lib/analytics/analytics.server.ts` and `app/lib/db/analytics-schema.ts`.

## Plan

A purchasable price and interval in the server-owned catalogue: identifier,
capability tier, name, amount in minor units, currency, number of months and
whether it may be sold. The ladder is Старт 690, Про 1 490, Бригада 2 990 and
Бизнес 6 990 ₽ a month; every annual price is twelve months less 15%. Legacy
identifiers (`pro-*`, `business-*`) and their old amounts stay resolvable so
a payment or subscription does not break, and the old amount keeps its frozen
price rather than being re-priced. The client names a plan; the server reads
its price and ignores any amount the client sends. Owned by
`app/lib/billing/plans.server.ts`, which also owns UTC period arithmetic —
adding one interval clamps the day of month so a 31st never rolls into the next
month.

## Promo code

A limited discount a payer can type at checkout: percent or fixed, with a whole
active window, an optional total cap and a per-account cap. It applies to the
first paid period only. The amount actually charged is frozen on the Payment,
both Consents and the provider request; the Subscription keeps the catalogue
plan, so the next renewal is the ordinary price. A limited code is reserved in
the same transaction as the pending payment, released when that attempt dies
and aged out after a day if it is simply abandoned. A code may not leave less
than one rouble to pay. Owned by `app/lib/billing/promo.ts` (rules) and
`app/lib/billing/promo.server.ts` (usage and evidence); operators create codes
with `scripts/promo-codes.mjs` or the SQL in `docs/ops/promo-codes.md`, never
through a public page.

## Referral

An invitation from one account to a new one, recorded at signup as a pending
link and rewarded only after the referee's first successful payment. The reward
is thirty bonus days on the referrer's paid period; if the referrer has no paid
period yet the row waits as `qualified` and is paid when they start. A
self-referral, a referee paying with the referrer's stored card and a referrer
past five rewards in thirty days are rejected with the evidence kept on the
row. Codes are stable and generated once per account. Owned by
`app/lib/growth/referral.ts` (rules) and `app/lib/growth/referral.server.ts`
(codes, qualification and payout).

## Procurement list

The owner's shopping list for one estimate: every material line of the active
budget variant with the quantity the estimate produces — the work quantity
times the norm, increased by waste — grouped by supplier and then by category.
The list is not a second copy of the estimate. A material line supplies its
name, unit, quantity and planned purchase price on every read, while the
decision row stores only the owner's mark: status, an optional manual quantity,
the chosen supplier and a note. It is keyed by the line, so changing the work
quantity keeps the mark, and deleting the line clears the key but keeps the row
as «removed from the estimate» with its manual offers. The page is behind the
authenticated shell and never reaches the customer's page, PDF or export.
Owned by `app/lib/procurement/procurement.ts` (pure rules) and
`app/lib/procurement/procurement.server.ts` (ownership and persistence).

## Procurement status

The named case of one purchase position: `needed` (default), `ordered`,
`purchased` or `not_needed`. The stored column is free text, so an unknown
value reads as `needed` rather than breaking the list. A status says what the
owner decided; it never changes the estimate, its quantity or its client
total.

## Supplier offer

One manually typed price for one procurement position: supplier, price per unit
in kopeck and an optional note. Offers are a hand-kept comparison, not a shop
integration — the page states that no store is parsed — and the cheapest
distinct price is marked as the best one. Choosing an offer only fills the
position's supplier; it does not rewrite the estimate's purchase price. Offers
belong to the procurement position, so a deleted material keeps them in the
removed section. Owned by the procurement module.

## Rate limit

A fixed-window counter that slows repeated credential attempts. Keyed by IP,
email or user depending on the flow, and owned by
`app/lib/auth/rate-limit.server.ts`. It exists because Better Auth's own
limiter only covers its HTTP handler, which this app mounts only for the OAuth
callback.

## Refund attempt

One row per refunded payment, written before the provider call and keyed
`refund:<paymentId>`; the unique payment identifier enforces one refund per
payment. Its named phases are `none`, `pending_unsent` (no provider
identifier, so a retry must create it), `pending_sent` (the provider has it,
so a retry must fetch it), `succeeded`, `canceled` and `mismatch`. A
mismatch is the provider disagreeing about the refund identifier or amount: it
is reported and logged, but never persisted, so the row stays pending. Owned
by `app/lib/billing/refunds.server.ts`; the provider minimum-remainder rule
rounds a near-full refund up to the whole remaining charge.

## Rejected transition

The outcome of an event a machine refuses: `{ applied: false; reason }`. The
reason is a named case, never a silent boolean, and a rejected transition writes
nothing. Its counterpart, an applied transition (`{ applied: true; next }`),
carries the next phase. The shared shape lives in `app/lib/state-machine.ts`;
the owning module names the reasons.

## Renewal

A charge for a period after the first, made with the stored payment method and
no payer present. Due selection, the conditional claim, the charge request and
the advance of exactly one period belong to
`app/lib/billing/renewals.server.ts`; a decline is handed to Dunning. Renewals
are on by default; `BILLING_RENEWALS_ENABLED=false` stops repeat charges.

## Scheduler

The in-process billing clock behind `ensureBillingScheduler`. Its named
phases are `stopped` (no start time), `fresh` (ticking, and the last attempt
did not throw), `failing` (the last tick threw after the last successful one)
and `stale` (no tick for longer than two intervals, measured from the last
successful tick or the start). Precedence is
`stopped > stale > failing > fresh`. `/api/health` reports `phase` beside
the existing heartbeat fields and never fails readiness from it. Owned by
`app/lib/billing/scheduler.server.ts`.

## Document terms and requisites

The page-2 text of an estimate PDF: what the price includes and excludes,
dates, payment order, warranty, force majeure, plus the executor's legal name,
INN, OGRN, bank and account details. A profile owns the default wording and
requisites; one estimate may override any field and leave the rest inherited,
and a blank field means inheritance, not an empty sentence. Terms are stored in
the revision snapshot with the rest of the document, so rendering an old
version shows the wording that version carried. The signature and seal images
live on the profile and are not overridden per estimate. Owned by
`app/lib/estimates/terms.ts` (resolution, parsing and labels),
`app/lib/estimates/pdf-view.ts` (render shape) and
`app/lib/estimates/pdf.server.tsx` (page 2 layout).

## Sales follow-up

A suggestion for the contractor to nudge one customer who opened an estimate
but has not approved or paid it. It is derived, never a stored flag: the
estimate must be `sent` or `viewed`, have a first-open timestamp at least a
day old, carry no settled money, and not be approved, rejected, completed or
archived. A reminder is offered at most three times per estimate, with a week
between sends; a dismissal hides the estimate until the customer opens it
again, and a later open makes it eligible anew. The ready message is built from
facts the server already holds — the client name from the estimate, its title,
object, client total, the contractor display name and the live share link —
without discounts, deadlines or other promises. An optional AI pass rephrases
that text through the shared provider seam, is recorded in `ai_call` as
`sales_followup` against its own monthly limit, has any model-written link
removed, and gets the real link appended by the server; a provider failure
returns the deterministic template. The product never messages a customer on
its own: the owner copies the text or opens WhatsApp/Telegram, then confirms
that it was sent. One `sales_followup` row records the sent or dismissed
action, the channel, the exact text, its source and a unique request id, so a
double submit is a no-op. Owned by `app/lib/sales/follow-up.ts` (rules and
wording), `follow-up.server.ts` (selection, limits and storage) and
`ai.server.ts` (the optional model wording).

## Service attribution

The line «Сделано в Смете» that marks a document produced on the free plan. It
lives in `SERVICE_ATTRIBUTION` in `app/lib/estimates/pdf-view.ts` and is the
only wording the PDF and the public share page use. `buildEstimatePdfView`
sets `watermark` from the server-side Pro entitlement, so the same estimate
loses the line and regains the contractor logo on the next request after a
subscription starts.

## Session

The visitor's signed-in state for one request: Better Auth's session and user,
plus the redirect policy around it. Server ownership lives in
`app/lib/auth/session.server.ts` (lookup, signed-in and guest-only guards,
request context); the client read is the `useUser` hook in
`app/hooks/useUser.ts`, which returns the typed `_app` loader data. Routes ask the session module rather than calling
Better Auth or reading another route's loader data by id.

## Share link

A revocable, unguessable address (`/s/<token>`) that lets a customer read one
estimate without signing in. A v2 token is `v2.<link id>.<HMAC>`: the 16-char
link id is the `share_link` primary key, and the signature is an HMAC-SHA256
of that id under the server secret (`SHARE_LINK_SECRET`, falling back to
`BETTER_AUTH_SECRET`). The full address can therefore be regenerated for every
PDF download, which keeps the QR stable; the database still stores only the
SHA-256 hash. Legacy 43-character hash-only tokens keep resolving, but cannot
be reconstructed, so their PDF has no QR until the owner reissues. There is one
active link per estimate: reissuing replaces the token and revoking sets
`revokedAt`, while an unknown, expired, tampered or revoked token is the same 404. A link may be issued for 7, 30 or 90 days, or without an expiry; the
chosen timestamp is stored in `expires_at` and checked on the server on every
page and PDF request, never in the browser. A link also carries a purpose
(`all`, `view`, `approval` or `payment`); `all` is the historic
read/approve/pay link, and a narrower link refuses the actions it does not
name. The address is deliberately the
short form `/s/` plus the 43-character token — no external shortener and no
extra redirect, so the QR points at the living page directly and the same
string survives a re-download. The page is `noindex, nofollow` and `no-store`,
and its PDF is a separate route. Owned by
`app/lib/estimates/share-token.server.ts` and
`app/lib/estimates/share-link.ts`; the page and the file reuse the PDF view
model so they cannot disagree. The expiry choices and their conversion to a
timestamp live in `app/lib/estimates/share-view.ts`.

## Share view

One opening of a public share link, written when the customer's page loader
resolves a live token. It is an event row in `share_view`, not a counter: the
owner's total is derived, so a repeat opening is one more row. The row keeps
only the moment, the referrer, the user agent and a SHA-256 hash of the
visitor's address salted with the share secret; the raw address is never
stored, and an unknown address stores no hash. The editor shows the derived
count plus the first and last opening. A failed write never blocks the public
page. Owned by `app/lib/estimates/share-view.server.ts`; the public page is the
only writer.

## Social sign-in

Signing in through an external identity provider instead of a password. The
flow is a link to `/auth/yandex`, where Better Auth creates the OAuth state
and the provider URL; the browser visits Yandex, and the provider returns to
`/api/auth/callback/yandex`, where Better Auth verifies state, links or creates
the account and sets the session cookie. The provider config lives in
`app/lib/auth/auth.server.ts`, the start of the flow in
`app/lib/auth/social-flow.server.ts`, and the callback route only delegates to
Better Auth. The login and signup pages render the button, not the flow.

## Subscription

The record of one user's paid access: plan, status, the amount, currency and
interval frozen at purchase, the current period and its index, the stored
payment method, the consent reference and the renewal and retry bookkeeping.
Its named phases are `incomplete`, `active`, `active_cancelling`, `past_due`,
`past_due_cancelling`, `past_due_no_payment_method`, `suspended`,
`rebind_required` and `canceled`; they move with payments and the clock, not
with intent alone. The selector in `app/lib/billing/subscription.server.ts`
turns the row and the clock into one of those phases, and settlement remains the
only writer of a clock-driven status.

## Telegram link

The one-to-one binding between a product account and a private Telegram chat,
created by a one-time code in the account settings and consumed by
`/start <code>` in the bot. The code is short-lived, stored only as an HMAC,
replaced when a new one is issued and spent on the first successful bind; a
repeat from the same chat is idempotent, and a chat already owned by another
account is refused. One user has one chat and one chat has one user, both
enforced by unique indexes. The chat id is stored as an HMAC for lookup plus an
AES-GCM ciphertext for sending, and neither the id nor a code reaches a log or
the browser after issuance; the bot token lives only in the server
environment. The bot treats the chat as the credential: every command resolves
the linked user, and every estimate is read scoped to that user. A Telegram
delivery with no linked chat is skipped as `not_linked` and is not retried.
Owned by `app/lib/telegram/`.

## Telegram draft

A draft estimate created from one message in a linked Telegram chat. The bot
sends the text through the same `runAiDraft` / `saveAiDraft` pipeline as the
web form, with the owner's catalogue supplying every known price; an unknown
line is created with price 0 and named as such in the reply. The pass is final
even when the provider also lists questions, so it consumes one
`aiDraftsPerMonth` unit. The estimate is an ordinary `draft` with
`ai_generated` set, is never sent to the customer, and the bot replies with
the editor link and a «проверьте» warning. A one-hour draft budget sits beside
the per-minute chat limit. A `telegram_draft_request` row claims the Telegram
update id before the model call and remembers a successful text hash for two
minutes, so a replayed update or a pasted repeat returns the existing draft
instead of creating a second one. Voice messages are refused with an honest
"not supported yet" reply because no provider implements speech-to-text.
Owned by `app/lib/telegram/draft.server.ts`, `webhook.server.ts` and the
`telegram_draft_request` table.

## Team and roles

One owner's workspace shared with people the owner invites, without moving
ownership of a single row. The owner is the account itself, never a member row,
so the owner cannot be removed, demoted or left without access. A member works
with the owner's estimates, cards and price list through the same owner-scoped
queries, while a role narrows what those queries return. An **estimator** sees
estimates, price list, clients and objects of assigned objects; a **foreman**
sees the same without the price list. Neither role sees cost, margin, payments,
invoices, acts or settings. A member sees an estimate when it belongs to an
object assigned to them or when `created_by_user_id` names them; an unassigned
estimate, an unassigned object and a missing row are the same 404.

A **team invitation** is addressed to one email, carries one of the two member
roles and is valid for seven days. Its link token is `v1.<id>.<HMAC>`, so the
owner can copy the same pending link again from the team page; accepting,
revoking or expiring closes it. Only an account with that address can accept,
whether it already existed or was created through the sign-up flow behind the
link. A pending invitation reserves a seat. Seats are the owner plus members,
bounded by the Entitlement map's `limits.users`, and the whole feature is the
`teamRoles` capability — available from «Бригада» and above.

The **team journal** is an append-only `team_activity` log: owner, actor,
action, subject type and subject id, with no email, name or token copied into
it. It records invitations created, accepted and revoked, role and object
changes, member removal and an estimate a member created. Owned by
`app/lib/team/team.ts` (the permission matrix, seat arithmetic and invitation
states), `team.server.ts` (storage and policy), `visibility.ts` (the SQL
conditions) and the `team_member`, `team_invitation`, `object_assignment`
and `team_activity` tables.

## Transition

A named move from one phase to another in response to an event that already
happened, such as `payment_succeeded` or `period_ended`. Each transition has one
owning entry point; it returns an applied outcome with the next phase or a
rejected outcome with a named reason. Persistence stays in the flow module,
which also keeps the conditional SQL guard that protects against races. Every
applied and rejected transition emits one structured log line carrying machine,
from, event, to and outcome, with no card data or payment-method identifier.

## Webhook endpoint

One owner-configured HTTPS receiver for product events, with a signing secret,
an event subscription (`*` or a subset) and an active switch. The secret is
generated on the server, shown once at creation or rotation and never returned
by a loader. The URL must be HTTPS and may not point at a literal private or
loopback host; that is a first line, not a complete SSRF defence, so outbound
traffic should also sit behind an egress policy. Owned by
`app/lib/integrations/webhooks.server.ts`, `webhook-url.ts` and the
`webhook_endpoint` table.

## Webhook delivery

One queued POST of one product event to one endpoint. Rows are unique on
endpoint plus product event, so fan-out is idempotent even if the process dies
between queueing and moving the bookmark. The payload is a JSON snapshot taken
at fan-out; the delivery id in `X-Smeta-Delivery` is stable across retries and
is also the receiver's idempotency key. A request is signed with
`X-Smeta-Signature: t=<unix>,v1=<hex HMAC>` over `<unix>.<raw body>`. Only a
2xx is success; every other response is retried on the ladder 1 min, 5 min,
30 min, 2 h, 6 h and then stays failed. The row keeps the attempt count, the
next retry, the response status and a bounded excerpt. Fan-out reads the
`product_event` stream through the `webhook_cursor` bookmark, so every estimate
creation, send, open, approval, payment and act is covered without each route
emitting a second event. Owned by `webhooks.server.ts`, `webhook.ts` (event
names, signing format and retry policy), the scheduler and the
`webhook_delivery` table.

## ИИ-черновик

A draft estimate built from a text or voice description by a provider behind
`AiProvider`. The provider returns questions, names, units and quantities;
every known line is resolved against the owner's `price_item` catalogue, so a
model never supplies a price. An unknown position is proposed as a new price
item with no price until the user types one. The result is saved as an ordinary
`draft` estimate and is never sent automatically. Each call is logged in
`ai_call` with provider, model, tokens, cost in micro-rubles, the user and
whether it consumed one `aiDraftsPerMonth` unit; clarification passes are
free. Without `AI_API_KEY` the deterministic local provider is used. Owned by
`app/lib/ai`.

## ИИ-проверка сметы

One audit of an uploaded or saved estimate, split into **facts** and
**assumptions**. A fact is what the document itself proves: a line total that
does not equal quantity × price, a declared total that does not add up, or the
same normalized name and unit twice. An assumption is a judgement that carries
its source: a price above the owner's catalogue, a price above the regional
index p75, or a heuristic omission such as finishing without preparation.
Questions to the contractor sit beside the two lists. The provider may add
questions and possible gaps, never a price: its answer has no money field, and
any sentence with a ruble amount is dropped. The free summary is a lead magnet
available before sign-up (rate-limited, no model call); the full report is
gated by the `aiAuditReport` capability and the `aiAuditsPerMonth` counter,
and one provider call is logged in `ai_call` with model, tokens, cost and
duration. CSV and `.xlsx` are parsed; an old `.xls`, PDF and photo are
refused with an explanation instead of a fake recognition. A row keeps the
normalized lines and the report, never the uploaded bytes, and is deleted after
30 days. Owned by `app/lib/ai/audit.ts` (pure rules),
`app/lib/ai/audit-file.ts` (upload boundary),
`app/lib/ai/audit.server.ts` (storage, quota and the provider call) and the
`estimate_audit` table.

## ИИ-импорт сметы

One uploaded old estimate turned into a reviewed list of lines: name, unit,
quantity and unit price. Only CSV and .xlsx are read; an old .xls, a PDF and a
photo are refused with a sentence instead of a fake recognition. The AI seam
receives only the header row — never the document rows, prices or a client's
details — and returns column indexes; the server then reads every number from
the user's own cells. Header labels are found by name, not position, so a
title row above the table is tolerated, while a row with no known label is
treated as data and never sent to the model.

A preview row is `ok`, `duplicate` or `error`. A duplicate is either a
catalogue position with the same owner, kind, normalized name and unit, or an
earlier row in the same file; an error keeps its raw text and one plain
reason. Only ticked rows are written, an error on a ticked row blocks the
whole confirmation, and catalogue duplicates require an explicit skip or
update when the price list is a target. The destinations are a new draft
estimate, an existing draft estimate, the price list, or both; the same
transaction writes them. The uploaded bytes are not stored: the job keeps the
parsed rows, which are deleted on cancel, after a confirmed write, and after
30 days. Each import is logged in `ai_call` with kind `estimate_import`,
model, tokens, cost and whether it consumed `aiImportsPerMonth`; an
unsupported format is refused before the provider and never charges the
limit. Owned by `app/lib/ai/estimate-import.ts` (rules),
`estimate-import.server.ts` (storage, quota and the write) and the
`estimate_import_job`/`estimate_import_row` tables.

## Invoice

One payment request issued from an estimate, optionally pinned to one immutable
estimate revision. The printed number is sequential per owner and document year
(`СЧ-2026-0001`) and unique on owner plus number; the document date may repeat.
The amount is copied once from the source total — the active budget variant for
a live estimate, the stored totals for a revision — and is never recomputed on
read. A JSON snapshot keeps the seller requisites, buyer text, source heading
and variant exactly as they were at issue, so editing the estimate or profile
does not rewrite a document the customer already received. Its status is
`issued`, `paid` or `canceled`; cancellation withdraws the document without
deleting it. The PDF carries the requisites, purpose, amount and a server-built
QR to the stable signed public estimate link; the customer may pay online by
card or SBP from that page, and a received payment that covers the invoice
marks it `paid`. Owned by `app/lib/invoices/invoice.ts`
(numbering, snapshot and view rules), `invoices.server.ts` (issue, list,
cancel and ownership) and the `invoice` table.

## Work schedule

The planner attached to one estimate: stages and tasks with a start date, a
due date, optional predecessors, an optional estimate section and an optional
act that closed them. Its named phases are `planned`, `in_progress`,
`blocked` (a predecessor is still open), `overdue` (the due date passed while
the task was open), `done` and `canceled`; overdue wins over blocked because
the missed date is the urgent fact. A stage carries a crew-only note and a
`clientVisible` switch; the public portal sees only visible stages, their
dates, phase and the titles of visible predecessors.

Completion is planning evidence, not customer progress: the portal's
percentage stays derived from issued acts, so marking every stage done cannot
raise it. Each task may opt into one reminder per deadline, delivered through
the product outbox under the stable key of task, due date and offset, so a
repeated tick never sends twice. Deleting the linked estimate section nulls the
link but keeps the stage and its copied section title. Owned by
`app/lib/schedule/schedule.ts` (rules) and
`app/lib/schedule/schedule.server.ts` (reads, writes, reminder pass).
