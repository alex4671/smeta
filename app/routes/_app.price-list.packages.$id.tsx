import {
  Badge,
  Button,
  Container,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/_app.price-list.packages.$id";
import { Notification } from "../components/Notification";
import { requireUser } from "../lib/auth/session.server";
import {
  parsePackageQuantity,
  parsePricePackageMeta,
} from "../lib/price-list/package-inputs";
import { estimateItemKindLabel } from "../lib/estimates/item-kind";
import {
  BUDGET_VARIANTS,
  BUDGET_VARIANT_LABELS,
  isBudgetVariant,
  readVariantGroup,
  variantGroupLabel,
} from "../lib/estimates/variants";
import { listPriceItems } from "../lib/price-list/price-items.server";
import {
  addPricePackageLine,
  deletePricePackage,
  getPricePackageForUser,
  removePricePackageLine,
  updatePricePackage,
  updatePricePackageLineQuantity,
} from "../lib/price-list/packages.server";
import { packageTotalMinor } from "../lib/price-list/packages.server";
import { lineTotalMinor } from "../lib/estimates/totals";
import { formatRub } from "../lib/utils/money";
import { formatQuantityMilli } from "../lib/utils/quantity";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

function notFound(): never {
  throw new Response("Пакет не найден", {
    status: 404,
    statusText: "Not Found",
  });
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData.package.name + " – пакет работ – Смета" },
    {
      name: "description",
      content: "Состав пакета работ и количеств для вставки в смету",
    },
  ];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const found = await getPricePackageForUser(user.id, params.id);

  if (!found) notFound();

  const priceItems = await listPriceItems(user.id, { includeArchived: true });

  return {
    package: {
      ...found,
      items: found.items.map((item) => ({
        ...item,
        kindLabel: estimateItemKindLabel(item.kind),
        variantGroup: readVariantGroup(item.variantGroup),
        variantGroupLabel: variantGroupLabel(item.variantGroup),
        quantityInput: formatQuantityMilli(item.quantityMilli),
        priceLabel: formatRub(item.unitPriceMinor),
        costLabel: formatRub(item.costPriceMinor),
        totalLabel: formatRub(
          lineTotalMinor(item.quantityMilli, item.unitPriceMinor),
        ),
      })),
      totalLabel: formatRub(packageTotalMinor(found.items)),
    },
    priceItems: priceItems.map((item) => ({
      id: item.id,
      label:
        item.name +
        " · " +
        formatRub(item.priceMinor) +
        " / " +
        item.unit +
        (item.archivedAt ? " (в архиве)" : ""),
    })),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "delete") {
    if (!(await deletePricePackage(user.id, params.id))) notFound();

    throw redirect("/price-list/packages");
  }

  if (intent === "add-line") {
    const priceItemId = formData.get("priceItemId");
    const parsed = parsePackageQuantity(formData);

    if (typeof priceItemId !== "string" || priceItemId.length === 0) {
      return data({ error: "Выберите позицию прайса." }, { status: 400 });
    }

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    if (
      !(await addPricePackageLine(
        user.id,
        params.id,
        priceItemId,
        parsed.value,
      ))
    ) {
      notFound();
    }

    return data({ ok: "Строка добавлена в пакет." });
  }

  if (intent === "save-line") {
    const lineId = formData.get("lineId");
    const parsed = parsePackageQuantity(formData);
    const rawVariant = formData.get("variantGroup");

    if (typeof lineId !== "string" || lineId.length === 0) {
      return data({ error: "Не выбрана строка." }, { status: 400 });
    }

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    if (
      rawVariant !== null &&
      rawVariant !== "" &&
      !isBudgetVariant(rawVariant)
    ) {
      return data({ error: "Неизвестный вариант бюджета." }, { status: 400 });
    }

    const variantGroup =
      rawVariant === null
        ? undefined
        : isBudgetVariant(rawVariant)
          ? rawVariant
          : null;

    if (
      !(await updatePricePackageLineQuantity(
        user.id,
        params.id,
        lineId,
        parsed.value,
        variantGroup,
      ))
    ) {
      notFound();
    }

    return data({ ok: "Количество сохранено." });
  }

  if (intent === "remove-line") {
    const lineId = formData.get("lineId");

    if (
      typeof lineId !== "string" ||
      !(await removePricePackageLine(user.id, params.id, lineId))
    ) {
      notFound();
    }

    return data({ ok: "Строка убрана из пакета." });
  }

  if (intent !== "save") {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const parsed = parsePricePackageMeta(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  if (!(await updatePricePackage(user.id, params.id, parsed.value))) {
    notFound();
  }

  return data({ ok: "Пакет сохранён." });
}

export default function PricePackageDetail({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { package: entry, priceItems } = loaderData;

  return (
    <Container size="md" py={{ base: "xl", sm: 80 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              {entry.name}
            </Title>
            <Group gap="xs" wrap="wrap">
              {entry.category ? (
                <Badge variant="light" color="gray">
                  {entry.category}
                </Badge>
              ) : null}
              <Badge variant="light">Строк: {entry.items.length}</Badge>
            </Group>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to="/price-list/packages"
              variant="default"
              style={{ minHeight: 44 }}
            >
              К пакетам
            </Button>
            <Button
              component={Link}
              to="/price-list"
              variant="subtle"
              style={{ minHeight: 44 }}
            >
              Прайс-лист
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
          <Form method="post">
            <Stack gap="md">
              <input type="hidden" name="intent" value="save" />
              <TextInput
                label="Название"
                name="name"
                defaultValue={entry.name}
                required
                maxLength={120}
                styles={TOUCH_INPUT}
              />
              <Textarea
                label="Описание (необязательно)"
                name="description"
                defaultValue={entry.description}
                autosize
                minRows={2}
                maxLength={1000}
              />
              <TextInput
                label="Категория (необязательно)"
                name="category"
                defaultValue={entry.category}
                maxLength={100}
                styles={TOUCH_INPUT}
              />
              <Button
                type="submit"
                style={{ minHeight: 44 }}
                w={{ base: "100%", sm: "auto" }}
              >
                Сохранить пакет
              </Button>
            </Stack>
          </Form>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h5">
                Строки пакета
              </Title>
              <Text size="sm" c="dimmed">
                Пакет хранит название, единицу, цену и себестоимость на момент
                добавления. Правка прайса не меняет сохранённый пакет.
              </Text>
            </Stack>

            {entry.items.length === 0 ? (
              <Text size="sm" c="dimmed">
                В пакете пока нет строк. Добавьте позиции из прайса ниже или
                сохраните раздел сметы как пакет.
              </Text>
            ) : (
              <Stack gap="xs">
                {entry.items.map((item) => (
                  <Paper key={item.id} withBorder p="sm" radius="sm">
                    <Stack gap="xs">
                      <Group
                        justify="space-between"
                        align="flex-start"
                        wrap="wrap"
                        gap="sm"
                      >
                        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                          <Group gap="xs" wrap="wrap">
                            <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                              {item.name}
                            </Text>
                            <Badge variant="light" color="gray">
                              {item.kindLabel}
                            </Badge>
                            {item.kindLabel !== "Работа" ? (
                              <Badge variant="light" color="blue">
                                Вариант: {item.variantGroupLabel}
                              </Badge>
                            ) : null}
                            {item.archived ? (
                              <Badge variant="light" color="orange">
                                Позиция в архиве
                              </Badge>
                            ) : null}
                            {item.clientVisible ? null : (
                              <Badge variant="light" color="orange">
                                Скрыто от клиента
                              </Badge>
                            )}
                          </Group>
                          <Text size="sm" c="dimmed">
                            {item.priceLabel} / {item.unit} · {item.totalLabel}{" "}
                            · себестоимость {item.costLabel}
                          </Text>
                        </Stack>
                        <Form method="post">
                          <input
                            type="hidden"
                            name="intent"
                            value="remove-line"
                          />
                          <input type="hidden" name="lineId" value={item.id} />
                          <Button
                            type="submit"
                            variant="subtle"
                            color="red"
                            style={{ minHeight: 44 }}
                          >
                            Убрать
                          </Button>
                        </Form>
                      </Group>
                      <Form method="post">
                        <input type="hidden" name="intent" value="save-line" />
                        <input type="hidden" name="lineId" value={item.id} />
                        <Group align="flex-end" gap="sm" wrap="wrap">
                          <TextInput
                            label="Количество"
                            name="quantity"
                            inputMode="decimal"
                            defaultValue={item.quantityInput}
                            styles={TOUCH_INPUT}
                            required
                          />
                          <NativeSelect
                            label="Вариант бюджета"
                            name="variantGroup"
                            data={[
                              { value: "", label: "Общий для всех" },
                              ...BUDGET_VARIANTS.map((variant) => ({
                                value: variant,
                                label: BUDGET_VARIANT_LABELS[variant],
                              })),
                            ]}
                            defaultValue={item.variantGroup ?? ""}
                            styles={TOUCH_INPUT}
                          />
                          <Button
                            type="submit"
                            variant="default"
                            style={{ minHeight: 44 }}
                          >
                            Сохранить количество
                          </Button>
                        </Group>
                      </Form>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}

            {priceItems.length === 0 ? (
              <Text size="sm" c="dimmed">
                В прайсе нет позиций.{" "}
                <Link to="/price-list/new">Добавьте первую</Link>.
              </Text>
            ) : (
              <Form key={loaderData.package.items.length} method="post">
                <input type="hidden" name="intent" value="add-line" />
                <Stack gap="sm">
                  <NativeSelect
                    label="Позиция прайса"
                    name="priceItemId"
                    data={priceItems.map((item) => ({
                      value: item.id,
                      label: item.label,
                    }))}
                    styles={TOUCH_INPUT}
                    required
                  />
                  <Group align="flex-end" gap="sm" wrap="wrap">
                    <TextInput
                      label="Количество"
                      name="quantity"
                      inputMode="decimal"
                      defaultValue="1"
                      styles={TOUCH_INPUT}
                      required
                    />
                    <Button type="submit" style={{ minHeight: 44 }}>
                      Добавить строку
                    </Button>
                  </Group>
                </Stack>
              </Form>
            )}
          </Stack>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Group justify="space-between" gap="md" wrap="wrap">
            <Text fw={600}>Итого пакета</Text>
            <Text fw={700} size="xl" data-testid="package-total">
              {loaderData.package.totalLabel}
            </Text>
          </Group>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Form
            method="post"
            onSubmit={(event) => {
              if (
                !window.confirm(
                  "Удалить пакет? Уже вставленные в сметы строки останутся.",
                )
              ) {
                event.preventDefault();
              }
            }}
          >
            <input type="hidden" name="intent" value="delete" />
            <Stack gap="sm">
              <Text fw={600} size="sm">
                Удалить пакет
              </Text>
              <Text size="xs" c="dimmed">
                Уже вставленные в сметы строки останутся: они хранят собственные
                копии.
              </Text>
              <Button
                type="submit"
                variant="light"
                color="red"
                style={{ minHeight: 44 }}
                w={{ base: "100%", sm: "auto" }}
              >
                Удалить пакет
              </Button>
            </Stack>
          </Form>
        </Paper>
      </Stack>
    </Container>
  );
}
