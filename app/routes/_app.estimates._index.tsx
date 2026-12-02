import {
  Anchor,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates._index";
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
  listEstimates,
} from "../lib/estimates/estimates.server";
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

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const [estimates, access] = await Promise.all([
    listEstimates(user.id),
    estimateAccess(user.id),
  ]);

  return {
    estimates: estimates.map((entry) => ({
      ...entry,
      totalLabel: formatRub(entry.totalMinor),
    })),
    paywall: access.canCreate
      ? null
      : { limit: access.limit ?? 0, used: access.used },
  };
}

const intentSchema = z.enum(["create", "delete"]);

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

  // Unknown and somebody else's estimate are the same answer: not found.
  if (!(await deleteEstimate(user.id, estimateId))) {
    throw new Response("Смета не найдена", {
      status: 404,
      statusText: "Not Found",
    });
  }

  return data({ ok: "Смета удалена." });
}

export default function Estimates({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const creating =
    submissionPhase(navigation, { path: "/estimates", intent: "create" })
      .phase === "submitting";
  const hasEstimates = loaderData.estimates.length > 0;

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

          {hasEstimates ? (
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

        {hasEstimates ? (
          <Stack gap="sm">
            {loaderData.estimates.map((estimate) => (
              <Paper key={estimate.id} withBorder p="md" radius="md">
                <Group justify="space-between" wrap="wrap" gap="md">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Anchor
                      component={Link}
                      to={"/estimates/" + estimate.id}
                      fw={600}
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {estimate.title}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      Создана {formatRuDate(estimate.createdAt)}
                    </Text>
                  </Stack>

                  <Group gap="md">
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
