import { Outlet } from "react-router";

/**
 * The billing section layout. The page itself is the index child, so the
 * return page can sit at /billing/return without inheriting the offer.
 */
export default function BillingLayout() {
  return <Outlet />;
}
