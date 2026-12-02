import {
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Link, redirect } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates.$id";
import { EstimateDeleteButton } from "../components/EstimateDeleteButton";
import { requireUser } from "../lib/auth/session.server";
import {
  deleteEstimate,
  getEstimateForUser,
} from "../lib/estimates/estimates.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData.estimate.title + " – Смета" },
    {
      name: "description",
      content: "Редактор сметы: разделы, позиции и итог",
    },
  ];
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const estimate = await getEstimateForUser(user.id, params.id);

  // Another user's row and a missing row are deliberately the same answer.
  if (!estimate) notFound();

  return {
    estimate: {
      ...estimate,
      totalLabel: formatRub(estimate.totalMinor),
      sections: estimate.sections.map((section) => ({
        ...section,
        totalLabel: formatRub(section.totalMinor),
        items: section.items.map((item) => ({
          ...item,
          totalLabel: formatRub(item.totalMinor),
        })),
      })),
    },
  };
}

const intentSchema = z.literal("delete");

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (!(await deleteEstimate(user.id, params.id))) {
    notFound();
  }

  throw redirect("/estimates");
}

export default function EstimateEditor({ loaderData }: Route.ComponentProps) {
  const { estimate } = loaderData;

  return (
    <Container size="xl" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {estimate.title}
            </Title>
            <Text c="dimmed" size="sm">
              Создана {formatRuDate(estimate.createdAt)}
            </Text>
          </Stack>

          <Group gap="sm">
            <Button component={Link} to="/estimates" variant="default">
              К списку
            </Button>
            <EstimateDeleteButton
              estimateId={estimate.id}
              title={estimate.title}
              action={"/estimates/" + estimate.id}
            />
          </Group>
        </Group>

        <Paper withBorder p="lg" radius="md">
          <Group justify="space-between">
            <Text fw={600}>Итого</Text>
            <Text fw={700} size="xl">
              {estimate.totalLabel}
            </Text>
          </Group>
        </Paper>

        {estimate.sections.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack align="flex-start" gap="sm">
              <Title order={2} size="h5">
                В смете пока нет разделов и позиций
              </Title>
              <Text size="sm" c="dimmed">
                Пока итог нулевой. Разделы, работы и материалы появятся здесь,
                когда вы начнёте заполнять смету.
              </Text>
            </Stack>
          </Paper>
        ) : (
          <Stack gap="sm">
            {estimate.sections.map((section) => (
              <Paper key={section.id} withBorder p="lg" radius="md">
                <Group justify="space-between" gap="md">
                  <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                    {section.title}
                  </Text>
                  <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                    {section.totalLabel}
                  </Text>
                </Group>

                {section.items.length > 0 ? (
                  <Stack gap={4} mt="sm">
                    {section.items.map((item) => (
                      <Group
                        key={item.id}
                        justify="space-between"
                        gap="md"
                        wrap="nowrap"
                      >
                        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                          {item.name}
                        </Text>
                        <Text
                          size="sm"
                          c="dimmed"
                          style={{ whiteSpace: "nowrap" }}
                        >
                          {item.totalLabel}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                ) : null}
              </Paper>
            ))}
          </Stack>
        )}
      </Stack>
    </Container>
  );
}
