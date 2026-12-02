import {
  Anchor,
  Badge,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Link } from "react-router";

import type { Route } from "./+types/_app.price-list.$id";
import { Notification } from "../components/Notification";
import { PriceItemForm } from "../components/price-list/PriceItemForm";
import { requireUser } from "../lib/auth/session.server";
import { parsePriceItemInput } from "../lib/price-list/inputs";
import {
  isPriceItemKind,
  priceItemKindLabel,
} from "../lib/price-list/price-items";
import {
  getPriceItemForUser,
  listPriceItemCategories,
  listPriceItemUsage,
  updatePriceItem,
} from "../lib/price-list/price-items.server";
import { formatRub, formatRublesInput } from "../lib/utils/money";
import { formatQuantityMilli } from "../lib/utils/quantity";

function notFound(): never {
  throw new Response("Позиция прайса не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData.item.name + " – прайс-лист – Смета" },
    {
      name: "description",
      content:
        "Позиция прайс-листа: цена, себестоимость и где она используется",
    },
  ];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const item = await getPriceItemForUser(user.id, params.id);

  // Another user's position and a missing one are the same 404.
  if (!item) notFound();

  const [usage, categories] = await Promise.all([
    listPriceItemUsage(user.id, item.id),
    listPriceItemCategories(user.id),
  ]);

  return {
    item: {
      ...item,
      kindLabel: priceItemKindLabel(
        isPriceItemKind(item.kind) ? item.kind : "work",
      ),
      priceLabel: formatRub(item.priceMinor),
      costLabel: formatRub(item.costMinor),
      priceInput: formatRublesInput(item.priceMinor),
      costInput: formatRublesInput(item.costMinor),
    },
    usage: (usage ?? []).map((entry) => ({
      ...entry,
      quantityLabel: formatQuantityMilli(entry.quantityMilli),
    })),
    categories,
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent !== "save") {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const parsed = parsePriceItemInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const updated = await updatePriceItem(user.id, params.id, parsed.value);

  if (updated === null) notFound();

  if (!updated.ok) {
    return data(
      {
        error:
          "Позиция с таким названием и единицей уже есть в прайсе. Измените название или единицу.",
      },
      { status: 400 },
    );
  }

  return data({ ok: "Позиция сохранена." });
}

export default function PriceItemDetail({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { item, usage, categories } = loaderData;

  return (
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {item.name}
            </Title>
            <Group gap="xs" wrap="wrap">
              <Badge variant="light">{item.kindLabel}</Badge>
              {item.category ? (
                <Badge variant="light" color="gray">
                  {item.category}
                </Badge>
              ) : null}
              {item.favorite ? (
                <Badge variant="light" color="yellow">
                  Избранное
                </Badge>
              ) : null}
              {item.archivedAt ? (
                <Badge variant="light" color="gray">
                  В архиве
                </Badge>
              ) : null}
            </Group>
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
        {actionData && "ok" in actionData ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Group gap="lg" wrap="wrap">
              <Text size="sm">
                <Text span c="dimmed">
                  Цена:{" "}
                </Text>
                {item.priceLabel} / {item.unit}
              </Text>
              <Text size="sm">
                <Text span c="dimmed">
                  Себестоимость:{" "}
                </Text>
                {item.costLabel}
              </Text>
            </Group>
            <PriceItemForm
              action={"/price-list/" + item.id}
              intent="save"
              values={{
                kind: item.kind,
                name: item.name,
                unit: item.unit,
                price: item.priceInput,
                cost: item.costInput,
                category: item.category,
                sku: item.sku ?? "",
                supplier: item.supplier ?? "",
              }}
              categories={categories}
              submitLabel="Сохранить изменения"
            />
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md" id="usage">
          <Stack gap="sm">
            <Title order={2} size="h5">
              Где используется
            </Title>
            {usage.length === 0 ? (
              <Text size="sm" c="dimmed">
                Эта позиция пока не вставлена ни в одну смету. Изменение цены
                здесь не затронет уже созданные сметы.
              </Text>
            ) : (
              <Stack gap="xs">
                {usage.map((entry, index) => (
                  <Paper
                    key={entry.estimateId + ":" + index}
                    withBorder
                    p="sm"
                    radius="sm"
                  >
                    <Stack gap={2}>
                      <Anchor
                        component={Link}
                        to={"/estimates/" + entry.estimateId}
                        fw={600}
                      >
                        {entry.estimateTitle}
                      </Anchor>
                      <Text size="sm" c="dimmed">
                        {entry.sectionTitle} · {entry.itemName} ·{" "}
                        {entry.quantityLabel} {entry.unit}
                      </Text>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
            <Text size="xs" c="dimmed">
              Сметы хранят собственные название, единицу и цену. Правка прайса
              не переписывает отправленные документы.
            </Text>
          </Stack>
        </Paper>
      </Stack>
    </Container>
  );
}
