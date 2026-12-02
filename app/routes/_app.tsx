import { Outlet } from "react-router";

import type { Route } from "./+types/_app";
import { requiredAuth, requireUser } from "../lib/auth/session.server";
import { ensureBillingScheduler } from "../lib/billing/scheduler.server";

/**
 * Authenticated application shell. Every route nested under `_app` inherits
 * this middleware, so the whole area is gated in one place. The loader turns
 * the request's session into the user that `useUser` exposes to the subtree.
 */
export const middleware: Route.MiddlewareFunction[] = [requiredAuth];

export function loader({ context }: Route.LoaderArgs) {
  // The first authenticated request starts the in-process billing clock. The
  // module-level latch makes every later call a no-op.
  ensureBillingScheduler();

  return requireUser(context);
}

export default function AppLayout() {
  return <Outlet />;
}
