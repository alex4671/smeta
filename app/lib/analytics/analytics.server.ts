import { sql } from "drizzle-orm";

import { db } from "../db/db.server";
import {
  arpuMinor,
  churnRate,
  DAY_MS,
  periodWindow,
  ratio,
  type AnalyticsPeriod,
  type Ratio,
} from "./metrics";
import {
  FUNNEL_EVENTS,
  type FunnelEvent,
  type ProductEventName,
} from "./product-event";

/**
 * SQL aggregates for the internal funnel dashboard.
 *
 * Every count is grouped or summed in SQLite; the module never loads estimate,
 * payment or user rows into memory just to divide two numbers. The pure
 * formulas in metrics.ts own the edges (zero denominator, windows, churn), so
 * the page can show an em dash instead of a fabricated 0%.
 *
 * The period filter applies to when the step happened, not to when the row was
 * edited. "All time" passes null and drops the clause.
 */

export type FunnelStage = {
  key: FunnelEvent;
  count: number;
  /** Conversion from the previous stage; null on the first stage or no base. */
  fromPrevious: number | null;
  /** Conversion from the first stage; the fifth number is the whole funnel. */
  fromFirst: number | null;
};

export type TimeToFirstEstimate = {
  users: number;
  averageMinutes: number | null;
  medianMinutes: number | null;
};

export type ActivationRates = {
  timeToFirst: TimeToFirstEstimate;
  secondEstimate: {
    d7: Ratio;
    d30: Ratio;
  };
};

export type EstimateQuality = {
  withShareLink: Ratio;
  viewedToApproved: Ratio;
  approvedToPaid: Ratio;
  withAct: Ratio;
};

export type BusinessMetrics = {
  freeToPaid: Ratio;
  /** Trailing 30 days, independent of the selected period. */
  churn30: Ratio;
  arpuMinor: number | null;
  mrrMinor: number;
  activePaidUsers: number;
  registeredUsers: number;
  paidUsers: number;
};

export type AnalyticsSnapshot = {
  period: AnalyticsPeriod;
  window: { start: Date | null; end: Date };
  funnel: FunnelStage[];
  activation: ActivationRates;
  quality: EstimateQuality;
  business: BusinessMetrics;
  totals: {
    users: number;
    estimates: number;
    payments: number;
    acts: number;
  };
};

