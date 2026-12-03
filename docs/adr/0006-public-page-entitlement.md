# 6. The public brigade page belongs to Бригада and Бизнес

- Status: accepted
- Date: 2026-12-03

## Context

Ticket 30 adds a public page at `/b/<slug>` with a price list, a portfolio of
completed objects, reviews, contacts and a lead form. The spec lists it among
the team capabilities; the plan ladder already has a `publicPage` flag in the
Entitlement map, but it was switched on for every tier, including the free one,
so the flag gated nothing.

The page is a growth tool for a crew that already has clients, photos and a
price list. It is also the first surface a stranger reaches without a session,
so the plan decision has to be enforced on the server: hiding the settings form
would still leave the URL and the lead action open.

## Decision

`publicPage` is false on `free`, `start` and `pro`, and true on `team` and
`business`. The flag is the only gate:

- the owner settings route refuses to render or mutate anything when
  `getEntitlements(userId).features.publicPage` is false;
- the public loader, photo route and lead action resolve the page owner and ask
  the same Entitlement before serving bytes or writing a lead;
- a downgrade makes the URL answer 404 on the next request, while the saved
  slug, reviews, portfolio selection and leads stay in the database and come
  back when the plan is active again.

White-label and a custom domain stay with ticket 40, and multilingual output
stays with ticket 38. This ticket does not introduce either.

Rejected: giving the page to `pro`. The spec's team tier is the first tier
that sells "своя страница", and a separate add-on would need a second billing
catalogue. Rejected: a client-side check. The public URL and the lead form are
anonymous entry points, so the decision must be made where the data is read.

## Consequences

- The settings route renders a paywall instead of the form on a lower tier; the
  public route answers the same 404 as a missing slug.
- The lead inbox and reviews remain owner-only data; they are not copied into
  another table by a plan change.
- Ticket 40 can reuse the page row and the reserved-slug list, adding a domain
  column rather than a second page model.
