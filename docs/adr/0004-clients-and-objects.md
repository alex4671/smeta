# 4. Clients and objects are cards; the estimate text is a snapshot

- Status: accepted
- Date: 2026-12-03

## Context

A client and a site were free text on every estimate. The same customer could
not have one history, one debt or one note, and two estimates about the same
flat did not know about each other. Ticket 10 introduces both as first-class,
owner-scoped cards, while the existing documents already carry the text and
must keep rendering it after a card is renamed or deleted.

The migration must not lose a phone or an address, and it must not guess that
two cards with the same name are one person.

## Decision

### Two owner-scoped tables

`client` and `object` (the export is `siteObject`, the SQL table keeps the
domain word) each belong to one user. The estimate gets nullable
`client_id` and `object_id`, both `on delete set null`, plus an index for
the card queries. Every read and write is scoped to the owner; a foreign id and
a missing id produce the same 404.

The estimates are linked, not rewritten: sections, lines, totals, statuses and
revisions do not change.

### The card is the source of truth for identity; the text is the document

The card keeps the current name, phone, address, note and next action. The
estimate keeps `client_name`, `client_phone`, `object_name` and
`address` as the snapshot of what was issued. Picking a card copies its
current values into the snapshot; editing the text afterwards changes only that
document. Renaming the card never rewrites an old estimate, PDF or public page.
The PDF, public page and versions keep reading the snapshot, so a deleted card
does not break a document.

Rejected: reading the card on every render. A rename would silently change a
document that a customer already received, and an old revision would no longer
match its PDF. Rejected also: making the estimate text the only identity. Two
documents could never share a history, a debt or a note.

### Legacy backfill is one card per estimate, never a merge

The additive migration creates a client for every estimate that carried a
client name or phone and an object for every estimate that carried an object
name or address. The card id is deterministic from the estimate id, the object
is linked to that estimate's new client, and the original text columns stay in
place. Two estimates with the same name therefore produce two cards; the
clients list shows a duplicate-name warning and both cards remain editable.

Rejected: grouping by normalized name. "Иван" twice may be two customers, and
merging is irreversible; a warning plus a manual decision is the safe default.

### Debt is derived, payments are a later input

Open estimates are `sent`, `viewed`, `approved` and `in_progress`.
Debt is their total minus recorded payments, clamped at zero. Until ticket 17
there is no payment table, so the recorded-payments term is zero and the card
says so. Completed, rejected, archived and draft estimates never count. The
total comes from the same SQL formula as the estimate list, not from loading
sections and lines.

## Consequences

- A client or object card lists its estimates with the list's arithmetic and
  status labels; no total is stored.
- Creating a client or object inside the estimate editor writes the card and
  the link in one transaction, then the form reloads the snapshot.
- The estimate list search still reads the denormalized text columns. Searching
  by the current card name after a rename is a later improvement, not a silent
  change of the document.
- Payments (17), approval (12), photos (20) and the public portal attach to the
  card without changing the snapshot rule.
