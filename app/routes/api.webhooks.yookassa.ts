import type { Route } from "./+types/api.webhooks.yookassa";
import { handleYooKassaWebhook } from "../lib/billing/webhooks.server";

/**
 * Provider notification endpoint. This is a resource route: no component, and
 * the handler's response is sent as-is.
 *
 * The handler itself answers a non-POST with 405 and an Allow header, so GET
 * (and a method the router routes to the action) never reaches the work.
 */
export function loader({ request }: Route.LoaderArgs) {
  return handleYooKassaWebhook(request);
}

export function action({ request }: Route.ActionArgs) {
  return handleYooKassaWebhook(request);
}
