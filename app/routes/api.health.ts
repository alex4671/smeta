/**
 * Readiness probe for hosting platforms and load balancers. This is a resource
 * route (no component), so the loader's response is sent as-is.
 *
 * It must fail while the database is unavailable: Docker Swarm only switches
 * traffic to the new container after this returns 2xx, and marks the container
 * unhealthy if the database cannot answer.
 */
import { sql } from "drizzle-orm";

import { billingSchedulerStatus } from "../lib/billing/scheduler.server";
import { db } from "../lib/db/db.server";
import { webhookSchedulerStatus } from "../lib/integrations/webhook-scheduler.server";
import { notificationSchedulerStatus } from "../lib/notifications/scheduler.server";
import { priceIndexSchedulerStatus } from "../lib/price-index/scheduler.server";

/**
 * The probe is read-only. Without this, React Router answers a POST with its
 * default 405 (no Allow header, dev stack). Keep the response a plain,
 * cache-free JSON envelope.
 */
export function action() {
  return Response.json(
    { status: "method_not_allowed" },
    {
      status: 405,
      headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
    },
  );
}
export function loader() {
  try {
    // Probe the schema, not just the connection: a reachable SQLite file that
    // has never been migrated cannot serve requests, and the container should
    // stay unhealthy until migrations have run.
    db.get(sql`select 1 from user limit 1`);
    return Response.json(
      // The billing and notification heartbeats ride along so monitoring can
      // alert on a clock that stopped ticking; they never decide readiness.
      {
        status: "ok",
        billing: billingSchedulerStatus(),
        notifications: notificationSchedulerStatus(),
        webhooks: webhookSchedulerStatus(),
        priceIndex: priceIndexSchedulerStatus(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
