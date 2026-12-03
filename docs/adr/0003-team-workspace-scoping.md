# 3. A team is a role over the owner's existing rows

- Status: accepted
- Date: 2026-12-03

## Context

The product was single-account: every estimate, client, object, price item and
payment is scoped by `user_id`, and a foreign id answers exactly like a missing
one. Ticket 34 adds an owner, a smetchnik and a prorab. The obvious alternative
— copy every row into a team account, or introduce a separate `team_id` column
on every table — would touch the whole schema and every read for a feature that
starts with one owner's data.

The hard requirement is not sharing but _not_ sharing: a member must see only
the objects assigned to them, must not see margin or money, and must receive the
same 404 for an unassigned estimate as for a stranger's estimate. The owner must
never be able to remove or demote themselves.

## Decision

### Data stays owner-scoped; membership only narrows the owner view

A signed-in request resolves to a **workspace**: `ownerId`, `actorId`, role and
permission matrix. For an ordinary account both ids are the same. For a member,
`ownerId` is the person who invited them, so every existing `eq(table.userId,
userId)` query keeps working without a schema change. `requireUser` returns the
member's display identity with the owner's id; a route that needs the role reads
the workspace from the request context.

Rejected: copying rows on invite or adding `team_id` to every table. Both create
two sources of truth for the same document and make later ownership changes a
migration. Consequence: all team code must preserve the owner id when it writes.

### Visibility is one SQL condition, read from request-local storage

`app/lib/team/visibility.ts` gives list and detail queries the member condition:
an estimate is visible when its object is assigned or when
`created_by_user_id` names the member; an object and a client are visible
through an assigned object. The condition lives in AsyncLocalStorage, set by
the `_app` middleware, so an existing owner-scoped function gains one fragment
and no new parameter. Outside a request (unit tests, scripts) the store is empty
and the query keeps the owner view.

Rejected: passing a workspace parameter through every estimate, client, price
and payment function. It would be a mechanical edit of dozens of signatures and
would make a forgotten parameter silently owner-wide. Consequence: the request
middleware is mandatory for the narrowing; a direct domain call is owner-only.

### Roles are a fixed matrix, not data

`teamPermissions(role)` is compiled in. An estimator has estimates, price list,
clients and objects scoped to assignments; a foreman has the same without the
price list; neither has money or settings. Money intents on the estimate route
are refused, and the loader sends no cost, margin, payment, invoice or act
figures to a role without that capability.

Rejected: editable per-member permissions. The product wants three named roles,
and a matrix in code is testable, reviewable and impossible to misconfigure into
granting margin.

### The plan gate is a capability, the seat limit is the map's number

The feature is the `teamRoles` flag in the Entitlement map, true from «Бригада»
and above. `limits.users` counts the owner as a seat; a pending invitation
reserves one, and acceptance re-checks the limit. The owner is not a member row,
so removing or demoting the owner is not a supported transition rather than a
guarded one.

## Consequences

- Existing tests that call a domain function directly still see the owner view;
  integration tests wrap the call in `runWithWorkspace` to exercise a member.
- A member's new estimate is visible to them because creation records
  `created_by_user_id`; linking it to an assigned object shares it with the
  team.
- Removing a member deletes their object grants in the same transaction; the
  journal keeps the fact that access changed, without the person's address.
- A future feature that adds a table must decide whether it is owner-scoped and
  whether a member needs the same visibility fragment; the matrix is the place
  to name the rule.
