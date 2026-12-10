import {
  Alert,
  Badge,
  Button,
  Container,
  Divider,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconLock from "@tabler/icons-react/icons/IconLock";
import { Link } from "react-router";

import type { Route } from "./+types/audit.$token";
import { ensureAuditScheduler } from "../lib/ai/audit-scheduler.server";
import { MarketingShell } from "../components/marketing/MarketingShell";
import classes from "../components/marketing/MarketingPage.module.css";
import {
  readAuditSummaryReport,
  getEstimateAuditByToken,
  summarizeAuditReport,
} from "../lib/ai/audit.server";
import type {
  AuditAssumption,
  AuditFact,
  AuditQuestion,
} from "../lib/ai/audit";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { allows } from "../lib/billing/entitlements";
import {
  consumeAuditRateLimit,
  rateLimitMessage,
} from "../lib/auth/rate-limit.server";
import { optionalSession } from "../lib/auth/session.server";
import { formatRub } from "../lib/utils/money";

const NOINDEX = { "X-Robots-Tag": "noindex, nofollow" } as const;

/** A private analysis of someone's prices must not be cached by a proxy. */
export function headers() {
  return { ...NOINDEX, "Cache-Control": "no-store" };
}

function notFound(): never {
  throw new Response("Проверка не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: NOINDEX,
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
      headers: { ...NOINDEX, "Retry-After": String(Math.max(1, seconds)) },
    },
  );
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) {
    return [
      { title: "Проверка сметы – Смета" },
      { name: "robots", content: "noindex, nofollow" },
    ];
  }

  return [
    {
      title:
        loaderData.title === "Проверка сметы"
          ? "Проверка сметы – Смета"
          : loaderData.title + " – Смета",
    },
    {
      name: "description",
      content:
        "Бесплатная сводка проверки сметы: факты, предположения и вопросы подрядчику.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const SOURCE_LABEL = {
  text: "Текст",
  csv: "CSV",
  xlsx: "Excel",
  own: "Своя смета",
} as const;

const ASSUMPTION_SOURCE_LABEL = {
  price_list: "ваш прайс",
  region_index: "региональный индекс",
  heuristic: "эвристика",
  ai: "ИИ",
} as const;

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

function FactItem({ fact }: { fact: AuditFact }) {
  return (
    <List.Item>
      <Group gap="xs" wrap="wrap" align="center">
        <Badge color={SEVERITY_COLOR[fact.severity]} variant="light" size="sm">
          {SEVERITY_LABEL[fact.severity]}
        </Badge>
        <Text fw={600} size="sm">
          {fact.title}
        </Text>
      </Group>
      <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
        {fact.detail}
      </Text>
    </List.Item>
  );
}

function AssumptionItem({ assumption }: { assumption: AuditAssumption }) {
  return (
    <List.Item>
      <Group gap="xs" wrap="wrap" align="center">
        <Badge
          color={SEVERITY_COLOR[assumption.severity]}
          variant="light"
          size="sm"
        >
          {SEVERITY_LABEL[assumption.severity]}
        </Badge>
        <Badge variant="outline" size="sm">
          {ASSUMPTION_SOURCE_LABEL[assumption.source]}
        </Badge>
        <Text fw={600} size="sm">
          {assumption.title}
        </Text>
      </Group>
      <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
        {assumption.detail}
      </Text>
      {assumption.evidence ? (
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {assumption.evidence.referenceLabel}:{" "}
          {formatRub(assumption.evidence.referenceMinor)} · разница{" "}
          {formatRub(Math.abs(assumption.evidence.differenceMinor))}
        </Text>
      ) : null}
    </List.Item>
  );
}

function QuestionItem({ question }: { question: AuditQuestion }) {
  return <List.Item>{question.text}</List.Item>;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  ensureAuditScheduler();
  const limit = consumeAuditRateLimit("page", request, params.token);

  if (!limit.allowed) tooManyRequests(limit.retryAfterSeconds);

  const record = await getEstimateAuditByToken(params.token);

  if (!record) notFound();

  const report = readAuditSummaryReport(record);

  if (!report) notFound();

  const session = await optionalSession(request);
  const entitlements = session ? await getEntitlements(session.user.id) : null;
  const canFull =
    session !== null &&
    entitlements !== null &&
    allows(entitlements, "aiAuditReport") &&
    (record.userId === null || record.userId === session.user.id);
  const fullPath = "/audit/" + params.token + "/full";
  const summary = summarizeAuditReport(report);

  return {
    token: params.token,
    title: record.title || "Проверка сметы",
    source: record.source as keyof typeof SOURCE_LABEL,
    region: report.regionName,
    summary,
    signedIn: session !== null,
    canFull,
    isOwner: session !== null && record.userId === session.user.id,
    fullPath,
    signupHref: "/signup?next=" + encodeURIComponent(fullPath),
    loginHref: "/login?next=" + encodeURIComponent(fullPath),
  };
}

export default function AuditSummaryPage({ loaderData }: Route.ComponentProps) {
  const {
    title,
    source,
    region,
    summary,
    signedIn,
    canFull,
    isOwner,
    fullPath,
    signupHref,
    loginHref,
  } = loaderData;

  return (
    <MarketingShell>
      <Container size="md" py={{ base: "xl", sm: 64 }}>
        <Stack gap="lg">
          <header className={classes.head}>
            <div className={classes.eyebrow}>Сводка проверки</div>
            <Title order={1} className={classes.title}>
              {title}
            </Title>
            <div className={classes.actions}>
              <Group gap="xs" wrap="wrap">
                <Badge variant="light">{SOURCE_LABEL[source]}</Badge>
                {region ? <Badge variant="outline">{region}</Badge> : null}
                {isOwner ? (
                  <Badge color="green" variant="light">
                    Ваша проверка
                  </Badge>
                ) : null}
              </Group>
              <Button
                component={Link}
                to="/audit"
                variant="default"
                leftSection={<IconArrowLeft size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Проверить ещё
              </Button>
            </div>
          </header>

          <Alert
            color="green"
            title="Бесплатная сводка"
            data-testid="audit-summary"
          >
            Проверка закончена. Документ не отправлялся заказчику. Ниже — то,
            что видно бесплатно; полный отчёт со всеми находками и вопросами
            открывается по подписке.
          </Alert>

          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
            <Paper withBorder p="sm" radius="md">
              <Text size="xs" c="dimmed">
                Позиций
              </Text>
              <Text fw={700} size="lg">
                {summary.lineCount}
              </Text>
            </Paper>
            <Paper withBorder p="sm" radius="md">
              <Text size="xs" c="dimmed">
                Фактов
              </Text>
              <Text fw={700} size="lg" data-testid="audit-fact-count">
                {summary.factCount}
              </Text>
            </Paper>
            <Paper withBorder p="sm" radius="md">
              <Text size="xs" c="dimmed">
                Предположений
              </Text>
              <Text fw={700} size="lg" data-testid="audit-assumption-count">
                {summary.assumptionCount}
              </Text>
            </Paper>
            <Paper withBorder p="sm" radius="md">
              <Text size="xs" c="dimmed">
                Вопросов
              </Text>
              <Text fw={700} size="lg" data-testid="audit-question-count">
                {summary.questionCount}
              </Text>
            </Paper>
          </SimpleGrid>

          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Title order={2} size="h5">
                  Факты
                </Title>
                <Badge variant="light">проверяемо по документу</Badge>
              </Group>
              <Text size="sm" c="dimmed">
                Сумма строк: {formatRub(summary.totalMinor)}
                {summary.declaredTotalMinor !== null
                  ? " · заявленный итог: " +
                    formatRub(summary.declaredTotalMinor)
                  : ""}
              </Text>
              {summary.topFacts.length > 0 ? (
                <List spacing="sm" size="sm" data-testid="audit-top-facts">
                  {summary.topFacts.map((fact) => (
                    <FactItem key={fact.id} fact={fact} />
                  ))}
                </List>
              ) : (
                <Text size="sm">
                  Арифметика и дубли в порядке — ошибок не нашли.
                </Text>
              )}
              {summary.factCount > summary.topFacts.length ? (
                <Text size="sm" c="dimmed">
                  Ещё {summary.factCount - summary.topFacts.length} фактов в
                  полном отчёте.
                </Text>
              ) : null}
            </Stack>
          </Paper>

          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Title order={2} size="h5">
                  Предположения
                </Title>
                <Badge color="yellow" variant="light">
                  ориентиры, требуют проверки
                </Badge>
              </Group>
              {summary.topAssumptions.length > 0 ? (
                <List
                  spacing="sm"
                  size="sm"
                  data-testid="audit-top-assumptions"
                >
                  {summary.topAssumptions.map((assumption) => (
                    <AssumptionItem
                      key={assumption.id}
                      assumption={assumption}
                    />
                  ))}
                </List>
              ) : signedIn ? (
                <Text size="sm">
                  Явных отклонений от прайса и региона не нашли. Это не значит,
                  что смета идеальна: проверьте состав работ.
                </Text>
              ) : (
                <Text size="sm">
                  Сравнение с прайсом и регионом появится после входа: для него
                  нужны позиции вашего прайса. Арифметика и дубли проверены уже
                  сейчас.
                </Text>
              )}
              {summary.assumptionCount > summary.topAssumptions.length ? (
                <Text size="sm" c="dimmed">
                  Ещё {summary.assumptionCount - summary.topAssumptions.length}{" "}
                  предположений в полном отчёте.
                </Text>
              ) : null}
            </Stack>
          </Paper>

          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Вопросы подрядчику
              </Title>
              {summary.topQuestions.length > 0 ? (
                <List spacing={6} size="sm" data-testid="audit-top-questions">
                  {summary.topQuestions.map((question) => (
                    <QuestionItem key={question.id} question={question} />
                  ))}
                </List>
              ) : (
                <Text size="sm">Вопросов не возникло.</Text>
              )}
              {summary.questionCount > summary.topQuestions.length ? (
                <Text size="sm" c="dimmed">
                  Ещё {summary.questionCount - summary.topQuestions.length}{" "}
                  вопросов в полном отчёте.
                </Text>
              ) : null}
            </Stack>
          </Paper>

          <Paper withBorder p="md" radius="md" data-testid="audit-full-cta">
            <Stack gap="md">
              <Group gap="sm" wrap="wrap">
                <IconLock size={20} stroke={2} />
                <Title order={2} size="h5">
                  Полный отчёт
                </Title>
              </Group>
              {canFull ? (
                <>
                  <Text size="sm" c="dimmed">
                    Все факты и предположения с ссылками на строки, полный
                    список вопросов и разбор цен по вашему прайсу и региону.
                  </Text>
                  <Button
                    component={Link}
                    to={fullPath}
                    style={{ minHeight: 44 }}
                    w={{ base: "100%", sm: "auto" }}
                    data-testid="audit-open-full"
                  >
                    Открыть полный отчёт
                  </Button>
                </>
              ) : signedIn ? (
                <>
                  <Text size="sm">
                    Полный отчёт входит в платные тарифы: Старт, Про, Бригада и
                    Бизнес. Бесплатная сводка останется доступной.
                  </Text>
                  <Button
                    component={Link}
                    to="/billing"
                    style={{ minHeight: 44 }}
                    w={{ base: "100%", sm: "auto" }}
                  >
                    Посмотреть тарифы
                  </Button>
                </>
              ) : (
                <>
                  <Text size="sm">
                    Создайте аккаунт — проверка сохранится. Полный отчёт
                    открывается на платном тарифе, бесплатная сводка остаётся.
                  </Text>
                  <Group gap="sm" wrap="wrap">
                    <Button
                      component={Link}
                      to={signupHref}
                      style={{ minHeight: 44 }}
                      data-testid="audit-signup"
                    >
                      Создать аккаунт
                    </Button>
                    <Button
                      component={Link}
                      to={loginHref}
                      variant="default"
                      style={{ minHeight: 44 }}
                    >
                      Войти
                    </Button>
                  </Group>
                </>
              )}
            </Stack>
          </Paper>

          <Divider />
          <Text size="xs" c="dimmed">
            Факты проверены по самому документу. Предположения — ориентиры по
            вашему прайсу, региональному индексу и типовому составу работ; они
            не заменяют проверку специалистом. Цены в отчёте не выдуманы
            моделью.
          </Text>

          <Button
            component={Link}
            to="/audit"
            variant="default"
            style={{ minHeight: 44, alignSelf: "flex-start" }}
          >
            Проверить другую смету
          </Button>
        </Stack>
      </Container>
    </MarketingShell>
  );
}
