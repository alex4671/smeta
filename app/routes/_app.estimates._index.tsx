import {
  Anchor,
  Button,
  Container,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates._index";
import { EstimateArchiveButton } from "../components/EstimateArchiveButton";
import { EstimateStatusBadge } from "../components/estimate/EstimateStatusBadge";
import { EstimateDeleteButton } from "../components/EstimateDeleteButton";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { Notification } from "../components/Notification";
import { TemplateStartCards } from "../components/onboarding/TemplateStartCards";
import { requireUser } from "../lib/auth/session.server";
import {
  estimateAccess,
  EstimateLimitError,
} from "../lib/estimates/estimate-access.server";
import {
  createEstimate,
  deleteEstimate,
  listEstimatePage,
} from "../lib/estimates/estimates.server";
import {
  ESTIMATE_SCOPE_LABELS,
  ESTIMATE_SORT_LABELS,
  estimateListHref,
  estimateStatusFilterOptions,
  hasEstimateListFilters,
  parseEstimateListQuery,
} from "../lib/estimates/list-query";
import { estimateStatusLabel } from "../lib/estimates/status";
import { moveEstimateStatus } from "../lib/estimates/status.server";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";
import { formatRub } from "../lib/utils/money";

export function meta() {
  return [
    { title: "Сметы – Смета" },
    {
      name: "description",
      content: "Ваши сметы и коммерческие предложения",
    },
  ];
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const filters = parseEstimateListQuery(new URL(request.url).searchParams);
  const [page, access] = await Promise.all([
    listEstimatePage(user.id, filters),
    estimateAccess(user.id),
  ]);

  return {
    estimates: page.items.map((entry) => ({
      ...entry,
      statusLabel: estimateStatusLabel(entry.status),
      totalLabel: formatRub(entry.totalMinor),
    })),
    filters,
    total: page.total,
    page: page.page,
    pageCount: page.pageCount,
    pageSize: page.pageSize,
    filtered: hasEstimateListFilters(filters),
    statusOptions: estimateStatusFilterOptions(),
    paywall: access.canCreate
      ? null
      : { limit: access.limit ?? 0, used: access.used },
  };
}

const intentSchema = z.enum(["create", "delete", "archive", "unarchive"]);

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "create") {
    let estimateId: string;

    try {
      estimateId = await createEstimate(user.id);
    } catch (error) {
      if (error instanceof EstimateLimitError) {
        return data(
          { error: "На бесплатном тарифе можно создать до трёх смет." },
          { status: 402 },
        );
      }

      throw error;
    }

    throw redirect("/estimates/" + estimateId);
  }

  const estimateId = formData.get("estimateId");

  if (typeof estimateId !== "string" || estimateId.length === 0) {
    return data({ error: "Не выбрана смета." }, { status: 400 });
  }

  if (intent.data === "delete") {
    // Unknown and somebody else's estimate are the same answer: not found.
    if (!(await deleteEstimate(user.id, estimateId))) notFound();

    return data({ ok: "Смета удалена." });
  }

  const move = await moveEstimateStatus(user.id, estimateId, intent.data);

  if (!move.applied) {
    if (move.reason === "not_found") notFound();

    if (move.reason === "invalid_transition") {
      return data(
        { error: "Смету нельзя перевести в этот статус. Обновите список." },
        { status: 409 },
      );
    }

    return data(
      { error: "Не удалось изменить статус. Попробуйте ещё раз." },
      { status: 409 },
    );
  }

  return data({
    ok: intent.data === "archive" ? "Смета в архиве." : "Смета возвращена.",
  });
}

