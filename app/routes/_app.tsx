import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Container,
  Divider,
  Group,
  Paper,
  Scroller,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import IconCreditCard from "@tabler/icons-react/icons/IconCreditCard";
import IconLogout from "@tabler/icons-react/icons/IconLogout";
import IconSettings from "@tabler/icons-react/icons/IconSettings";
import IconSparkles from "@tabler/icons-react/icons/IconSparkles";
import IconUser from "@tabler/icons-react/icons/IconUser";
import { useEffect } from "react";
import { Form, Link, Outlet, useLocation, useNavigation } from "react-router";

import type { Route } from "./+types/_app";
import { SiteFooter } from "../components/SiteFooter";
import { requiredAuth, requireUser } from "../lib/auth/session.server";
import {
  requireWorkspace,
  workspaceSummary,
} from "../lib/team/workspace-context.server";
import { workspaceAuth } from "../lib/team/workspace.server";
import { ensureAuditScheduler } from "../lib/ai/audit-scheduler.server";
import { ensureEstimateImportScheduler } from "../lib/ai/estimate-import-scheduler.server";
import { ensureScheduleReminderScheduler } from "../lib/schedule/reminders.server";
import { ensureFloorPlanScheduler } from "../lib/floor-plan/floor-plan-scheduler.server";
import { ensureBillingScheduler } from "../lib/billing/scheduler.server";
import { ensureWebhookScheduler } from "../lib/integrations/webhook-scheduler.server";
import { ensureNotificationScheduler } from "../lib/notifications/scheduler.server";
import { ensurePriceImportScheduler } from "../lib/price-list/import-scheduler.server";
import { ensurePriceIndexScheduler } from "../lib/price-index/scheduler.server";
import { getErrorDetails } from "../lib/utils/errors";
import { isSubmittingTo } from "../lib/utils/forms";

/**
 * Authenticated application shell. Every route nested under `_app` inherits
 * this middleware, so the whole area is gated in one place. The loader turns
 * the request's session into the user that `useUser` exposes to the subtree.
 */
export const middleware: Route.MiddlewareFunction[] = [
  requiredAuth,
  workspaceAuth,
];

export function loader({ context }: Route.LoaderArgs) {
  // The first authenticated request starts the in-process billing clock. The
  // module-level latch makes every later call a no-op.
  ensureBillingScheduler();
  // The product outbox has its own clock, independent of billing.
  ensureNotificationScheduler();
  // Outbound webhooks have their own clock too.
  ensureWebhookScheduler();
  // The same lazy start for the import clock: a large price list is parsed and
  // written by the tick, never by the request that uploaded it.
  ensurePriceImportScheduler();
  // The public price index has its own clock; the lazy start keeps dev honest.
  ensurePriceIndexScheduler();
  // Uploaded audit documents have a 30-day retention; this clock enforces it.
  ensureAuditScheduler();
  // Floor plans are user data too: rows and files expire after 30 days.
  ensureFloorPlanScheduler();
  // Old-estimate imports keep only parsed rows, and those also expire.
  ensureEstimateImportScheduler();
  // Work-schedule reminders live in the product outbox; this clocks them.
  ensureScheduleReminderScheduler();

  return {
    ...requireUser(context),
    workspace: workspaceSummary(requireWorkspace(context)),
  };
}

/**
 * The signed-in shell: a small persistent header, so the price list is one
 * tap away from every page, and the page itself. The header is deliberately
 * thin and wraps nothing, so it stays usable on a 360 px screen.
 */
