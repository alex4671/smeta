import {
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link, data, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.new";
import { Notification } from "../components/Notification";
import { PriceItemForm } from "../components/price-list/PriceItemForm";
import { requireUser } from "../lib/auth/session.server";
import { parsePriceItemInput } from "../lib/price-list/inputs";
import {
  createPriceItem,
  listPriceItemCategories,
} from "../lib/price-list/price-items.server";

export function meta() {
  return [
    { title: "Новая позиция прайса – Смета" },
    { name: "description", content: "Добавить работу или материал в прайс" },
  ];
}

export async function loader({ context, request }: Route.LoaderArgs) {
  const user = requireUser(context);
  const kind = new URL(request.url).searchParams.get("kind");

  return {
    categories: await listPriceItemCategories(user.id),
    kind: kind === "material" ? "material" : "work",
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const parsed = parsePriceItemInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const created = await createPriceItem(user.id, parsed.value);

  if (!created.ok) {
    return data(
      {
        error:
          "Позиция с таким названием и единицей уже есть в прайсе. Откройте её и измените цену.",
      },
      { status: 400 },
    );
  }

  throw redirect("/price-list");
}

export default function NewPriceItem({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  return (
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Новая позиция
            </Title>
            <Text c="dimmed" size="sm">
              Работа или материал, который можно вставить в смету.
            </Text>
          </Stack>
          <Button
            component={Link}
            to="/price-list"
            variant="default"
            style={{ minHeight: 44 }}
          >
            К прайс-листу
          </Button>
        </Group>

        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}

        <Paper withBorder p="md" radius="md">
          <PriceItemForm
            action="/price-list/new"
            intent="create"
            categories={loaderData.categories}
            values={{ kind: loaderData.kind }}
            submitLabel="Сохранить позицию"
          />
        </Paper>
      </Stack>
    </Container>
  );
}
