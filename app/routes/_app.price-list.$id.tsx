import {
  Anchor,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconBox from "@tabler/icons-react/icons/IconBox";
import IconFileText from "@tabler/icons-react/icons/IconFileText";
import { data, Form, Link } from "react-router";

import type { Route } from "./+types/_app.price-list.$id";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageShell } from "../components/layout/PageShell";
import {
  SidebarActionRow,
  SidebarActions,
  SidebarPanel,
  SidebarStats,
  SidebarTitleBlock,
} from "../components/layout/SidebarPanel";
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
  const metaLine =
    item.sku || item.supplier
      ? [
          item.sku ? `Артикул ${item.sku}` : null,
          item.supplier ? item.supplier : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined;

  return (
    <PageShell>
      <PageGrid
        sidebar={
          <SidebarPanel>
            <SidebarTitleBlock
              title={item.name}
              badges={
                <>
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
                </>
              }
              meta={metaLine}
            />

            <Divider />

            <SidebarStats
              items={[
                {
                  label: "Цена",
                  value: `${item.priceLabel} / ${item.unit}`,
                  emphasis: true,
                },
                { label: "Себестоимость", value: item.costLabel },
                { label: "В сметах", value: usage.length },
              ]}
            />

            <Divider />

            <SidebarActions>
              <Form method="post">
                <input
                  type="hidden"
                  name="intent"
                  value={item.favorite ? "unfavorite" : "favorite"}
                />
                <Button type="submit" size="sm" fullWidth>
                  {item.favorite ? "Убрать из избранного" : "В избранное"}
                </Button>
              </Form>
              <SidebarActionRow>
                <Form method="post">
                  <input
                    type="hidden"
                    name="intent"
                    value={item.archivedAt ? "unarchive" : "archive"}
                  />
                  <Button type="submit" size="xs" variant="default">
                    {item.archivedAt ? "Из архива" : "В архив"}
                  </Button>
                </Form>
                <Button
                  component={Link}
                  to="/price-list"
                  size="xs"
                  variant="default"
                >
                  К прайс-листу
                </Button>
              </SidebarActionRow>
            </SidebarActions>
          </SidebarPanel>
        }
      >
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

        <DataPanel
          title="Параметры позиции"
          description="Название, единица, цена и себестоимость."
        >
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
        </DataPanel>

        {item.kind === "work" ? (
          <Box id="materials">
            <DataPanel
              title="Материалы работы"
              description="Норма — сколько материала нужно на единицу работы. При вставке работы в смету материалы добавятся вместе с ней."
            >
              {materials.length === 0 ? (
                <EmptyState
                  icon={<IconBox size={22} stroke={1.75} />}
                  title="Материалы не привязаны"
                  description="К работе пока не привязано ни одного материала."
                />
              ) : (
                <Stack gap={0}>
                  {materials.map((material, index) => (
                    <Box key={material.id}>
                      {index === 0 ? null : <Divider />}
                      <Group
                        justify="space-between"
                        align="flex-start"
                        wrap="wrap"
                        gap="sm"
                        py="sm"
                      >
                        <Stack
                          gap={2}
                          style={{ flex: "1 1 220px", minWidth: 0 }}
                        >
                          <Text
                            size="sm"
                            fw={600}
                            style={{ overflowWrap: "anywhere" }}
                          >
                            {material.name}
                          </Text>
                          <Text
                            size="sm"
                            c="dimmed"
                            style={{ overflowWrap: "anywhere" }}
                          >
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
                            size="sm"
                            variant="subtle"
                            color="red"
                          >
                            Убрать материал
                          </Button>
                        </Form>
                      </Group>
                    </Box>
                  ))}
                </Stack>
              )}

              {materialOptions.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Сначала добавьте материал в прайс-лист, затем привяжите его к
                  работе.{" "}
                  <Anchor
                    component={Link}
                    to="/price-list/new?kind=material"
                    size="sm"
                  >
                    Новый материал
                  </Anchor>
                </Text>
              ) : (
                <Form method="post">
                  <input type="hidden" name="intent" value="add-material" />
                  <Stack gap="sm">
                    <NativeSelect
                      label="Материал"
                      name="materialPriceItemId"
                      size="sm"
                      data={materialOptions.map((material) => ({
                        value: material.id,
                        label: material.label,
                      }))}
                      required
                    />
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                      <TextInput
                        label="Норма на единицу"
                        name="norm"
                        size="sm"
                        inputMode="decimal"
                        defaultValue="1"
                        required
                      />
                      <TextInput
                        label="Отходы, %"
                        name="waste"
                        size="sm"
                        inputMode="decimal"
                        defaultValue="0"
                      />
                      <TextInput
                        label="Закупочная цена, ₽"
                        name="cost"
                        size="sm"
                        inputMode="decimal"
                        placeholder="Как в прайсе"
                      />
                      <TextInput
                        label="Поставщик (необязательно)"
                        name="supplier"
                        size="sm"
                        placeholder="Как в прайсе"
                      />
                    </SimpleGrid>
                    <Button
                      type="submit"
                      size="sm"
                      w={{ base: "100%", sm: "auto" }}
                    >
                      Добавить материал
                    </Button>
                  </Stack>
                </Form>
              )}
            </DataPanel>
          </Box>
        ) : null}

        <Box id="usage">
          <DataPanel title="Где используется">
            {usage.length === 0 ? (
              <EmptyState
                icon={<IconFileText size={22} stroke={1.75} />}
                title="Пока не используется"
                description="Эта позиция пока не вставлена ни в одну смету. Изменение цены здесь не затронет уже созданные сметы."
              />
            ) : (
              <Stack gap={0}>
                {usage.map((entry, index) => (
                  <Box key={entry.estimateId + ":" + index}>
                    {index === 0 ? null : <Divider />}
                    <Stack gap={2} py="sm">
                      <Anchor
                        component={Link}
                        to={"/estimates/" + entry.estimateId}
                        size="sm"
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {entry.estimateTitle}
                      </Anchor>
                      <Text
                        size="sm"
                        c="dimmed"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {entry.sectionTitle} · {entry.itemName} ·{" "}
                        {entry.quantityLabel} {entry.unit}
                      </Text>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}
            <Text size="xs" c="dimmed">
              Сметы хранят собственные название, единицу и цену. Правка прайса
              не переписывает отправленные документы.
            </Text>
          </DataPanel>
        </Box>
      </PageGrid>
    </PageShell>
  );
}
