# 8. Contract of work and simple electronic signature

- Status: accepted
- Date: 2026-12-03

## Context

A contractor needs a contract of work that the customer can sign from the same
public link as the estimate. The product has no SMS provider and no qualified
signature infrastructure; the only delivery channel it already owns is the
Nightmail email used for notifications. A signature must leave evidence that
can be checked later, and a signed document must not change when the estimate
or the profile is edited.

## Decision

- A contract is formed from one immutable estimate revision and copied into a
  JSON snapshot. The SHA-256 of the exact stored text is the document
  fingerprint. Signing and termination add evidence columns; they never update
  the snapshot, its hash or the printed terms.
- The customer signs with a **simple electronic signature**. Two methods are
  offered:
  - a conscious click with a required consent checkbox;
  - a one-time six-digit code sent to the email the customer types.
- Both methods store the same evidence: name, phone, optional email, method,
  server time, observed IP and user agent, consent text and version, document
  revision, the document hash and a signature hash over the document plus the
  evidence.
- A code is stored only as an HMAC, lives for ten minutes, allows five attempts
  and is consumed by the first success. A new code invalidates the previous
  one. The email send reuses `sendTemplateEmail`; when Nightmail is not
  configured the request is refused with `email_unavailable` and the page
  offers the click method. SMS is not implemented and is never reported as
  sent.
- A repeat signature returns the existing row. `terminated` is a separate
  status with a reason and timestamp; it keeps the signature and blocks a new
  one. Revoking the public link closes the page and the PDF but keeps the
  evidence in the database.
- The signed PDF prints the signature method, signer, time, IP, user agent,
  consent version, revision and both hashes. It is served through the active
  share link with `no-store` and `noindex`.

## Consequences

- The signature proves intent and possession of the email address (for the
  code method) or a conscious action on the link (for the click method). It is
  not a qualified electronic signature under Russian law; the PDF and the
  public page describe it as a simple electronic signature.
- Evidence quality depends on the deployment proxy forwarding a trustworthy
  address and on the customer keeping access to the mailbox. A customer who
  changes the email between requesting and entering the code gets no valid
  challenge and must request a new one.
- Rotating `CONTRACT_CODE_SECRET`, `SHARE_LINK_SECRET` or
  `BETTER_AUTH_SECRET` invalidates outstanding codes, not signed contracts:
  their evidence is already stored.
- The snapshot carries the seller's signature and stamp images, so a later
  profile upload does not change a signed PDF. The cost is a larger row, capped
  by the existing 200 KB per image validation.
- A new estimate revision creates a new contract; the old one keeps its own
  hash, signature and PDF. The public page shows the newest contract.
