import { Outlet } from "react-router";

import { AuthCard } from "../components/AuthCard";

/**
 * Layout for the account-recovery pages (`/forgot-password`,
 * `/reset-password`).
 *
 * Deliberately has no guest guard. A visitor who is still signed in on this
 * browser can forget the password too, and bouncing them to the dashboard
 * would silently drop the link they just followed from their inbox.
 */
export function meta() {
  return [{ title: "Восстановление аккаунта – Starter" }];
}

export default function RecoveryLayout() {
  return (
    <AuthCard>
      <Outlet />
    </AuthCard>
  );
}
