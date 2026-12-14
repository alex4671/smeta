import {
  Badge,
  Button,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconLayoutList from "@tabler/icons-react/icons/IconLayoutList";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates.new";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { Notification } from "../components/Notification";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { estimatePaywallFrom } from "../lib/estimates/access-view";
import {
  estimateAccess,
  EstimateLimitError,
} from "../lib/estimates/estimate-access.server";
import {
  createEstimate,
  createEstimateFromTemplate,
} from "../lib/estimates/estimates.server";
import { ESTIMATE_TEMPLATES } from "../lib/estimates/templates";
import { submissionPhase } from "../lib/utils/forms";

const NEW_ESTIMATE_PATH = "/estimates/new";
const LIMIT_MESSAGE = "На бесплатном тарифе можно создать до трёх смет.";

export function meta() {
  return [
    { title: "Новая смета – Смета" },
    {
      name: "description",
      content: "Создайте смету из шаблона или с чистого листа",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const access = await estimateAccess(user.id);

  return {
    paywall: access.canCreate
      ? null
      : { limit: access.limit ?? 0, used: access.used },
  };
}

const intentSchema = z.enum(["create-blank", "create-template"]);

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  let estimateId: string | null;

  try {
    if (intent.data === "create-template") {
      const templateId = formData.get("templateId");

      if (typeof templateId !== "string" || templateId.length === 0) {
        return data({ error: "Не выбран шаблон." }, { status: 400 });
      }

      estimateId = await createEstimateFromTemplate(user.id, templateId);

      if (!estimateId) {
        return data({ error: "Такого шаблона нет." }, { status: 400 });
      }
    } else {
      estimateId = await createEstimate(user.id);
    }
  } catch (error) {
    if (error instanceof EstimateLimitError) {
      return data(
        {
          error: LIMIT_MESSAGE,
          paywallLimit: error.access.limit ?? 0,
          paywallUsed: error.access.used,
        },
        { status: 402 },
      );
    }

    throw error;
  }

  throw redirect("/estimates/" + estimateId);
}

export default function NewEstimate({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const navigation = useNavigation();
  const paywall = estimatePaywallFrom(actionData) ?? loaderData.paywall;
  const creatingBlank =
    submissionPhase(navigation, {
      path: NEW_ESTIMATE_PATH,
      intent: "create-blank",
    }).phase === "submitting";
  const templateSubmitting = (templateId: string) => {
    const phase = submissionPhase(navigation, {
      path: NEW_ESTIMATE_PATH,
      intent: "create-template",
    });

    return (
      phase.phase === "submitting" &&
      navigation.formData?.get("templateId") === templateId
    );
  };

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Новая смета"
          description="Шаблон создаст готовые разделы и позиции с примерными ценами — их можно сразу править. Или начните с пустой сметы."
          actions={
            <Button
              component={Link}
              to="/estimates"
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
            >
              К списку
            </Button>
          }
        />

        {actionData && "error" in actionData && !paywall ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        {paywall ? (
          <EstimatePaywall limit={paywall.limit} used={paywall.used} />
        ) : null}

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {ESTIMATE_TEMPLATES.map((template) => {
            const itemCount = template.sections.reduce(
              (total, section) => total + section.items.length,
              0,
            );

            return (
              <Paper key={template.id} withBorder p="lg" radius="md">
                <Stack gap="sm" h="100%" justify="space-between">
                  <Stack gap="xs">
                    <Group justify="space-between" gap="xs" wrap="nowrap">
                      <Title order={2} size="h5">
                        {template.title}
                      </Title>
                      <Badge variant="light" style={{ flexShrink: 0 }}>
                        {itemCount} поз.
                      </Badge>
                    </Group>
                    <Text size="sm" c="dimmed">
                      {template.description}
                    </Text>
                    <List size="sm" spacing={2}>
                      {template.sections.map((section) => (
                        <List.Item key={section.title}>
                          {section.title}
                          <Text span c="dimmed" size="sm">
                            {" "}
                            — {section.items.length} поз.
                          </Text>
                        </List.Item>
                      ))}
                    </List>
                  </Stack>

                  <Form method="post">
                    <input
                      type="hidden"
                      name="intent"
                      value="create-template"
                    />
                    <input
                      type="hidden"
                      name="templateId"
                      value={template.id}
                    />
                    <Button
                      type="submit"
                      variant="light"
                      fullWidth
                      size="sm"
                      aria-label={"Создать из шаблона «" + template.title + "»"}
                      loading={templateSubmitting(template.id)}
                    >
                      Создать из шаблона
                    </Button>
                  </Form>
                </Stack>
              </Paper>
            );
          })}

          <Paper withBorder p="lg" radius="md">
            <Stack gap="sm" h="100%" justify="space-between">
              <Stack gap="xs">
                <Title order={2} size="h5">
                  Пустая смета
                </Title>
                <Text size="sm" c="dimmed">
                  Чистый лист: добавьте свои разделы и позиции. Подсказки из
                  прошлых смет появятся прямо в полях.
                </Text>
              </Stack>

              <Form method="post">
                <input type="hidden" name="intent" value="create-blank" />
                <Button
                  type="submit"
                  variant="default"
                  fullWidth
                  size="sm"
                  leftSection={<IconPlus size={18} stroke={2} />}
                  loading={creatingBlank}
                >
                  Создать пустую смету
                </Button>
              </Form>
            </Stack>
          </Paper>
        </SimpleGrid>

        <Group gap="xs" align="flex-start" wrap="nowrap">
          <IconLayoutList size={18} stroke={2} aria-hidden />
          <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>
            Все шаблоны — это примерные цены без нормативной базы. Проверьте
            суммы под свой объект перед отправкой заказчику.
          </Text>
        </Group>
      </PageGrid>
    </PageShell>
  );
}
