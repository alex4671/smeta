# 3. White-label: one brand row, an explicit domain proof, Host routing at the root

- Status: accepted
- Date: 2026-12-03

## Context

The «Бизнес» tier promises a company its own brand: a name, an accent colour, a
logo and a custom domain, applied to the client estimate page, the portal, the
brigade page and every client PDF. The contractor profile already stores the
logo, contacts, signature and seal, and every document already reads them. The
capability map already exposed a `whiteLabel` flag but nothing consumed it.

A real custom domain needs DNS. The product runs on one host and cannot pretend
to configure a registrar or a certificate automatically. The local development
environment must still be able to exercise what it can: saving a domain,
showing instructions and routing a request by its Host header.

## Decision

### The brand overrides identity, not assets

A new `brand_settings` row per owner stores only the brand name, the accent
colour, the custom domain and the domain proof token. The logo, contacts,
signature and seal stay on `contractor_profile`. `resolveBrand` combines the
two under the Entitlements gate: on a tier without `whiteLabel` the profile
name is used and the accent is absent, even when a row was saved before a
downgrade. `applyBrandToProfile` then hands the PDF builders one profile with
the brand name, logo and accent, so the estimate, invoice, act and future
contract layouts cannot each invent their own precedence.

Rejected: copying the profile assets into the brand row. It would let the two
rows disagree about a logo the contractor just replaced, and it would make the
logo feature of lower tiers ambiguous.

### Ownership is proven by one explicit check

Saving a domain issues a random `smeta-verify-…` token and stores it with a
null `domainVerifiedAt`. The settings page shows a DNS TXT record
(`_smeta.<domain>`) and a well-known file. Pressing "check DNS" or "check file"
performs exactly that lookup; a match stamps the row, a failure or an
unreachable host leaves it pending with a sentence. There is no background DNS
automation and no claim that a certificate was issued.

Rejected: silently trusting a saved domain, or scheduling a poller that writes
a verified state without an owner action. Both would make the phase lie.

### The root of a verified Host opens the public page

The landing loader reads the request Host. When it matches a verified domain
whose owner still has `whiteLabel`, and the owner has an enabled brigade page,
it redirects `/` to `/b/<slug>`. Share links (`/s/<token>`), PDFs and photos
are already host-agnostic and therefore work on the custom host unchanged. The
apex and the opposite `www` spelling are aliases of one saved domain, and an
alias may not be claimed by a second owner.

Rejected: a per-domain reverse proxy or wildcard certificate in this release.
Both are deployment concerns outside the application and cannot be tested
locally; the Host redirect is the part the app owns.

### The service attribution stays the PDF feature it always was

`pdfWithoutAttribution` keeps governing the «Сделано в Смете» line, so a
«Старт» or «Про» document stays clean exactly as before. `whiteLabel` removes
the service name from the client page title and attribution as well, and adds
the brand identity. The two flags are deliberately not merged: a lower tier
may already print the contractor logo without buying white-label.

## Consequences

- A downgraded or cancelled Business account stops routing its domain and its
  accent on the next request; the saved row is untouched, so re-upgrading
  restores the brand without re-entering it.
- The domain check depends on outbound DNS or HTTPS from the server. Tests and
  local runs inject the resolver/fetcher, and a production failure is an honest
  pending state rather than a false verification.
- Custom domains are a routing conveniences, not a tenancy boundary: the
  existing token and ownership checks remain the only access control for a
  share link.
