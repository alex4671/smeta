import { Badge, Button, Divider, Menu } from "@mantine/core";
import { Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/_app.dashboard";
import { Notification } from "~/components/Notification";
import { DataPanel } from "~/components/layout/DataPanel";
import { PageGrid } from "~/components/layout/PageGrid";
import { PageShell } from "~/components/layout/PageShell";
import { PageTabs, usePageTabs } from "~/components/layout/PageTabs";
import {
  SidebarActionRow,
  SidebarActions,
  SidebarOverflow,
  SidebarPanel,
  SidebarStats,
  SidebarTitleBlock,
  type SidebarStat,
} from "~/components/layout/SidebarPanel";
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
import { submissionPhase } from "~/lib/utils/forms";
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

const DASHBOARD_TABS = [
  { key: "start", label: "Старт" },
  { key: "overview", label: "Обзор" },
] as const;

type DashboardTab = (typeof DASHBOARD_TABS)[number]["key"];

/**
 * The dashboard has two concerns for a new account: the way in (templates)
 * and the overview (money). Tabs split them until the first estimate exists;
 * from then on the overview is the only view, exactly as before, when the
 * templates used to disappear from the page. The tab is URL state, so a
 * reload and a link land on the same block.
 */
export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const user = useUser();
  const navigation = useNavigation();
  const { canViewMoney, money, onboarding, verification } = loaderData;
  const hasEstimates = onboarding.hasEstimates;
  const { tab, selectTab } = usePageTabs({
    tabs: DASHBOARD_TABS,
    defaultTab: hasEstimates ? "overview" : "start",
  });
  // A returning account keeps the overview whatever the URL says: the
  // templates tab no longer exists there.
  const activeTab: DashboardTab = hasEstimates ? "overview" : (tab ?? "start");
  const creating =
    submissionPhase(navigation, { path: "/estimates", intent: "create" })
      .phase === "submitting";
  const stats: SidebarStat[] = [
    ...(onboarding.complete
      ? []
      : [
          {
            label: "Первый запуск",
            value: onboarding.completed + " из " + onboarding.total,
          },
        ]),
    ...(canViewMoney
      ? [
          { label: "Получено", value: money.receivedLabel },
          { label: "Ожидается", value: money.expectedLabel },
          { label: "Просрочено", value: money.overdueLabel },
          { label: "Остаток долга", value: money.debtLabel },
        ]
      : []),
  ];

  return (
    <PageShell>
      <PageGrid
        sidebar={
          <SidebarPanel>
            <SidebarTitleBlock
              title={"Добро пожаловать, " + (user.name || "Аноним")}
              badges={
                <Badge variant="light" color="gray">
                  {user.workspace.roleLabel}
                </Badge>
              }
              meta={user.email}
            />

            {stats.length > 0 ? (
              <>
                <Divider />
                <SidebarStats items={stats} />
              </>
            ) : null}

            <Divider />

            <SidebarActions>
              {/* `?index` targets the index action; a bare /estimates is the layout route with no action. */}
              <Form method="post" action="/estimates?index">
                <input type="hidden" name="intent" value="create" />
                <Button type="submit" size="sm" fullWidth loading={creating}>
                  Создать смету
                </Button>
              </Form>
              <SidebarActionRow>
                <Button
                  component={Link}
                  to="/estimates"
                  size="xs"
                  variant="default"
                >
                  К сметам
                </Button>
                <SidebarOverflow label="Другие действия">
                  <Menu.Item component={Link} to="/estimates/new">
                    Создать из шаблона
                  </Menu.Item>
                  <Menu.Item component={Link} to="/estimates/ai">
                    Собрать смету с ИИ
                  </Menu.Item>
                  <Menu.Item component={Link} to="/estimates/import">
                    Импорт старой сметы
                  </Menu.Item>
                  <Menu.Item component={Link} to="/floor-plans">
                    Планировка по фото
                  </Menu.Item>
                  <Menu.Item component={Link} to="/audit">
                    Проверить смету
                  </Menu.Item>
                </SidebarOverflow>
              </SidebarActionRow>
            </SidebarActions>

            {hasEstimates ? null : (
              <>
                <Divider />
                <PageTabs
                  tabs={DASHBOARD_TABS}
                  active={activeTab}
                  onSelect={selectTab}
                  label="Разделы панели"
                />
              </>
            )}
          </SidebarPanel>
        }
      >
        {verification !== "verified" ? (
          <Notification
            type="warning"
            title="Почта не подтверждена"
            message="Подтвердите адрес электронной почты, чтобы сохранить возможность восстановления аккаунта."
            link={{ to: "/account", label: "Подтвердить почту" }}
          />
        ) : null}

        <DemoResumeCard />

        <OnboardingChecklist status={onboarding} />

        {activeTab === "start" ? (
          <DataPanel
            title="Начните с шаблона"
            description="Шаблон создаст разделы и примерные цены — их можно сразу поправить под свой объект."
          >
            <TemplateStartCards />
          </DataPanel>
        ) : canViewMoney ? (
          <MoneyOverview money={money} />
        ) : null}
      </PageGrid>
    </PageShell>
  );
}