function numberOrZero(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function sinceClause(column: string, since: Date | null) {
  if (!since) return sql``;

  return sql`and ${sql.raw(column)} >= ${since.getTime()}`;
}

async function funnelCounts(since: Date | null): Promise<Map<string, number>> {
  const rows = await db.all<{ name: ProductEventName; value: number }>(sql`
    select name, count(distinct estimate_id) as value
    from product_event
    where estimate_id is not null
      ${sinceClause("occurred_at", since)}
    group by name
  `);

  return new Map(rows.map((row) => [row.name, row.value]));
}

function buildFunnel(counts: Map<string, number>): FunnelStage[] {
  const created = counts.get("estimate.created") ?? 0;

  return FUNNEL_EVENTS.map((key, index) => {
    const count = counts.get(key) ?? 0;
    const previous =
      index === 0 ? null : (counts.get(FUNNEL_EVENTS[index - 1]!) ?? 0);

    return {
      key,
      count,
      fromPrevious:
        previous === null || previous === 0
          ? null
          : ratio(count, previous).value,
      fromFirst:
        index === 0 || created === 0 ? null : ratio(count, created).value,
    };
  });
}

async function timeToFirstEstimate(
  since: Date | null,
): Promise<TimeToFirstEstimate> {
  const summary = await db.get<{
    users: number;
    average_minutes: number | null;
  }>(sql`
    with first_estimate as (
      select user_id, min(created_at) as first_at
      from estimate
      group by user_id
    ),
    durations as (
      select (f.first_at - u.created_at) / 60000.0 as minutes
      from first_estimate f
      join user u on u.id = f.user_id
      where 1 = 1
        ${since ? sql`and f.first_at >= ${since.getTime()}` : sql``}
    )
    select count(*) as users, avg(minutes) as average_minutes
    from durations
  `);

  const users = numberOrZero(summary?.users);

  if (users === 0) {
    return { users: 0, averageMinutes: null, medianMinutes: null };
  }

  const medianRow = await db.get<{ median_minutes: number | null }>(sql`
    with first_estimate as (
      select user_id, min(created_at) as first_at
      from estimate
      group by user_id
    ),
    durations as (
      select (f.first_at - u.created_at) / 60000.0 as minutes
      from first_estimate f
      join user u on u.id = f.user_id
      where 1 = 1
        ${since ? sql`and f.first_at >= ${since.getTime()}` : sql``}
    ),
    middle as (
      select minutes
      from durations
      order by minutes
      limit 2 - ((select count(*) from durations) % 2)
      offset (select (count(*) - 1) / 2 from durations)
    )
    select avg(minutes) as median_minutes
    from middle
  `);

  return {
    users,
    averageMinutes:
      summary?.average_minutes === null ||
      summary?.average_minutes === undefined
        ? null
        : Math.round(summary.average_minutes),
    medianMinutes:
      medianRow?.median_minutes === null ||
      medianRow?.median_minutes === undefined
        ? null
        : Math.round(medianRow.median_minutes),
  };
}

async function secondEstimateRates(
  now: Date,
): Promise<{ d7: Ratio; d30: Ratio }> {
  const sevenDaysAgo = now.getTime() - 7 * DAY_MS;
  const thirtyDaysAgo = now.getTime() - 30 * DAY_MS;

  const row = await db.get<{
    eligible7: number | null;
    within7: number | null;
    eligible30: number | null;
    within30: number | null;
  }>(sql`
    with first_estimate as (
      select user_id, min(created_at) as first_at
      from estimate
      group by user_id
    ),
    second_estimate as (
      select e.user_id, min(e.created_at) as second_at
      from estimate e
      join first_estimate f on f.user_id = e.user_id
      where e.created_at > f.first_at
      group by e.user_id
    )
    select
      sum(case when f.first_at <= ${sevenDaysAgo} then 1 else 0 end)
        as eligible7,
      sum(case
        when f.first_at <= ${sevenDaysAgo}
          and s.second_at is not null
          and s.second_at - f.first_at <= ${7 * DAY_MS}
        then 1 else 0 end) as within7,
      sum(case when f.first_at <= ${thirtyDaysAgo} then 1 else 0 end)
        as eligible30,
      sum(case
        when f.first_at <= ${thirtyDaysAgo}
          and s.second_at is not null
          and s.second_at - f.first_at <= ${30 * DAY_MS}
        then 1 else 0 end) as within30
    from first_estimate f
    left join second_estimate s on s.user_id = f.user_id
  `);

  return {
    d7: ratio(numberOrZero(row?.within7), numberOrZero(row?.eligible7)),
    d30: ratio(numberOrZero(row?.within30), numberOrZero(row?.eligible30)),
  };
}

async function estimateQuality(since: Date | null): Promise<EstimateQuality> {
  const share = await db.get<{
    estimates: number;
    with_link: number | null;
  }>(sql`
    select
      count(*) as estimates,
      sum(case when exists (
        select 1 from share_link s where s.estimate_id = e.id
      ) then 1 else 0 end) as with_link
    from estimate e
    where 1 = 1
      ${sinceClause("e.created_at", since)}
  `);

  const view = await db.get<{
    viewed: number;
    approved: number | null;
  }>(sql`
    with views as (
      select estimate_id, min(occurred_at) as at
      from product_event
      where name = 'estimate.viewed' and estimate_id is not null
      group by estimate_id
    ),
    approvals as (
      select estimate_id, min(occurred_at) as at
      from product_event
      where name = 'estimate.approved' and estimate_id is not null
      group by estimate_id
    )
    select
      count(*) as viewed,
      sum(case when a.at is not null and a.at >= v.at then 1 else 0 end)
        as approved
    from views v
    left join approvals a on a.estimate_id = v.estimate_id
    where 1 = 1
      ${since ? sql`and v.at >= ${since.getTime()}` : sql``}
  `);

  const approval = await db.get<{
    approved: number;
    paid: number | null;
  }>(sql`
    with approvals as (
      select estimate_id, min(occurred_at) as at
      from product_event
      where name = 'estimate.approved' and estimate_id is not null
      group by estimate_id
    ),
    payments as (
      select estimate_id, min(occurred_at) as at
      from product_event
      where name = 'estimate.payment_received' and estimate_id is not null
      group by estimate_id
    )
    select
      count(*) as approved,
      sum(case when p.at is not null and p.at >= a.at then 1 else 0 end)
        as paid
    from approvals a
    left join payments p on p.estimate_id = a.estimate_id
    where 1 = 1
      ${since ? sql`and a.at >= ${since.getTime()}` : sql``}
  `);

  const acts = await db.get<{
    estimates: number;
    with_act: number | null;
  }>(sql`
    select
      count(*) as estimates,
      sum(case when exists (
        select 1 from estimate_act a where a.estimate_id = e.id
      ) then 1 else 0 end) as with_act
    from estimate e
    where 1 = 1
      ${sinceClause("e.created_at", since)}
  `);

  return {
    withShareLink: ratio(
      numberOrZero(share?.with_link),
      numberOrZero(share?.estimates),
    ),
    viewedToApproved: ratio(
      numberOrZero(view?.approved),
      numberOrZero(view?.viewed),
    ),
    approvedToPaid: ratio(
      numberOrZero(approval?.paid),
      numberOrZero(approval?.approved),
    ),
    withAct: ratio(numberOrZero(acts?.with_act), numberOrZero(acts?.estimates)),
  };
}

async function businessMetrics(now: Date): Promise<BusinessMetrics> {
  const users = await db.get<{ registered: number; paid: number | null }>(sql`
    select
      (select count(*) from user) as registered,
      (select count(distinct user_id) from payment
        where status = 'succeeded' and is_test = 0) as paid
  `);

  const active = await db.get<{
    paying_users: number;
    mrr_minor: number | null;
  }>(sql`
    select
      count(*) as paying_users,
      sum(round(amount_minor * 1.0 / interval_months)) as mrr_minor
    from subscription
    where status = 'active' and amount_minor > 0 and is_test = 0
  `);

  const start = now.getTime() - 30 * DAY_MS;
  const churn = await db.get<{
    active_at_start: number;
    churned: number | null;
  }>(sql`
    with paid as (
      select *
      from subscription
      where amount_minor > 0
        and is_test = 0
        and status <> 'incomplete'
        and created_at < ${start}
        and (canceled_at is null or canceled_at >= ${start})
        and (current_period_end is null or current_period_end >= ${start})
    )
    select
      count(*) as active_at_start,
      sum(case when
        (canceled_at is not null
          and canceled_at >= ${start} and canceled_at <= ${now.getTime()})
        or (current_period_end is not null
          and current_period_end >= ${start}
          and current_period_end <= ${now.getTime()}
          and (cancel_at_period_end = 1
            or status in ('canceled', 'suspended', 'rebind_required', 'past_due')))
        then 1 else 0 end) as churned
    from paid
  `);

  const payingUsers = numberOrZero(active?.paying_users);
  const mrrMinor = numberOrZero(active?.mrr_minor);

  return {
    freeToPaid: ratio(
      numberOrZero(users?.paid),
      numberOrZero(users?.registered),
    ),
    churn30: churnRate(
      numberOrZero(churn?.active_at_start),
      numberOrZero(churn?.churned),
    ),
    arpuMinor: arpuMinor(mrrMinor, payingUsers),
    mrrMinor,
    activePaidUsers: payingUsers,
    registeredUsers: numberOrZero(users?.registered),
    paidUsers: numberOrZero(users?.paid),
  };
}

async function totals(since: Date | null) {
  const row = await db.get<{
    users: number;
    estimates: number;
    payments: number;
    acts: number;
  }>(sql`
    select
      (select count(*) from user) as users,
      (select count(*) from estimate e where 1 = 1
        ${sinceClause("e.created_at", since)}) as estimates,
      (select count(*) from estimate_payment p where p.status = 'succeeded'
        ${sinceClause("p.paid_at", since)}) as payments,
      (select count(*) from estimate_act a where 1 = 1
        ${sinceClause("a.created_at", since)}) as acts
  `);

  return {
    users: numberOrZero(row?.users),
    estimates: numberOrZero(row?.estimates),
    payments: numberOrZero(row?.payments),
    acts: numberOrZero(row?.acts),
  };
}

/** One page load, one set of aggregate queries. */
export async function loadAnalytics(
  period: AnalyticsPeriod,
  now: Date = new Date(),
): Promise<AnalyticsSnapshot> {
  const window = periodWindow(period, now);
  const since = window.start;

  const [counts, time, second, quality, business, totalsRow] =
    await Promise.all([
      funnelCounts(since),
      timeToFirstEstimate(since),
      // D7/D30 are cohort metrics; filtering by the page period would leave
      // no mature D30 cohort at all in a 30-day window.
      secondEstimateRates(now),
      estimateQuality(since),
      businessMetrics(now),
      totals(since),
    ]);

  return {
    period,
    window,
    funnel: buildFunnel(counts),
    activation: {
      timeToFirst: time,
      secondEstimate: second,
    },
    quality,
    business,
    totals: totalsRow,
  };
}

/** Exported for the page and for tests that want to name the stage order. */
export function funnelStageLabel(key: FunnelEvent): string {
  switch (key) {
    case "estimate.created":
      return "Создание";
    case "estimate.sent":
      return "Отправка";
    case "estimate.viewed":
      return "Просмотр";
    case "estimate.approved":
      return "Согласование";
    case "estimate.payment_received":
      return "Оплата";
  }
}
