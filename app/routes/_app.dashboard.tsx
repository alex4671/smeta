import { Button, Container, Paper, Stack, Text, Title } from "@mantine/core";
import { Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/_app.dashboard";
import { Notification } from "~/components/Notification";
import { DemoResumeCard } from "~/components/onboarding/DemoResumeCard";
import { OnboardingChecklist } from "~/components/onboarding/OnboardingChecklist";
import { MoneyOverview } from "~/components/payments/MoneyOverview";
import { TemplateStartCards } from "~/components/onboarding/TemplateStartCards";
import { useUser } from "~/hooks/useUser";
import { requireUser } from "~/lib/auth/session.server";
import { workspaceFor } from "~/lib/team/workspace-context.server";
import { accountVerificationPhase } from "~/lib/auth/verification-phase";
import { emailVerificationRequired } from "~/lib/auth/verification-policy.server";
import { getEntitlements } from "~/lib/billing/entitlement.server";
import { getOnboardingStatus } from "~/lib/onboarding/onboarding.server";
import { getMoneyOverview } from "~/lib/payments/payments.server";
import { formatRub } from "~/lib/utils/money";
import { isSubmittingTo } from "~/lib/utils/forms";

export function meta() {
  return [
    { title: "Панель управления – Смета" },
    { name: "description", content: "Ваша панель управления" },
  ];
}

/**
 * Entitlement is decided on the server, so the Pro link is rendered only when
 * the user is actually entitled. A free user gets the upgrade call to action
 * instead.
 */
export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const workspace = workspaceFor(context, user.id);
  const canViewMoney = workspace.permissions.money;
  const canManageSettings = workspace.permissions.settings;
  const [entitlements, onboarding, money] = await Promise.all([
    getEntitlements(user.id),
    getOnboardingStatus(user.id),
    canViewMoney
      ? getMoneyOverview(user.id)
      : Promise.resolve({
          totals: {
            estimateCount: 0,
            receivedMinor: 0,
            expectedMinor: 0,
            overdueMinor: 0,
            remainingDebtMinor: 0,
            overpaymentMinor: 0,
          },
          groups: [],
        }),
  ]);

  return {
    canViewMoney,
    canManageSettings,
    pro: entitlements.features.proWorkspace,
    onboarding,
    money: {
      receivedLabel: formatRub(money.totals.receivedMinor),
      expectedLabel: formatRub(money.totals.expectedMinor),
      overdueLabel: formatRub(money.totals.overdueMinor),
      debtLabel: formatRub(money.totals.remainingDebtMinor),
      groups: money.groups.map((group) => ({
        id: group.objectId ?? "none",
        name: group.objectName,
        estimateCount: group.estimateCount,
        receivedLabel: formatRub(group.receivedMinor),
        expectedLabel: formatRub(group.expectedMinor),
        overdueLabel: formatRub(group.overdueMinor),
        debtLabel: formatRub(group.remainingDebtMinor),
      })),
    },
    verification: accountVerificationPhase(user, {
      verificationRequired: emailVerificationRequired,
    }),
  };
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const user = useUser();
  const navigation = useNavigation();
  const isSigningOut = isSubmittingTo(navigation, "/api/logout");

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Paper p="xl" radius="md" w={420} maw="100%">
          <Stack gap="md">
            <Stack gap={4}>
              <Title order={1} size="h3">
                Добро пожаловать, {user.name || "Аноним"}
              </Title>
              <Text c="dimmed">Вы вошли в панель управления.</Text>
            </Stack>

            {loaderData.verification !== "verified" ? (
              <Notification
                type="warning"
                title="Почта не подтверждена"
                message="Подтвердите адрес электронной почты, чтобы сохранить возможность восстановления аккаунта."
                link={{ to: "/account", label: "Подтвердить почту" }}
              />
            ) : null}

            <Stack gap={2}>
              <Text size="sm" c="dimmed">
                Электронная почта
              </Text>
              <Text fw={500}>{user.email}</Text>
            </Stack>

            <Stack gap="sm">
              <Button component={Link} to="/estimates" fullWidth>
                Сметы
              </Button>
              {loaderData.canManageSettings ? (
                <>
                  <Button
                    component={Link}
                    to="/profile"
                    variant="default"
                    fullWidth
                  >
                    Профиль исполнителя
                  </Button>
                  <Button
                    component={Link}
                    to="/billing"
                    variant="default"
                    fullWidth
                  >
                    Оплата
                  </Button>
                  {loaderData.pro ? (
                    <Button
                      component={Link}
                      to="/pro"
                      variant="light"
                      fullWidth
                    >
                      Рабочее пространство Про
                    </Button>
                  ) : (
                    <Button component={Link} to="/billing" fullWidth>
                      Перейти на Про
                    </Button>
                  )}
                  <Button
                    component={Link}
                    to="/account"
                    variant="default"
                    fullWidth
                  >
                    Настройки аккаунта
                  </Button>
                </>
              ) : null}
              <Form action="/api/logout" method="post">
                <Button
                  type="submit"
                  variant="light"
                  color="red"
                  fullWidth
                  loading={isSigningOut}
                >
                  Выйти
                </Button>
              </Form>
            </Stack>
          </Stack>
        </Paper>

        {loaderData.canViewMoney ? (
          <MoneyOverview money={loaderData.money} />
        ) : null}

        <OnboardingChecklist status={loaderData.onboarding} />

        <DemoResumeCard />

        {loaderData.onboarding.hasEstimates ? null : (
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h4">
                Начните с шаблона
              </Title>
              <Text size="sm" c="dimmed">
                Шаблон создаст разделы и примерные цены — их можно сразу
                поправить под свой объект.
              </Text>
            </Stack>
            <TemplateStartCards />
          </Stack>
        )}
      </Stack>
    </Container>
  );
}
