# Promo codes: operator path

There is no admin UI for promo codes and no public endpoint that lists them.
The only ways to create or switch one off are the script below and the SQL it
wraps. Both target the same SQLite file the app uses.

## Create a code

```bash
node scripts/promo-codes.mjs create --code WINTER20 --percent 20 --max-uses 100 --per-user 1 --ends 2027-01-31
node scripts/promo-codes.mjs create --code GIFT500 --fixed 500 --max-uses 10 --note "partner payouts"
node scripts/promo-codes.mjs list
node scripts/promo-codes.mjs deactivate --code WINTER20
```

- `--percent` is a whole percent from 1 to 99. `--fixed` is roubles and is
  stored in kopecks; set exactly one of them.
- `--max-uses` is optional: omit it for unlimited redemptions.
- `--per-user` defaults to 1.
- `--starts` / `--ends` are inclusive UTC dates; omit either for an open side.
- `--note` is internal and is never rendered to a payer.

The equivalent SQL, if you prefer a client:

```sql
insert into promo_code (
  id, code, kind, percent_off, amount_off_minor, max_uses, per_user_limit,
  starts_at, ends_at, active, note, created_at, updated_at
) values (
  lower(hex(randomblob(16))), 'WINTER20', 'percent', 20, null, 100, 1,
  null, strftime('%s', '2027-01-31') * 1000, 1, 'operator note',
  strftime('%s', 'now') * 1000, strftime('%s', 'now') * 1000
);
```

## Rules the checkout enforces

- The code is matched case-insensitively and stored upper case.
- The discount applies to the subscription price for the **first paid period
  only**. The Payment row, both Consents and the provider charge freeze the
  discounted amount; the Subscription keeps the catalogue plan, so every
  renewal after that charges the ordinary price.
- Percent discounts are rounded to the kopeck. A fixed discount is capped by
  the price.
- A code may not leave less than 1 ₽ to pay. A 100% code and a fixed discount
  equal to the price are refused, because a zero-amount charge cannot save a
  payment method and is not a sale.
- A limited code is reserved in the same transaction that writes the pending
  payment, so two checkouts cannot take the same last use. A reservation that
  is neither paid nor released stops counting after 24 hours; a superseded or
  declined attempt releases it immediately.
- `per_user_limit` counts applied uses plus live reservations for that account.
  A retried submit reuses its own reservation and is not refused by its own
  count.
- Nothing about a code is rendered on the landing page; the billing form only
  accepts a code the payer already has.

## Inspect redemptions

```sql
select p.code, r.status, r.amount_minor, r.discount_minor, r.created_at
from promo_redemption r
join promo_code p on p.id = r.promo_id
order by r.created_at desc
limit 50;
```

`reserved` is a live checkout, `applied` is a paid use, `released` is a dead
attempt that no longer counts.