export default function AppLayout({ loaderData }: Route.ComponentProps) {
  const { workspace } = loaderData;
  const navigation = useNavigation();
  const { pathname } = useLocation();

  // The mobile header is a horizontal scroller. Keep the current section in
  // view and tell assistive tech which link is the current page.
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>(
      'nav[aria-label="Разделы"]',
    );
    let active: HTMLAnchorElement | null = null;

    for (const link of nav?.querySelectorAll<HTMLAnchorElement>("a[href]") ??
      []) {
      const href = new URL(link.href).pathname;
      const current =
        pathname === href || (href !== "/" && pathname.startsWith(href + "/"));

      if (current) {
        link.setAttribute("aria-current", "page");
        link.dataset.active = "true";
        active = link;
      } else {
        link.removeAttribute("aria-current");
        delete link.dataset.active;
      }
    }

    // Scroll only the horizontal scroller, never the page: a plain
    // scrollIntoView would also pull the window back to the header whenever
    // the header hydrates after a deep-linked visit.
    if (!active || !nav) return;

    let scroller: HTMLElement | null = nav;

    while (scroller && scroller.scrollWidth <= scroller.clientWidth) {
      scroller = scroller.parentElement;
    }

    if (!scroller) return;

    const box = scroller.getBoundingClientRect();
    const link = active.getBoundingClientRect();

    scroller.scrollLeft += link.left - box.left - (box.width - link.width) / 2;
  }, [pathname]);
  const isSigningOut = isSubmittingTo(navigation, "/api/logout");
  const canManageTeam = workspace.permissions.team;
  const canManageSettings = workspace.permissions.settings;
  const seesPriceList = workspace.permissions.priceList !== "none";

  return (
    <Stack gap={0} style={{ minHeight: "100vh" }}>
      <a className="skip-to-content" href="#main-content">
        Перейти к содержимому
      </a>
      <Box
        component="header"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
          background: "var(--mantine-color-body)",
        }}
      >
        <Container size="xl">
          <Group gap="md" wrap="wrap" py="xs">
            <Anchor
              component={Link}
              to="/dashboard"
              fw={700}
              style={{
                minHeight: 44,
                display: "flex",
                alignItems: "center",
              }}
              visibleFrom="sm"
            >
              Смета
            </Anchor>
            <Anchor
              component={Link}
              to="/dashboard"
              fw={700}
              style={{
                minHeight: 44,
                display: "flex",
                alignItems: "center",
              }}
              hiddenFrom="sm"
            >
              С
            </Anchor>
            <Divider orientation="vertical" size="md" />
            <Scroller style={{ flex: 1 }}>
              <Group
                component="nav"
                aria-label="Разделы"
                gap="md"
                wrap="nowrap"
              >
                <Anchor
                  component={Link}
                  to="/estimates"
                  fw={500}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  Сметы
                </Anchor>
                {canManageSettings ? (
                  <Anchor
                    component={Link}
                    to="/sales"
                    fw={500}
                    style={{
                      minHeight: 44,
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    Продажи
                  </Anchor>
                ) : null}
                <Anchor
                  component={Link}
                  to="/clients"
                  fw={500}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  Клиенты
                </Anchor>
                <Anchor
                  component={Link}
                  to="/objects"
                  fw={500}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  Объекты
                </Anchor>
                {seesPriceList ? (
                  <Anchor
                    component={Link}
                    to="/price-list"
                    fw={500}
                    style={{
                      minHeight: 44,
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    Прайс-лист
                  </Anchor>
                ) : null}
                <Anchor
                  component={Link}
                  to="/audit"
                  fw={500}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  Проверка
                </Anchor>
                {canManageTeam ? (
                  <>
                    <Anchor
                      component={Link}
                      to="/brigade"
                      fw={500}
                      style={{
                        minHeight: 44,
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      Страница
                    </Anchor>
                    <Anchor
                      component={Link}
                      to="/team"
                      fw={500}
                      style={{
                        minHeight: 44,
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      Команда
                    </Anchor>
                    <Anchor
                      component={Link}
                      to="/invite"
                      fw={500}
                      style={{
                        minHeight: 44,
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      Пригласить
                    </Anchor>
                  </>
                ) : (
                  <Text
                    size="xs"
                    c="dimmed"
                    data-testid="workspace-role"
                    style={{
                      minHeight: 44,
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    {workspace.roleLabel}
                  </Text>
                )}
                {canManageSettings ? (
                  <Anchor
                    component={Link}
                    to="/integrations"
                    fw={500}
                    style={{
                      minHeight: 44,
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    Интеграции
                  </Anchor>
                ) : null}
              </Group>
            </Scroller>
            <Group
              gap={2}
              wrap="nowrap"
              justify="flex-end"
              w={{ base: "100%", sm: "auto" }}
            >
              {canManageSettings ? (
                <>
                  <Tooltip label="Профиль исполнителя">
                    <ActionIcon
                      component={Link}
                      to="/profile"
                      aria-label="Профиль исполнителя"
                      variant="subtle"
                      size="lg"
                    >
                      <IconUser size={20} stroke={1.75} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label="Оплата">
                    <ActionIcon
                      component={Link}
                      to="/billing"
                      aria-label="Оплата"
                      variant="subtle"
                      size="lg"
                    >
                      <IconCreditCard size={20} stroke={1.75} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label="Тариф Про">
                    <ActionIcon
                      component={Link}
                      to="/pro"
                      aria-label="Тариф Про"
                      variant="subtle"
                      size="lg"
                    >
                      <IconSparkles size={20} stroke={1.75} />
                    </ActionIcon>
                  </Tooltip>
                </>
              ) : null}
              <Tooltip label="Настройки аккаунта">
                <ActionIcon
                  component={Link}
                  to="/account"
                  aria-label="Настройки аккаунта"
                  variant="subtle"
                  size="lg"
                >
                  <IconSettings size={20} stroke={1.75} />
                </ActionIcon>
              </Tooltip>
              {canManageSettings ? (
                <Divider orientation="vertical" my={8} />
              ) : null}
              <Form action="/api/logout" method="post">
                <Tooltip label="Выйти">
                  <ActionIcon
                    type="submit"
                    aria-label="Выйти"
                    variant="subtle"
                    color="red"
                    size="lg"
                    loading={isSigningOut}
                  >
                    <IconLogout size={20} stroke={1.75} />
                  </ActionIcon>
                </Tooltip>
              </Form>
            </Group>
          </Group>
        </Container>
      </Box>

      <Box component="main" id="main-content" style={{ flex: 1 }}>
        <Outlet />
      </Box>
      <SiteFooter />
    </Stack>
  );
}

/**
 * The authenticated area's own boundary. A failed loader or action keeps the
 * visitor inside the product: the 404 answers stay 404, and an unexpected
 * error offers the two ways out instead of a dead end. The details come from
 * the same translation the root boundary uses, so a production build never
 * shows a stack.
 */
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { message, details, stack } = getErrorDetails(error, {
    dev: import.meta.env.DEV,
  });

  return (
    <main id="main-content">
      <title>{message + " – Смета"}</title>
      <Container size="sm" py={{ base: "xl", sm: 80 }}>
        <Paper withBorder p="xl" radius="md">
          <Stack gap="md" align="flex-start">
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {message}
            </Title>
            <Text c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {details}
            </Text>
            <Text size="sm" c="dimmed">
              Вернитесь к списку смет и попробуйте ещё раз. Если ошибка
              повторяется, обновите страницу.
            </Text>
            <Group gap="sm" wrap="wrap">
              <Button component={Link} to="/estimates">
                К сметам
              </Button>
              <Button component={Link} to="/" variant="default">
                На главную
              </Button>
            </Group>
            {stack ? (
              <pre
                style={{
                  overflowX: "auto",
                  maxWidth: "100%",
                  fontSize: 12,
                }}
              >
                <code>{stack}</code>
              </pre>
            ) : null}
          </Stack>
        </Paper>
      </Container>
    </main>
  );
}
