import {
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.packages.new";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import { parsePricePackageMeta } from "../lib/price-list/package-inputs";
import { createPricePackage } from "../lib/price-list/packages.server";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export function meta() {
  return [
    { title: "Новый пакет работ – Смета" },
    { name: "description", content: "Создать набор работ и материалов" },
  ];
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const parsed = parsePricePackageMeta(await request.formData());

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const id = await createPricePackage(user.id, {
    ...parsed.value,
    lines: [],
  });

  throw redirect("/price-list/packages/" + id);
}

export default function NewPricePackage({ actionData }: Route.ComponentProps) {
  return (
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2}>
            <Title order={1} size="h3">
              Новый пакет
            </Title>
            <Text c="dimmed" size="sm">
              Сначала назовите набор, затем добавьте в него строки из прайса.
            </Text>
          </Stack>
          <Button
            component={Link}
            to="/price-list/packages"
            variant="default"
            style={{ minHeight: 44 }}
          >
            К пакетам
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
          <Form method="post">
            <Stack gap="md">
              <TextInput
                label="Название"
                name="name"
                placeholder="Ванная под ключ"
                required
                maxLength={120}
                styles={TOUCH_INPUT}
              />
              <Textarea
                label="Описание (необязательно)"
                name="description"
                placeholder="Что входит в набор"
                autosize
                minRows={2}
                maxLength={1000}
              />
              <TextInput
                label="Категория (необязательно)"
                name="category"
                placeholder="Ванная"
                maxLength={100}
                styles={TOUCH_INPUT}
              />
              <Button
                type="submit"
                style={{ minHeight: 44 }}
                w={{ base: "100%", sm: "auto" }}
              >
                Создать пакет
              </Button>
            </Stack>
          </Form>
        </Paper>
      </Stack>
    </Container>
  );
}
