import {
  ActionIcon,
  Anchor,
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconArchive from "@tabler/icons-react/icons/IconArchive";
import IconArchiveOff from "@tabler/icons-react/icons/IconArchiveOff";
import IconListDetails from "@tabler/icons-react/icons/IconListDetails";
import IconSearchOff from "@tabler/icons-react/icons/IconSearchOff";
import IconStar from "@tabler/icons-react/icons/IconStar";
import IconStarFilled from "@tabler/icons-react/icons/IconStarFilled";
import { data, Form, Link } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.price-list._index";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireUser } from "../lib/auth/session.server";
import { parseBulkPriceItemInput } from "../lib/price-list/inputs";
import {
  isPriceItemKind,
  PRICE_ITEM_KINDS,
  priceItemKindLabel,
} from "../lib/price-list/price-items";
import {
  bulkUpdatePriceItems,
  listPriceItemCategories,
  listPriceItems,
  setPriceItemArchived,
  setPriceItemFavorite,
} from "../lib/price-list/price-items.server";
import { formatRub } from "../lib/utils/money";

const BULK_FORM_ID = "price-bulk-form";

export function meta() {
  return [
    { title: "Прайс-лист – Смета" },
    {
      name: "description",
      content: "Справочник работ и материалов с ценами и себестоимостью",
    },
  ];
}

function notFound(): never {
  throw new Response("Позиция прайса не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const url = new URL(request.url);
  const search = url.searchParams.get("q")?.trim() ?? "";
  const rawKind = url.searchParams.get("kind") ?? "";
  const kind = isPriceItemKind(rawKind) ? rawKind : "all";
  const category = url.searchParams.get("category")?.trim() ?? "";
  const includeArchived = url.searchParams.get("archived") === "1";
  const favoritesOnly = url.searchParams.get("favorites") === "1";

  const [items, categories] = await Promise.all([
    listPriceItems(user.id, {
      search,
      kind,
      category: category.length > 0 ? category : undefined,
      includeArchived,
      favoritesOnly,
    }),
    listPriceItemCategories(user.id),
  ]);

  return {
    filters: { search, kind, category, includeArchived, favoritesOnly },
    categories,
    items: items.map((item) => ({
      ...item,
      kindLabel: priceItemKindLabel(
        isPriceItemKind(item.kind) ? item.kind : "work",
      ),
      priceLabel: formatRub(item.priceMinor),
      costLabel: formatRub(item.costMinor),
    })),
  };
}

const intentSchema = z.enum([
  "favorite",
  "archive",
  "unarchive",
  "bulk-update",
]);

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  if (intent.data === "bulk-update") {
    const ids = formData
      .getAll("ids")
      .filter((value): value is string => typeof value === "string");

    if (ids.length === 0) {
      return data({ error: "Выберите хотя бы одну позицию." }, { status: 400 });
    }

    const parsed = parseBulkPriceItemInput(formData);

    if (!parsed.ok) {
      return data({ error: parsed.error }, { status: 400 });
    }

    // One foreign id means the whole batch is refused, not silently skipped.
    if ((await bulkUpdatePriceItems(user.id, ids, parsed.value)) === null) {
      notFound();
    }

    return data({ ok: `Изменено позиций: ${ids.length}.` });
  }

  const id = formData.get("id");

  if (typeof id !== "string" || id.length === 0) {
    return data({ error: "Не выбрана позиция." }, { status: 400 });
  }

  if (intent.data === "favorite") {
    const favorite = formData.get("favorite") === "1";

    if (!(await setPriceItemFavorite(user.id, id, favorite))) notFound();

    return data({
      ok: favorite ? "Позиция в избранном." : "Позиция убрана из избранного.",
    });
  }

  const archived = intent.data === "archive";

  if (!(await setPriceItemArchived(user.id, id, archived))) notFound();

  return data({ ok: archived ? "Позиция в архиве." : "Позиция возвращена." });
}

export default function PriceList({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { items, categories, filters } = loaderData;
  const categoryOptions = [
    { value: "", label: "Все категории" },
    ...categories.map((category) => ({ value: category, label: category })),
  ];
  const filtered = Boolean(
    filters.search || filters.category || filters.favoritesOnly,
  );

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Прайс-лист"
          description="Работы и материалы, которые можно вставить в смету в два клика."
          actions={
            <>
              <Button
                component={Link}
                to="/price-list/packages"
                variant="default"
              >
                Пакеты работ
              </Button>
              <Button
                component={Link}
                to="/price-list/import"
                variant="default"
              >
                Импорт из файла
              </Button>
              <Button component={Link} to="/price-list/new">
                Новая позиция
              </Button>
            </>
          }
        />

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
          title="Фильтры"
          description="Поиск по названию или категории, вид и архив."
        >
          <Form method="get" action="/price-list">
            <Stack gap="sm">
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                <TextInput
                  label="Поиск"
                  name="q"
                  size="sm"
                  defaultValue={filters.search}
                  placeholder="Название или категория"
                />
                <NativeSelect
                  label="Вид"
                  name="kind"
                  size="sm"
                  defaultValue={filters.kind}
                  data={[
                    { value: "all", label: "Все виды" },
                    ...PRICE_ITEM_KINDS.map((kind) => ({
                      value: kind,
                      label: priceItemKindLabel(kind),
                    })),
                  ]}
                />
                <NativeSelect
                  label="Категория"
                  name="category"
                  size="sm"
                  defaultValue={filters.category}
                  data={categoryOptions}
                />
              </SimpleGrid>
              <Group
                justify="space-between"
                align="center"
                gap="md"
                wrap="wrap"
              >
                <Group gap="lg" wrap="wrap">
                  <Checkbox
                    name="favorites"
                    value="1"
                    size="sm"
                    label="Только избранные"
                    defaultChecked={filters.favoritesOnly}
                  />
                  <Checkbox
                    name="archived"
                    value="1"
                    size="sm"
                    label="Показать архив"
                    defaultChecked={filters.includeArchived}
                  />
                </Group>
                <Group gap="sm" wrap="wrap">
                  <Button type="submit" size="sm" variant="default">
                    Найти
                  </Button>
                  <Button
                    component={Link}
                    to="/price-list"
                    size="sm"
                    variant="subtle"
                  >
                    Сбросить
                  </Button>
                </Group>
              </Group>
            </Stack>
          </Form>
        </DataPanel>

        {items.length > 0 ? (
          <DataPanel
            title="Массовое изменение выбранных позиций"
            description="Отметьте позиции галочками в списке. Пустое поле не меняет значение."
          >
            <Form method="post" id={BULK_FORM_ID}>
              <input type="hidden" name="intent" value="bulk-update" />
              <Stack gap="sm">
                <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
                  <TextInput
                    label="Новая цена, ₽"
                    name="price"
                    size="sm"
                    inputMode="decimal"
                    placeholder="Оставьте пустым, чтобы не менять"
                  />
                  <TextInput
                    label="Новая категория"
                    name="category"
                    size="sm"
                    placeholder="Оставьте пустым, чтобы не менять"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    style={{ alignSelf: "flex-end" }}
                  >
                    Применить к выбранным
                  </Button>
                </SimpleGrid>
              </Stack>
            </Form>
          </DataPanel>
        ) : null}

        {items.length === 0 ? (
          <EmptyState
            icon={
              filtered ? (
                <IconSearchOff size={22} stroke={1.75} />
              ) : (
                <IconListDetails size={22} stroke={1.75} />
              )
            }
            title={filtered ? "Ничего не найдено" : "Прайс-лист пока пуст"}
            description={
              filtered
                ? "Измените запрос или сбросьте фильтры."
                : "Добавьте первую работу или материал — потом вставляйте их в смету одной кнопкой."
            }
            actions={
              <Button component={Link} to="/price-list/new" variant="default">
                Добавить позицию
              </Button>
            }
          />
        ) : (
          <DataPanel
            title="Позиции"
            description="Откройте позицию, чтобы изменить цену, состав или посмотреть использование."
          >
            <Stack gap={0}>
              {items.map((item, index) => (
                <Box key={item.id}>
                  {index === 0 ? null : <Divider />}
                  <Group
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="md"
                    py="sm"
                  >
                    <Group
                      gap="sm"
                      align="flex-start"
                      wrap="nowrap"
                      style={{ minWidth: 0, flex: "1 1 260px" }}
                    >
                      <Checkbox
                        form={BULK_FORM_ID}
                        name="ids"
                        value={item.id}
                        size="sm"
                        mt={2}
                        aria-label={`Выбрать ${item.name}`}
                      />
                      <Stack gap={3} style={{ minWidth: 0 }}>
                        <Group gap="sm" wrap="wrap" align="center">
                          <Anchor
                            component={Link}
                            to={"/price-list/" + item.id}
                            fw={600}
                            style={{ overflowWrap: "anywhere" }}
                          >
                            {item.name}
                          </Anchor>
                          {item.favorite ? (
                            <Badge color="yellow" variant="light">
                              Избранное
                            </Badge>
                          ) : null}
                          {item.archivedAt ? (
                            <Badge color="gray" variant="light">
                              В архиве
                            </Badge>
                          ) : null}
                        </Group>

                        <Text
                          size="sm"
                          c="dimmed"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {item.kindLabel} · {item.category || "Без категории"}{" "}
                          · {item.priceLabel} / {item.unit}
                        </Text>
                        <Group gap="lg" wrap="wrap">
                          <Text size="sm" c="dimmed">
                            Себестоимость: {item.costLabel}
                          </Text>
                          <Anchor
                            component={Link}
                            to={`/price-list/${item.id}#usage`}
                            size="sm"
                          >
                            Используется: {item.usageCount}
                          </Anchor>
                        </Group>
                        {item.sku || item.supplier ? (
                          <Text
                            size="xs"
                            c="dimmed"
                            style={{ overflowWrap: "anywhere" }}
                          >
                            {item.sku ? `Артикул: ${item.sku}` : null}
                            {item.sku && item.supplier ? " · " : null}
                            {item.supplier
                              ? `Поставщик: ${item.supplier}`
                              : null}
                          </Text>
                        ) : null}
                      </Stack>
                    </Group>

                    <Group gap={2}>
                      <Form method="post">
                        <input type="hidden" name="intent" value="favorite" />
                        <input type="hidden" name="id" value={item.id} />
                        <input
                          type="hidden"
                          name="favorite"
                          value={item.favorite ? "0" : "1"}
                        />
                        <ActionIcon
                          type="submit"
                          variant="subtle"
                          size="lg"
                          color={item.favorite ? "yellow" : undefined}
                          aria-label={
                            item.favorite
                              ? "Убрать из избранного"
                              : "В избранное"
                          }
                          title={
                            item.favorite
                              ? "Убрать из избранного"
                              : "В избранное"
                          }
                        >
                          {item.favorite ? (
                            <IconStarFilled size={18} />
                          ) : (
                            <IconStar size={18} />
                          )}
                        </ActionIcon>
                      </Form>
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value={item.archivedAt ? "unarchive" : "archive"}
                        />
                        <input type="hidden" name="id" value={item.id} />
                        <ActionIcon
                          type="submit"
                          variant="subtle"
                          size="lg"
                          aria-label={
                            item.archivedAt ? "Вернуть из архива" : "В архив"
                          }
                          title={
                            item.archivedAt ? "Вернуть из архива" : "В архив"
                          }
                        >
                          {item.archivedAt ? (
                            <IconArchiveOff size={18} />
                          ) : (
                            <IconArchive size={18} />
                          )}
                        </ActionIcon>
                      </Form>
                    </Group>
                  </Group>
                </Box>
              ))}
            </Stack>
          </DataPanel>
        )}
      </PageGrid>
    </PageShell>
  );
}