export default function Estimates({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const creating =
    submissionPhase(navigation, { path: "/estimates", intent: "create" })
      .phase === "submitting";
  const {
    estimates,
    filters,
    total,
    page,
    pageCount,
    pageSize,
    filtered,
    statusOptions,
  } = loaderData;
  const showingFrom = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const showingTo = Math.min(total, page * pageSize);

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Сметы
            </Title>
            <Text c="dimmed" size="sm">
              Здесь собраны ваши сметы. Откройте смету, чтобы посмотреть итог.
            </Text>
          </Stack>

          {estimates.length > 0 || filtered ? (
            <Group gap="sm" wrap="wrap">
              <Form method="post">
                <input type="hidden" name="intent" value="create" />
                <Button type="submit" loading={creating}>
                  Создать смету
                </Button>
              </Form>
              <Button
                component={Link}
                to="/estimates/new"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Создать из шаблона
              </Button>
              <Button
                component={Link}
                to="/estimates/ai"
                variant="light"
                style={{ minHeight: 44 }}
              >
                Собрать смету с ИИ
              </Button>
              <Button
                component={Link}
                to="/estimates/import"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Импорт старой сметы
              </Button>
              <Button
                component={Link}
                to="/floor-plans"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Планировка по фото
              </Button>
              <Button
                component={Link}
                to="/audit"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Проверить смету
              </Button>
            </Group>
          ) : null}
        </Group>

        {actionData && "ok" in actionData ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}

        {actionData && "error" in actionData && !loaderData.paywall ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {loaderData.paywall ? (
          <EstimatePaywall
            limit={loaderData.paywall.limit}
            used={loaderData.paywall.used}
          />
        ) : null}

        <Paper withBorder p="md" radius="md">
          {/* Keyed by the filters: a reset link remounts the form, so the
              uncontrolled inputs show the URL's values instead of the text
              the user typed before the reset. */}
          <Form method="get" key={estimateListHref(filters)}>
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
                <TextInput
                  label="Поиск"
                  name="q"
                  defaultValue={filters.search}
                  placeholder="Название, клиент, объект или номер"
                />
                <NativeSelect
                  label="Статус"
                  name="status"
                  defaultValue={filters.status}
                  data={statusOptions}
                />
                <NativeSelect
                  label="Архив"
                  name="scope"
                  defaultValue={filters.scope}
                  data={Object.entries(ESTIMATE_SCOPE_LABELS).map(
                    ([value, label]) => ({ value, label }),
                  )}
                />
                <NativeSelect
                  label="Сортировка"
                  name="sort"
                  defaultValue={filters.sort}
                  data={Object.entries(ESTIMATE_SORT_LABELS).map(
                    ([value, label]) => ({ value, label }),
                  )}
                />
                <TextInput
                  label="Создана с"
                  name="from"
                  type="date"
                  defaultValue={filters.from ?? ""}
                />
                <TextInput
                  label="Создана по"
                  name="to"
                  type="date"
                  defaultValue={filters.to ?? ""}
                />
              </SimpleGrid>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  variant="default"
                  style={{ minHeight: 44 }}
                >
                  Показать
                </Button>
                <Button
                  component={Link}
                  to="/estimates"
                  variant="subtle"
                  style={{ minHeight: 44 }}
                >
                  Сбросить
                </Button>
                <Text size="sm" c="dimmed" data-testid="estimate-count">
                  {total === 0
                    ? "Найдено: 0"
                    : `Показано ${showingFrom}–${showingTo} из ${total}`}
                </Text>
              </Group>
            </Stack>
          </Form>
        </Paper>

        {estimates.length > 0 ? (
          <>
            <Stack gap="sm">
              {estimates.map((estimate) => (
                <Paper
                  key={estimate.id}
                  withBorder
                  p="md"
                  radius="md"
                  data-testid="estimate-card"
                >
                  <Group justify="space-between" wrap="wrap" gap="md">
                    <Stack gap={3} style={{ minWidth: 0 }}>
                      <Group gap="sm" wrap="wrap" align="center">
                        <Anchor
                          component={Link}
                          to={"/estimates/" + estimate.id}
                          fw={600}
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {estimate.title}
                        </Anchor>
                        <EstimateStatusBadge status={estimate.status} />
                      </Group>
                      <Text
                        size="xs"
                        c="dimmed"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {estimate.number ? `№ ${estimate.number} · ` : null}
                        Создана {formatRuDate(estimate.createdAt)}
                        {estimate.clientId ? (
                          <>
                            {" · "}
                            <Anchor
                              component={Link}
                              to={"/clients/" + estimate.clientId}
                            >
                              {estimate.clientName ?? "Клиент"}
                            </Anchor>
                          </>
                        ) : estimate.clientName ? (
                          " · " + estimate.clientName
                        ) : null}
                        {estimate.objectId ? (
                          <>
                            {" · "}
                            <Anchor
                              component={Link}
                              to={"/objects/" + estimate.objectId}
                            >
                              {estimate.objectName ?? "Объект"}
                            </Anchor>
                          </>
                        ) : estimate.objectName ? (
                          " · " + estimate.objectName
                        ) : null}
                      </Text>
                    </Stack>

                    <Group gap="sm" wrap="wrap">
                      <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                        {estimate.totalLabel}
                      </Text>
                      <Button
                        component="a"
                        href={"/estimates/" + estimate.id + "/pdf"}
                        variant="default"
                        size="compact-md"
                      >
                        PDF
                      </Button>
                      <EstimateArchiveButton
                        estimateId={estimate.id}
                        title={estimate.title}
                        archived={estimate.status === "archived"}
                        action="/estimates"
                      />
                      <EstimateDeleteButton
                        estimateId={estimate.id}
                        title={estimate.title}
                        action="/estimates"
                      />
                    </Group>
                  </Group>
                </Paper>
              ))}
            </Stack>

            {pageCount > 1 ? (
              <Group justify="center" gap="sm" wrap="wrap">
                <Button
                  component={Link}
                  to={estimateListHref(filters, { page: page - 1 })}
                  variant="default"
                  disabled={page <= 1}
                  style={{ minHeight: 44 }}
                >
                  Назад
                </Button>
                <Text size="sm" c="dimmed">
                  Страница {page} из {pageCount}
                </Text>
                <Button
                  component={Link}
                  to={estimateListHref(filters, { page: page + 1 })}
                  variant="default"
                  disabled={page >= pageCount}
                  style={{ minHeight: 44 }}
                >
                  Дальше
                </Button>
              </Group>
            ) : null}
          </>
        ) : filtered ? (
          <Paper withBorder p="xl" radius="md">
            <Stack align="flex-start" gap="md">
              <Title order={2} size="h5">
                Ничего не найдено
              </Title>
              <Text size="sm" c="dimmed">
                Измените запрос или сбросьте фильтры — сметы не удалены.
              </Text>
              <Button
                component={Link}
                to="/estimates"
                variant="default"
                style={{ minHeight: 44 }}
              >
                Сбросить фильтры
              </Button>
            </Stack>
          </Paper>
        ) : (
          <Stack gap="md">
            <Paper withBorder p="xl" radius="md">
              <Stack align="flex-start" gap="md">
                <Title order={2} size="h5">
                  Пока нет смет
                </Title>
                <Text size="sm" c="dimmed">
                  Начните с готового шаблона или с чистого листа. Шаблон создаст
                  разделы и примерные цены — их можно сразу поправить под свой
                  объект.
                </Text>
                <Group gap="sm" wrap="wrap">
                  <Form method="post">
                    <input type="hidden" name="intent" value="create" />
                    <Button type="submit" loading={creating}>
                      Создать смету
                    </Button>
                  </Form>
                  <Button
                    component={Link}
                    to="/estimates/new"
                    variant="default"
                    style={{ minHeight: 44 }}
                  >
                    Создать из шаблона
                  </Button>
                  <Button
                    component={Link}
                    to="/estimates/ai"
                    variant="light"
                    style={{ minHeight: 44 }}
                  >
                    Собрать смету с ИИ
                  </Button>
                  <Button
                    component={Link}
                    to="/estimates/import"
                    variant="default"
                    style={{ minHeight: 44 }}
                  >
                    Импорт старой сметы
                  </Button>
                  <Button
                    component={Link}
                    to="/floor-plans"
                    variant="default"
                    style={{ minHeight: 44 }}
                  >
                    Планировка по фото
                  </Button>
                </Group>
              </Stack>
            </Paper>

            <Stack gap="md">
              <Stack gap={2}>
                <Title order={2} size="h4">
                  Начните с шаблона
                </Title>
                <Text size="sm" c="dimmed">
                  Три готовых набора работ. Цены примерные — проверьте их под
                  свой объект перед отправкой заказчику.
                </Text>
              </Stack>
              <TemplateStartCards />
            </Stack>
          </Stack>
        )}
      </Stack>
    </Container>
  );
}
