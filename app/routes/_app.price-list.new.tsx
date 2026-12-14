import { Button } from "@mantine/core";
import { Link, data, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.new";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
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
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Новая позиция"
          description="Работа или материал, который можно вставить в смету."
          actions={
            <Button component={Link} to="/price-list" variant="default">
              К прайс-листу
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
          title="Данные позиции"
          description="Заполните название, единицу, цену и себестоимость — остальное можно добавить позже."
        >
          <PriceItemForm
            action="/price-list/new"
            intent="create"
            categories={loaderData.categories}
            values={{ kind: loaderData.kind }}
            submitLabel="Сохранить позицию"
          />
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
