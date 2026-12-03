import {
  Alert,
  Badge,
  Button,
  Container,
  Divider,
  Group,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_app.analytics";
import { canViewInternalAnalytics } from "../lib/analytics/access.server";
import {
  funnelStageLabel,
  loadAnalytics,
  type AnalyticsSnapshot,
} from "../lib/analytics/analytics.server";
import {
  formatDuration,
  formatPercentValue,
  formatShare,
  parseAnalyticsPeriod,
  periodLabel,
  type AnalyticsPeriod,
  type Ratio,
} from "../lib/analytics/metrics";
import { requireUser } from "../lib/auth/session.server";
import { formatRub } from "../lib/utils/money";

/**
 * The internal funnel dashboard.
 *
 * Access is the deployment allowlist, checked in the loader before any
 * aggregate is read. A signed-in account that is not an operator sees the same
 * 404 as a missing page, so the page does not advertise itself. The page never
 * reads another customer's estimate rows; it only receives counts and sums.
 */
export function meta() {
  return [
    { title: "Аналитика воронки – Смета" },
    {
      name: "description",
      content: "Внутренняя аналитика продуктовой воронки",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

function notFound(): never {
  throw new Response("Страница не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: { "X-Robots-Tag": "noindex, nofollow" },
  });
}

function ratioView(share: Ratio) {
  return {
    label: formatShare(share),
    detail:
      share.denominator === 0
        ? "Нет базы для расчёта"
        : share.numerator + " из " + share.denominator,
  };
}

function stageBar(count: number, max: number): number {
  if (max <= 0) return 0;

  return Math.max(0, Math.min(100, Math.round((count / max) * 100)));
}

function viewModel(snapshot: AnalyticsSnapshot) {
  const max = Math.max(...snapshot.funnel.map((stage) => stage.count), 0);

  return {
    period: snapshot.period,
    periodLabel: periodLabel(snapshot.period),
    funnel: snapshot.funnel.map((stage) => ({
      key: stage.key,
      label: funnelStageLabel(stage.key),
      count: stage.count,
      bar: stageBar(stage.count, max),
      fromPrevious: formatPercentValue(stage.fromPrevious),
      fromFirst: formatPercentValue(stage.fromFirst),
      hasPrevious: stage.fromPrevious !== null,
    })),
    activation: {
      users: snapshot.activation.timeToFirst.users,
      average: formatDuration(snapshot.activation.timeToFirst.averageMinutes),
      median: formatDuration(snapshot.activation.timeToFirst.medianMinutes),
      d7: ratioView(snapshot.activation.secondEstimate.d7),
      d30: ratioView(snapshot.activation.secondEstimate.d30),
    },
    quality: {
      shareLinks: ratioView(snapshot.quality.withShareLink),
      viewedToApproved: ratioView(snapshot.quality.viewedToApproved),
      approvedToPaid: ratioView(snapshot.quality.approvedToPaid),
      withAct: ratioView(snapshot.quality.withAct),
    },
    business: {
      freeToPaid: ratioView(snapshot.business.freeToPaid),
      churn: ratioView(snapshot.business.churn30),
      arpu:
        snapshot.business.arpuMinor === null
          ? "—"
          : formatRub(snapshot.business.arpuMinor),
      mrr: formatRub(snapshot.business.mrrMinor),
      activePaidUsers: snapshot.business.activePaidUsers,
      paidUsers: snapshot.business.paidUsers,
      registeredUsers: snapshot.business.registeredUsers,
    },
    totals: snapshot.totals,
    empty: snapshot.totals.users === 0 && snapshot.totals.estimates === 0,
    noEstimates: snapshot.totals.estimates === 0,
  };
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);

  if (!canViewInternalAnalytics(user)) notFound();

  const period = parseAnalyticsPeriod(
    new URL(request.url).searchParams.get("period"),
  );
  const snapshot = await loadAnalytics(period);

  return viewModel(snapshot);
}

function PeriodLink({
  active,
  period,
  label,
}: {
  active: AnalyticsPeriod;
  period: AnalyticsPeriod;
  label: string;
}) {
  return (
    <Button
      component={Link}
      to={period === "30d" ? "/analytics" : "/analytics?period=all"}
      variant={active === period ? "filled" : "default"}
      size="compact-sm"
    >
      {label}
    </Button>
  );
}

function Metric({
  label,
  value,
  detail,
  testId,
}: {
  label: string;
  value: string;
  detail?: string;
  testId?: string;
}) {
  return (
    <Stack gap={2} data-testid={testId}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
        {value}
      </Text>
      {detail ? (
        <Text size="xs" c="dimmed">
          {detail}
        </Text>
      ) : null}
    </Stack>
  );
}

export default function AnalyticsPage({ loaderData }: Route.ComponentProps) {
  return (
    <Container size="lg" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={4}>
            <Title order={1} size="h3">
              Аналитика воронки
            </Title>
            <Text c="dimmed">
              Серверные события без сторонних трекеров. Персональные данные в
              события не пишутся.
            </Text>
          </Stack>
          <Group gap="xs">
            <PeriodLink
              active={loaderData.period}
              period="30d"
              label="30 дней"
            />
            <PeriodLink
              active={loaderData.period}
              period="all"
              label="Всё время"
            />
          </Group>
        </Group>

        <Badge color="gray" variant="light" w="fit-content">
          {loaderData.periodLabel}
        </Badge>

        {loaderData.empty ? (
          <Alert
            color="gray"
            title="Пока нет данных"
            data-testid="analytics-empty"
          >
            В базе ещё нет ни аккаунтов, ни смет. Как только появятся первые
            события, воронка и метрики заполнятся сами.
          </Alert>
        ) : null}

        <Paper withBorder p="lg" radius="md">
          <Stack gap="md">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Stack gap={2}>
                <Title order={2} size="h4">
                  Воронка
                </Title>
                <Text size="sm" c="dimmed">
                  Уникальные сметы на каждом шаге. Повторное открытие или
                  повторная отправка не считаются дважды.
                </Text>
              </Stack>
              {loaderData.noEstimates ? (
                <Text size="sm" c="dimmed">
                  Смет за период ещё нет
                </Text>
              ) : null}
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 5 }} spacing="sm">
              {loaderData.funnel.map((stage) => (
                <Paper
                  key={stage.key}
                  withBorder
                  p="sm"
                  radius="sm"
                  data-testid={"analytics-stage-" + stage.key}
                >
                  <Stack gap={4}>
                    <Text size="xs" c="dimmed">
                      {stage.label}
                    </Text>
                    <Text
                      fw={700}
                      size="xl"
                      data-testid={"analytics-count-" + stage.key}
                    >
                      {stage.count}
                    </Text>
                    <Progress value={stage.bar} size="sm" />
                    <Text size="xs" c="dimmed">
                      {stage.hasPrevious
                        ? "из предыдущего: " + stage.fromPrevious
                        : "начало воронки"}
                    </Text>
                    <Text size="xs" c="dimmed">
                      из создания: {stage.fromFirst}
                    </Text>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>

            <Table withRowBorders={false} horizontalSpacing="sm">
              <Table.Tbody>
                {loaderData.funnel.slice(1).map((stage, index) => (
                  <Table.Tr key={stage.key}>
                    <Table.Td>
                      <Text size="sm">
                        {loaderData.funnel[index]?.label} → {stage.label}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="sm" fw={600}>
                        {stage.fromPrevious}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        </Paper>

        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <Paper withBorder p="lg" radius="md">
            <Stack gap="md">
              <Title order={2} size="h4">
                Скорость старта
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Metric
                  label="Медиана до первой сметы"
                  value={loaderData.activation.median}
                  detail={
                    loaderData.activation.users === 0
                      ? "Нет смет за период"
                      : "по " +
                        loaderData.activation.users +
                        " аккаунтам с первой сметой"
                  }
                  testId="analytics-first-estimate"
                />
                <Metric
                  label="Среднее до первой сметы"
                  value={loaderData.activation.average}
                  detail="от регистрации до первой сметы"
                />
              </SimpleGrid>
              <Divider />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Metric
                  label="Вторая смета за 7 дней"
                  value={loaderData.activation.d7.label}
                  detail={
                    loaderData.activation.d7.detail +
                    " (по всем аккаунтам, где прошло 7 дней)"
                  }
                  testId="analytics-d7"
                />
                <Metric
                  label="Вторая смета за 30 дней"
                  value={loaderData.activation.d30.label}
                  detail={
                    loaderData.activation.d30.detail +
                    " (по всем аккаунтам, где прошло 30 дней)"
                  }
                  testId="analytics-d30"
                />
              </SimpleGrid>
            </Stack>
          </Paper>

          <Paper withBorder p="lg" radius="md">
            <Stack gap="md">
              <Title order={2} size="h4">
                Качество смет
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <Metric
                  label="Сметы со ссылкой"
                  value={loaderData.quality.shareLinks.label}
                  detail={loaderData.quality.shareLinks.detail}
                  testId="analytics-share-links"
                />
                <Metric
                  label="Просмотр → согласование"
                  value={loaderData.quality.viewedToApproved.label}
                  detail={loaderData.quality.viewedToApproved.detail}
                  testId="analytics-view-approve"
                />
                <Metric
                  label="Согласование → оплата"
                  value={loaderData.quality.approvedToPaid.label}
                  detail={loaderData.quality.approvedToPaid.detail}
                  testId="analytics-approve-pay"
                />
                <Metric
                  label="Сметы с актом"
                  value={loaderData.quality.withAct.label}
                  detail={loaderData.quality.withAct.detail}
                  testId="analytics-with-act"
                />
              </SimpleGrid>
            </Stack>
          </Paper>
        </SimpleGrid>

        <Paper withBorder p="lg" radius="md">
          <Stack gap="md">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Stack gap={2}>
                <Title order={2} size="h4">
                  Деньги
                </Title>
                <Text size="sm" c="dimmed">
                  Подписки и оплаты заказов считаются по-разному: ARPU — по
                  активным подпискам, free → paid — по успешным списаниям.
                </Text>
              </Stack>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="lg">
              <Metric
                label="Free → paid"
                value={loaderData.business.freeToPaid.label}
                detail={loaderData.business.freeToPaid.detail}
                testId="analytics-free-paid"
              />
              <Metric
                label="Churn за 30 дней"
                value={loaderData.business.churn.label}
                detail={loaderData.business.churn.detail}
                testId="analytics-churn"
              />
              <Metric
                label="ARPU в месяц"
                value={loaderData.business.arpu}
                detail={
                  loaderData.business.activePaidUsers === 0
                    ? "Нет активных платных подписок"
                    : "MRR " +
                      loaderData.business.mrr +
                      " / " +
                      loaderData.business.activePaidUsers +
                      " подписок"
                }
                testId="analytics-arpu"
              />
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              Всего аккаунтов: {loaderData.business.registeredUsers}. С успешной
              оплатой: {loaderData.business.paidUsers}. Активных платных
              подписок: {loaderData.business.activePaidUsers}.
            </Text>
          </Stack>
        </Paper>

        <Paper withBorder p="lg" radius="md">
          <Stack gap="sm">
            <Title order={2} size="h4">
              Что именно считается
            </Title>
            <Text size="sm" c="dimmed">
              Создание — строка сметы; отправка — первая отправка; просмотр —
              первое открытие публичной ссылки; согласование — подтверждение
              заказчика; оплата — успешное поступление по смете. Вторая смета
              D7/D30 считается от первой сметы, а не от входа. Churn — доля
              платных подписок, у которых доступ закончился за последние 30
              дней, среди подписок, активных на начало окна. ARPU — MRR,
              приведённый к месяцу, делённый на активные платные подписки.
            </Text>
            <Text size="xs" c="dimmed">
              Если базы для процента нет, страница показывает «—», а не
              выдуманный ноль. События пишутся триггерами базы и не дублируются
              при повторах. Страница доступна только адресам из
              ANALYTICS_OWNER_EMAILS.
            </Text>
          </Stack>
        </Paper>
      </Stack>
    </Container>
  );
}
