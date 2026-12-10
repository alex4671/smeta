import {
  Anchor,
  Badge,
  Button,
  Container,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { data, Form, Link } from "react-router";

import type { Route } from "./+types/_app.price-list.$id";
import { Notification } from "../components/Notification";
import { PriceItemForm } from "../components/price-list/PriceItemForm";
import { requireUser } from "../lib/auth/session.server";
import {
  parsePriceItemInput,
  parseWorkMaterialInput,
} from "../lib/price-list/inputs";
import {
  isPriceItemKind,
  priceItemKindLabel,
} from "../lib/price-list/price-items";
import {
  addWorkMaterial,
  getPriceItemForUser,
  listPriceItemCategories,
  listPriceItemUsage,
  listPriceItems,
  listWorkMaterials,
  removeWorkMaterial,
  setPriceItemArchived,
  setPriceItemFavorite,
  updatePriceItem,
} from "../lib/price-list/price-items.server";
import { formatRub, formatRublesInput } from "../lib/utils/money";
import { formatPercentBp } from "../lib/utils/percent";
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

  const isWork = item.kind === "work";
  const [usage, categories, workMaterials, materialOptions] = await Promise.all(
    [
      listPriceItemUsage(user.id, item.id),
      listPriceItemCategories(user.id),
      isWork ? listWorkMaterials(user.id, item.id) : Promise.resolve([]),
      isWork
        ? listPriceItems(user.id, { kind: "material" })
        : Promise.resolve([]),
    ],
  );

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
    materials: workMaterials.map((material) => ({
      ...material,
      priceLabel: formatRub(material.priceMinor),
      costLabel: formatRub(material.costMinor),
      normInput: formatQuantityMilli(material.normQuantityMilli),
      wasteLabel:
        material.wasteBasisPoints === 0
          ? null
          : formatPercentBp(material.wasteBasisPoints) + "%",
    })),
    materialOptions: materialOptions.map((material) => ({
      id: material.id,
      label:
        material.name +
        " · " +
        formatRub(material.priceMinor) +
        " / " +
        material.unit,
    })),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "favorite" || intent === "unfavorite") {
    const next = intent === "favorite";

    if (!(await setPriceItemFavorite(user.id, params.id, next))) notFound();

    return data({
      ok: next ? "Позиция в избранном." : "Позиция убрана из избранного.",
    });
  }

  if (intent === "archive" || intent === "unarchive") {
    const next = intent === "archive";

    if (!(await setPriceItemArchived(user.id, params.id, next))) notFound();

    return data({
      ok: next
        ? "Позиция в архиве: в новых сметах её не будет."
        : "Позиция возвращена в прайс.",
    });
  }

  if (intent === "add-material") {
    const parsed = parseWorkMaterialInput(formData);

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    const added = await addWorkMaterial(user.id, params.id, parsed.value);

    if (!added.ok) {
      if (added.reason === "missing") notFound();

      return data(
        { error: "Этот материал уже добавлен к работе." },
        { status: 400 },
      );
    }

    return data({ ok: "Материал добавлен к работе." });
  }

  if (intent === "remove-material") {
    const linkId = formData.get("materialLinkId");

    if (
      typeof linkId !== "string" ||
      !(await removeWorkMaterial(user.id, params.id, linkId))
    ) {
      notFound();
    }

    return data({ ok: "Материал убран из работы." });
  }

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
  const { item, usage, categories, materials, materialOptions } = loaderData;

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
          <Group gap="sm" wrap="wrap">
            <Form method="post">
              <input
                type="hidden"
                name="intent"
                value={item.favorite ? "unfavorite" : "favorite"}
              />
              <Button type="submit" variant="default" style={{ minHeight: 44 }}>
                {item.favorite ? "Убрать из избранного" : "В избранное"}
              </Button>
            </Form>
            <Form method="post">
              <input
                type="hidden"
                name="intent"
                value={item.archivedAt ? "unarchive" : "archive"}
              />
              <Button type="submit" variant="default" style={{ minHeight: 44 }}>
                {item.archivedAt ? "Из архива" : "В архив"}
              </Button>
            </Form>
            <Button
              component={Link}
              to="/price-list"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К прайс-листу
            </Button>
          </Group>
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

        {item.kind === "work" ? (
          <Paper withBorder p="md" radius="md" id="materials">
            <Stack gap="md">
              <Stack gap={2}>
                <Title order={2} size="h5">
                  Материалы работы
                </Title>
                <Text size="sm" c="dimmed">
                  Норма — сколько материала нужно на единицу работы. При вставке
                  работы в смету материалы добавятся вместе с ней.
                </Text>
              </Stack>

              {materials.length === 0 ? (
                <Text size="sm" c="dimmed">
                  К работе пока не привязано ни одного материала.
                </Text>
              ) : (
                <Stack gap="xs">
                  {materials.map((material) => (
                    <Paper key={material.id} withBorder p="sm" radius="sm">
                      <Group
                        justify="space-between"
                        align="flex-start"
                        wrap="wrap"
                        gap="sm"
                      >
                        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                          <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                            {material.name}
                          </Text>
                          <Text size="sm" c="dimmed">
                            Норма {material.normInput} {material.unit} на ед.
                            {material.wasteLabel
                              ? " · отходы " + material.wasteLabel
                              : null}
                            {" · "}
                            закупка {material.costLabel} / {material.unit}
                            {material.supplier
                              ? " · " + material.supplier
                              : null}
                          </Text>
                        </Stack>
                        <Form method="post">
                          <input
                            type="hidden"
                            name="intent"
                            value="remove-material"
                          />
                          <input
                            type="hidden"
                            name="materialLinkId"
                            value={material.id}
                          />
                          <Button
                            type="submit"
                            variant="subtle"
                            color="red"
                            style={{ minHeight: 44 }}
                          >
                            Убрать материал
                          </Button>
                        </Form>
                      </Group>
                    </Paper>
                  ))}
                </Stack>
              )}

              {materialOptions.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Сначала добавьте материал в прайс-лист, затем привяжите его к
                  работе.{" "}
                  <Link to="/price-list/new?kind=material">Новый материал</Link>
                </Text>
              ) : (
                <Form method="post">
                  <input type="hidden" name="intent" value="add-material" />
                  <Stack gap="sm">
                    <NativeSelect
                      label="Материал"
                      name="materialPriceItemId"
                      data={materialOptions.map((material) => ({
                        value: material.id,
                        label: material.label,
                      }))}
                      styles={{ input: { minHeight: 44 } }}
                      required
                    />
                    <Group grow align="flex-end" gap="sm" wrap="wrap">
                      <TextInput
                        label="Норма на единицу"
                        name="norm"
                        inputMode="decimal"
                        defaultValue="1"
                        styles={{ input: { minHeight: 44 } }}
                        required
                      />
                      <TextInput
                        label="Отходы, %"
                        name="waste"
                        inputMode="decimal"
                        defaultValue="0"
                        styles={{ input: { minHeight: 44 } }}
                      />
                    </Group>
                    <Group grow align="flex-end" gap="sm" wrap="wrap">
                      <TextInput
                        label="Закупочная цена, ₽"
                        name="cost"
                        inputMode="decimal"
                        placeholder="Как в прайсе"
                        styles={{ input: { minHeight: 44 } }}
                      />
                      <TextInput
                        label="Поставщик (необязательно)"
                        name="supplier"
                        placeholder="Как в прайсе"
                        styles={{ input: { minHeight: 44 } }}
                      />
                    </Group>
                    <Button
                      type="submit"
                      style={{ minHeight: 44 }}
                      w={{ base: "100%", sm: "auto" }}
                    >
                      Добавить материал
                    </Button>
                  </Stack>
                </Form>
              )}
            </Stack>
          </Paper>
        ) : null}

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
