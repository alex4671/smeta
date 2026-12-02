import { Outlet } from "react-router";

import type { Route } from "./+types/_auth";
import { AuthCard } from "../components/AuthCard";
import { requireGuest } from "../lib/auth/session.server";
import { isYandexEnabled } from "../lib/auth/yandex-config.server";

/**
 * Layout for the signed-out pages (`/login`, `/signup`). The leading
 * underscore makes the file a pathless route, so these pages are siblings of
 * the rest of the app instead of living under an `/auth` URL.
 *
 * Signed-in visitors have no business here: `requireGuest` sends them on to
 * the dashboard.
 */
export async function loader({ request }: Route.LoaderArgs) {
  await requireGuest(request);
  return { yandexEnabled: isYandexEnabled };
}

export function meta() {
  return [{ title: "Аккаунт – Starter" }];
}

export default function AuthLayout() {
  return (
    <AuthCard>
      <Outlet />
    </AuthCard>
  );
}
