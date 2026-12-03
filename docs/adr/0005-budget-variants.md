# 5. Budget variants are a group pointer on the same estimate, not copies

- Status: accepted
- Date: 2026-12-03

## Context

Ticket 07 adds the three offers a private crew sells most often — standard,
comfort and premium — over one set of works. The customer must be able to
switch the offer on a public page in under a second, the owner must see all
three totals side by side, and approval must prove which offer the customer
accepted.

The spec already forbids a copy of the estimate per variant. A copy would
duplicate works, lose the shared line identity and make approval, revisions and
packages disagree about which document they describe.

## Decision

### One estimate, one active variant, a group on material and free lines

The estimate gets `active_variant` (standard | comfort | premium, default
standard). A material or free line gets a nullable `variant_group`. A work
ignores the column.

- A line with no group is common and belongs to every offer.
- A grouped line belongs only to its offer.
- Works always belong to every offer.
- Existing lines migrate with no group, so every legacy estimate keeps exactly
  its current total in all three variants until the owner groups a line.

This is the **group pointer** model, not a price snapshot per group. The line
already snapshots its own name, unit price and purchase cost at insertion; the
group only decides whether that snapshot takes part. Editing the catalogue
still never rewrites the estimate, and switching a variant never copies or
rewrites a line.

Rejected: three price columns on one line. It would duplicate the line's other
snapshot fields, make "add a comfort material" ambiguous, and turn every future
line field into three columns. Rejected: three estimates. It breaks revisions,
approval and packages.

### One shared calculation

`computeVariantMoney` in `app/lib/estimates/variants.ts` selects the lines for
each offer and calls the existing `computeEstimateMoney`. The editor's active
total, the side-by-side cards, the list SQL, the PDF and the public page all
follow `lineAppliesToVariant`. There is no second arithmetic path.

### One public link with a switcher

The customer gets one link. The page shows all three totals and a button per
offer; choosing one writes `active_variant` through the share token and
reloads the same document. The choice is therefore the owner's active variant,
visible in the editor on the next load. Three separate links were rejected:
a customer could keep an old total after the owner changed an offer, and the
owner would have to guess which link was approved.

### Approval records the variant and freezes the switch

An approval row stores `revision_id`, `revision_number` and `variant`.
If the latest saved version was captured under another variant, approval
creates a fresh snapshot first, so the evidence always points at the sum the
customer actually saw.

After the status reaches `approved` (and through `in_progress` and
`completed`) the variant is frozen: both the owner action and the public
action refuse the switch with a 409, and the SQL guard closes the race with a
concurrent approval. To offer another variant the owner saves and sends a new
version, which is the same rule as any other post-approval edit.

Rejected: moving the status back to `sent` on a variant change. It would
silently revoke a recorded approval and leave the customer's evidence pointing
at a document that no longer exists.

### Revisions and packages carry the group

A revision snapshot stores `activeVariant` and each line's `variantGroup`,
and restore writes both back. Old snapshots parse with standard/common
defaults. A package line stores its group, is copied from an estimate with the
group intact, and insertion writes it onto the new estimate line. Package
prices remain snapshots, so catalogue edits never rewrite either.

## Consequences

- The editor keeps showing every line, including lines from other offers, so
  the owner can edit them; the line badge names its group and excluded lines
  contribute zero to the active total.
- The list and client/object cards total the active variant through the shared
  SQL formula.
- Adding procurement, plan-vs-fact or online payment does not change the
  variant rule: they read the same active document.
