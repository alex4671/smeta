# Referrals: rules and evidence

Every account owns one stable code, generated on first visit to `/invite`.
The shareable link is `/signup?ref=<CODE>`; the signup route writes a pending
row with the referee's address and user agent.

## When a reward is earned

Only after the referee's **first successful subscription payment**. A signup
alone earns nothing. The reward is **30 bonus days** on the referrer's paid
period: the subscription's `current_period_end` is moved forward by 30 days, so
the referrer keeps access longer and no money or refund row is created.

If the referrer has no paid period at that moment (free account), the referral
stays `qualified` and the days are added after the referrer's own next
successful checkout.

## Abuse rules

| rule                     | evidence                                                              | outcome                                  |
| ------------------------ | --------------------------------------------------------------------- | ---------------------------------------- |
| One referral per account | unique `referral.referee_user_id`                                     | second link is ignored                   |
| No self-referral         | referrer id equals referee id                                         | `rejected`, reason `self_referral`       |
| No shared card           | referee's provider payment method equals the referrer's stored method | `rejected`, reason `same_payment_method` |
| No farming               | more than 5 rewards for one referrer in 30 days                       | `rejected`, reason `reward_limit`        |

The row keeps `signup_ip`, `signup_user_agent`, `qualifying_payment_id`,
`qualifying_payment_method_id`, `reward_days`, `rewarded_at`,
`reward_subscription_id` and `rejection_reason`, so a support decision can be
reconstructed without logs.

A rejected row is terminal for that referee. The referral code itself is never
exposed by a public API: only the account owner sees their link on `/invite`.

## Inspection

```sql
select status, count(*) from referral group by status;
select referrer_user_id, count(*)
from referral
where status = 'rewarded' and rewarded_at > (strftime('%s','now') - 30*86400)*1000
group by referrer_user_id
having count(*) >= 5;
```
