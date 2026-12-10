import { Container, Stack, Text, Title } from "@mantine/core";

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
import { getOnboardingStatus } from "~/lib/onboarding/onboarding.server";
import { withoutOnboardingStep } from "~/lib/onboarding/onboarding";
import { getMoneyOverview } from "~/lib/payments/payments.server";
import { formatRub } from "~/lib/utils/money";

export function meta() {
  return [
    { title: "Панель управления – Смета" },
    { name: "description", content: "Ваша панель управления" },
  ];
}

/**
 * The dashboard is a summary: money is gated by the workspace role, and the
 * verification phase is decided on the server so the notice matches the
 * account page.
 */
export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const workspace = workspaceFor(context, user.id);
  const canViewMoney = workspace.permissions.money;
  const canUsePriceList = workspace.permissions.priceList !== "none";
  const [onboardingStatus, money] = await Promise.all([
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
  const onboarding = canUsePriceList
    ? onboardingStatus
    : withoutOnboardingStep(onboardingStatus, "price-list");

  return {
    canViewMoney,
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

  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Stack gap={2}>
          <Title order={1} size="h3">
            Добро пожаловать, {user.name || "Аноним"}
          </Title>
          <Text c="dimmed">{user.email}</Text>
        </Stack>

        {loaderData.verification !== "verified" ? (
          <Notification
            type="warning"
            title="Почта не подтверждена"
            message="Подтвердите адрес электронной почты, чтобы сохранить возможность восстановления аккаунта."
            link={{ to: "/account", label: "Подтвердить почту" }}
          />
        ) : null}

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
