import { Button, SimpleGrid, Stack, TextInput, Textarea } from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.packages.new";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { parsePricePackageMeta } from "../lib/price-list/package-inputs";
import { createPricePackage } from "../lib/price-list/packages.server";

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
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Новый пакет"
          description="Сначала назовите набор, затем добавьте в него строки из прайса."
          actions={
            <Button
              component={Link}
              to="/price-list/packages"
              variant="default"
            >
              К пакетам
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

        <DataPanel
          title="Параметры пакета"
          description="Название и описание показываются при вставке пакета в смету."
        >
          <Form method="post">
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Название"
                  name="name"
                  placeholder="Ванная под ключ"
                  required
                  maxLength={120}
                  size="sm"
                />
                <TextInput
                  label="Категория (необязательно)"
                  name="category"
                  placeholder="Ванная"
                  maxLength={100}
                  size="sm"
                />
              </SimpleGrid>
              <Textarea
                label="Описание (необязательно)"
                name="description"
                placeholder="Что входит в набор"
                autosize
                minRows={2}
                maxLength={1000}
                size="sm"
              />
              <Button
                type="submit"
                size="sm"
                w={{ base: "100%", sm: "auto" }}
                style={{ alignSelf: "flex-start" }}
              >
                Создать пакет
              </Button>
            </Stack>
          </Form>
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
