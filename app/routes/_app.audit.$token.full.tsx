import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconSparkles from "@tabler/icons-react/icons/IconSparkles";
import { Fragment } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/_app.audit.$token.full";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import {
  getEstimateAuditByToken,
  getAiAuditQuota,
  readAuditReport,
  runAiAudit,
  summarizeAuditReport,
} from "../lib/ai/audit.server";
import type {
  AuditAssumption,
  AuditFact,
  AuditQuestion,
} from "../lib/ai/audit";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { allows } from "../lib/billing/entitlements";
import { requireUser } from "../lib/auth/session.server";
import {
  consumeAuditRateLimit,
  rateLimitMessage,
} from "../lib/auth/rate-limit.server";
import { isSameOriginRequest } from "../lib/security/same-origin.server";
import { formatRub } from "../lib/utils/money";

function notFound(): never {
  throw new Response("Проверка не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: { "X-Robots-Tag": "noindex, nofollow" },
  });
}

function tooManyRequests(seconds: number): never {
  throw new Response(
    rateLimitMessage({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: seconds,
    }),
    {
      status: 429,
      headers: {
        "X-Robots-Tag": "noindex, nofollow",
        "Retry-After": String(Math.max(1, seconds)),
      },
    },
  );
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: loaderData
        ? "Полный отчёт: " + loaderData.title + " – Смета"
        : "Полный отчёт проверки – Смета",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const SEVERITY_COLOR = {
  high: "red",
  medium: "orange",
  low: "gray",
} as const;

const SEVERITY_LABEL = {
  high: "важно",
  medium: "проверить",
  low: "мелочь",
} as const;

const SOURCE_LABEL = {
  price_list: "ваш прайс",
  region_index: "региональный индекс",
  heuristic: "эвристика",
  ai: "ИИ",
} as const;

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const limit = consumeAuditRateLimit("full", request, params.token);

  if (!limit.allowed) tooManyRequests(limit.retryAfterSeconds);

  const user = requireUser(context);
  const record = await getEstimateAuditByToken(params.token);

  if (!record) notFound();
  if (record.userId !== null && record.userId !== user.id) notFound();

  const report = readAuditReport(record);

  if (!report) notFound();

  const entitlements = await getEntitlements(user.id);
  const canView = allows(entitlements, "aiAuditReport");
  const quota = await getAiAuditQuota(user.id);
  const summary = summarizeAuditReport(report);

  return {
    token: params.token,
    title: record.title || "Проверка сметы",
    report: canView ? report : null,
    summary,
    generated: record.fullJson !== null,
    paywall: canView
      ? null
      : {
          tier: entitlements.tier,
        },
    quota,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);

  if (!isSameOriginRequest(request)) {
    return data({ error: "Запрос с другого сайта отклонён." }, { status: 403 });
  }

  const formData = await request.formData();

  if (formData.get("intent") !== "generate") {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const result = await runAiAudit(user.id, params.token);

  if (result.ok) throw redirect("/audit/" + params.token + "/full");

  if (result.reason === "not_found") notFound();

  return data(
    { error: result.message },
    { status: result.reason === "provider" ? 502 : 402 },
  );
}

function FactRow({ fact }: { fact: AuditFact }) {
  return (
    <Stack gap={4} data-testid="audit-fact">
      <Group gap="xs" wrap="wrap">
        <Badge color={SEVERITY_COLOR[fact.severity]} variant="light" size="sm">
          {SEVERITY_LABEL[fact.severity]}
        </Badge>
        <Text fw={600} size="sm" style={{ overflowWrap: "anywhere" }}>
          {fact.title}
        </Text>
        {fact.lineRefs.length > 0 ? (
          <Text size="xs" c="dimmed">
            строки: {fact.lineRefs.join(", ")}
          </Text>
        ) : null}
      </Group>
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {fact.detail}
      </Text>
    </Stack>
  );
}

function AssumptionRow({ assumption }: { assumption: AuditAssumption }) {
  return (
    <Stack gap={4} data-testid="audit-assumption">
      <Group gap="xs" wrap="wrap">
        <Badge
          color={SEVERITY_COLOR[assumption.severity]}
          variant="light"
          size="sm"
        >
          {SEVERITY_LABEL[assumption.severity]}
        </Badge>
        <Badge variant="outline" size="sm">
          {SOURCE_LABEL[assumption.source]}
        </Badge>
        <Text fw={600} size="sm" style={{ overflowWrap: "anywhere" }}>
          {assumption.title}
        </Text>
        {assumption.lineRefs.length > 0 ? (
          <Text size="xs" c="dimmed">
            строки: {assumption.lineRefs.join(", ")}
          </Text>
        ) : null}
      </Group>
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {assumption.detail}
      </Text>
      {assumption.evidence ? (
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {assumption.evidence.referenceLabel}:{" "}
          {formatRub(assumption.evidence.referenceMinor)} · разница{" "}
          {formatRub(Math.abs(assumption.evidence.differenceMinor))}
        </Text>
      ) : null}
    </Stack>
  );
}

function QuestionRow({ question }: { question: AuditQuestion }) {
  return (
    <List.Item>
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {question.text}
      </Text>
    </List.Item>
  );
}

export default function AuditFullReport({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting";
  const { token, title, report, summary, generated, paywall, quota } =
    loaderData;

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title={"Полный отчёт: " + title}
          description={
            summary.lineCount +
            " позиций · " +
            summary.factCount +
            " фактов · " +
            summary.assumptionCount +
            " предположений"
          }
          actions={
            <Button
              component={Link}
              to={"/audit/" + token}
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
            >
              К сводке
            </Button>
          }
        />

        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {paywall ? (
          <DataPanel
            title="Доступ к полному отчёту"
            data-testid="audit-paywall"
          >
            <Alert color="yellow" title="Полный отчёт — по подписке">
              На бесплатном тарифе остаётся сводка. Полный отчёт со всеми
              фактами, предположениями и вопросами входит в Старт, Про, Бригаду
              и Бизнес.
            </Alert>
            <Group gap="sm" wrap="wrap">
              <Button component={Link} to="/billing">
                Посмотреть тарифы
              </Button>
              <Button component={Link} to={"/audit/" + token} variant="default">
                Вернуться к сводке
              </Button>
            </Group>
          </DataPanel>
        ) : report ? (
          <>
            <DataPanel title="Сводка">
              <Stack gap="xs">
                <Text size="sm">
                  Сумма строк: <strong>{formatRub(summary.totalMinor)}</strong>
                  {summary.declaredTotalMinor !== null
                    ? " · заявленный итог: " +
                      formatRub(summary.declaredTotalMinor)
                    : ""}
                </Text>
                <Text size="xs" c="dimmed">
                  Полные проверки в этом месяце: {quota.used} из {quota.limit}.
                  Осталось: {quota.remaining}.
                </Text>
                <Text size="xs" c="dimmed">
                  Документ никуда не отправляется. Цены в отчёте взяты только из
                  вашего прайса и регионального индекса; предположения помечены.
                </Text>
              </Stack>
            </DataPanel>

            {!generated ? (
              <DataPanel title="Добавить вопросы ИИ">
                <Form method="post">
                  <input type="hidden" name="intent" value="generate" />
                  <Stack gap="sm">
                    <Text size="sm" c="dimmed">
                      ИИ посмотрит на состав работ и добавит возможные пропуски
                      и вопросы подрядчику. Цены он не называет: все суммы уже
                      посчитаны по вашему прайсу и региону.
                    </Text>
                    <Button
                      type="submit"
                      size="sm"
                      loading={submitting}
                      leftSection={<IconSparkles size={18} stroke={2} />}
                      w={{ base: "100%", sm: "auto" }}
                      data-testid="audit-generate"
                    >
                      Сформировать полный отчёт
                    </Button>
                    <Text size="xs" c="dimmed">
                      Один вызов расходует одну полную проверку из лимита
                      тарифа. Сводка и факты уже доступны без него.
                    </Text>
                  </Stack>
                </Form>
              </DataPanel>
            ) : (
              <Badge color="green" variant="light" w="fit-content">
                Полный отчёт сформирован
              </Badge>
            )}

            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
              <Paper withBorder p="sm" radius="md">
                <Text size="xs" c="dimmed">
                  Факты
                </Text>
                <Text fw={700} size="lg">
                  {summary.factCount}
                </Text>
              </Paper>
              <Paper withBorder p="sm" radius="md">
                <Text size="xs" c="dimmed">
                  Предположения
                </Text>
                <Text fw={700} size="lg">
                  {summary.assumptionCount}
                </Text>
              </Paper>
              <Paper withBorder p="sm" radius="md">
                <Text size="xs" c="dimmed">
                  Вопросы
                </Text>
                <Text fw={700} size="lg">
                  {summary.questionCount}
                </Text>
              </Paper>
              <Paper withBorder p="sm" radius="md">
                <Text size="xs" c="dimmed">
                  Дубли
                </Text>
                <Text fw={700} size="lg">
                  {summary.counts.duplicates}
                </Text>
              </Paper>
            </SimpleGrid>

            <DataPanel
              title="Факты"
              actions={<Badge variant="light">проверяемо по документу</Badge>}
            >
              {report.facts.length > 0 ? (
                <Stack gap="sm" data-testid="audit-facts">
                  {report.facts.map((fact, index) => (
                    <Fragment key={fact.id}>
                      {index === 0 ? null : <Divider />}
                      <FactRow fact={fact} />
                    </Fragment>
                  ))}
                </Stack>
              ) : (
                <Text size="sm">
                  Арифметика и дубли в порядке — ошибок не нашли.
                </Text>
              )}
            </DataPanel>

            <DataPanel
              title="Предположения"
              actions={
                <Badge color="yellow" variant="light">
                  ориентиры, требуют проверки
                </Badge>
              }
            >
              {report.assumptions.length > 0 ? (
                <Stack gap="sm" data-testid="audit-assumptions">
                  {report.assumptions.map((assumption, index) => (
                    <Fragment key={assumption.id}>
                      {index === 0 ? null : <Divider />}
                      <AssumptionRow assumption={assumption} />
                    </Fragment>
                  ))}
                </Stack>
              ) : (
                <Text size="sm">
                  Явных отклонений от прайса и региона не нашли. Проверьте
                  состав работ вручную.
                </Text>
              )}
            </DataPanel>

            <DataPanel title="Вопросы подрядчику">
              {report.questions.length > 0 ? (
                <List spacing={6} size="sm" data-testid="audit-questions">
                  {report.questions.map((question) => (
                    <QuestionRow key={question.id} question={question} />
                  ))}
                </List>
              ) : (
                <Text size="sm">Вопросов не возникло.</Text>
              )}
            </DataPanel>

            <Alert color="gray" title="Что это значит">
              Факты можно проверить по самому документу. Предположения — это
              ориентиры: ваш прайс, региональный индекс и типовой состав работ.
              Они не заменяют проверку специалистом и не являются обвинением
              подрядчика.
            </Alert>
          </>
        ) : null}
      </PageGrid>
    </PageShell>
  );
}
