import {
  Alert,
  Badge,
  Button,
  Container,
  Divider,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { useState } from "react";
import {
  data,
  Form,
  isRouteErrorResponse,
  Link,
  useRouteError,
} from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates_.$id.procurement";
import { Notification } from "../components/Notification";
import { gateFeature } from "../lib/billing/entitlement.server";
import { FEATURE_GATE_COPY } from "../lib/billing/feature-copy";
import { requireUser } from "../lib/auth/session.server";
import { getEstimateForUser } from "../lib/estimates/estimates.server";
import { budgetVariantLabel } from "../lib/estimates/variants";
import {
  applyProcurementState,
  buildProcurementMaterials,
  groupProcurementRows,
  PROCUREMENT_STATUSES,
  PROCUREMENT_STATUS_LABELS,
  procurementCopyText,
  procurementStatusLabel,
  summarizeProcurement,
  parseProcurementItemInput,
  parseProcurementOfferInput,
  sortProcurementOffers,
  UNASSIGNED_CATEGORY,
  UNASSIGNED_SUPPLIER,
  type ProcurementOffer,
  type ProcurementRow,
} from "../lib/procurement/procurement";
import {
  addProcurementOffer,
  chooseProcurementOffer,
  deleteProcurementOffer,
  listProcurementState,
  loadProcurementCatalog,
  saveProcurementItem,
} from "../lib/procurement/procurement.server";
import { formatRub } from "../lib/utils/money";
import { formatQuantityMilli } from "../lib/utils/quantity";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: loaderData
        ? "Закупки: " + loaderData.estimate.title + " – Смета"
        : "Закупки – Смета",
    },
    {
      name: "description",
      content: "Список материалов к закупке и ручное сравнение цен поставщиков",
    },
  ];
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

type OfferView = ProcurementOffer & {
  id: string;
  priceLabel: string;
  isBest: boolean;
};

type RowExtras = {
  offers: OfferView[];
};

function offerViews(
  offers: readonly {
    id: string;
    supplier: string;
    priceMinor: number;
    note: string;
  }[],
): OfferView[] {
  const sorted = sortProcurementOffers(offers);
  const best =
    sorted.length > 1 && sorted[0]!.priceMinor < sorted[1]!.priceMinor
      ? sorted[0]!.priceMinor
      : null;

  return sorted.map((offer) => ({
    id: offer.id,
    supplier: offer.supplier,
    priceMinor: offer.priceMinor,
    note: offer.note,
    priceLabel: formatRub(offer.priceMinor),
    isBest: best !== null && offer.priceMinor === best,
  }));
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const estimate = await getEstimateForUser(user.id, params.id);

  if (!estimate) notFound();

  const gate = await gateFeature(user.id, "materials");

  if (gate.kind === "not_entitled") {
    throw new Response(FEATURE_GATE_COPY.materials.hint, {
      status: 403,
      statusText: "Forbidden",
    });
  }

  const allMaterialIds = new Set(
    estimate.sections.flatMap((section) =>
      section.items
        .filter((item) => item.kind === "material")
        .map((item) => item.id),
    ),
  );
  const priceIds = estimate.sections.flatMap((section) =>
    section.items.flatMap((item) =>
      item.kind === "material"
        ? [item.materialPriceItemId, item.priceItemId]
        : [],
    ),
  );
  const [state, catalog] = await Promise.all([
    listProcurementState(user.id, params.id),
    loadProcurementCatalog(user.id, priceIds),
  ]);
  const materials = buildProcurementMaterials(
    estimate.sections.map((section) => ({
      items: section.items.map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        kind: item.kind,
        parentItemId: item.parentItemId,
        quantityMilli: item.quantityMilli,
        normQuantityMilli: item.normQuantityMilli,
        wasteBasisPoints: item.wasteBasisPoints,
        costPriceMinor: item.costPriceMinor,
        variantGroup: item.variantGroup,
        materialPriceItemId: item.materialPriceItemId,
        priceItemId: item.priceItemId,
      })),
    })),
    estimate.activeVariant,
    catalog,
  );
  const saved = state.rows.filter(
    (row): row is typeof row & { itemId: string } => row.itemId !== null,
  );
  const rows = applyProcurementState(
    materials,
    saved.map((row) => ({
      itemId: row.itemId,
      status: row.status,
      quantityMilli: row.quantityMilli,
      supplier: row.supplier,
      note: row.note,
    })),
  );
  const groups = groupProcurementRows(rows);
  const summary = summarizeProcurement(rows);
  const stateByItem = new Map(saved.map((row) => [row.itemId, row] as const));
  const offersByState = new Map<string, typeof state.offers>();

  for (const offer of state.offers) {
    const list = offersByState.get(offer.procurementItemId) ?? [];

    list.push(offer);
    offersByState.set(offer.procurementItemId, list);
  }

  const extras: Record<string, RowExtras> = Object.fromEntries(
    rows.map((row) => {
      const rowState = stateByItem.get(row.id);

      return [
        row.id,
        {
          offers: rowState
            ? offerViews(offersByState.get(rowState.id) ?? [])
            : [],
        },
      ];
    }),
  );

  // A saved decision whose line is gone stays readable but is not part of the
  // live list or its total: it is shown under "removed from the estimate".
  const detached = state.rows
    .filter((row) => row.itemId === null || !allMaterialIds.has(row.itemId))
    .map((row) => ({
      id: row.id,
      name: row.snapshotName,
      unit: row.snapshotUnit,
      categoryLabel: row.snapshotCategory || UNASSIGNED_CATEGORY,
      supplierLabel:
        row.supplier ?? row.snapshotSupplier ?? UNASSIGNED_SUPPLIER,
      quantityLabel: formatQuantityMilli(row.snapshotQuantityMilli),
      statusLabel: procurementStatusLabel(row.status),
      note: row.note,
      offers: offerViews(offersByState.get(row.id) ?? []),
    }));

  return {
    estimate: {
      id: estimate.id,
      title: estimate.title,
      number: estimate.number,
      clientName: estimate.clientName,
      objectName: estimate.objectName,
    },
    variantLabel: budgetVariantLabel(estimate.activeVariant),
    groups,
    extras,
    detached,
    summary: {
      positions: summary.positions,
      planCostLabel: formatRub(summary.planCostMinor),
      costLabel: formatRub(summary.costMinor),
      differenceLabel: formatRub(Math.abs(summary.differenceMinor)),
      differenceMinor: summary.differenceMinor,
      counts: summary.counts,
    },
    copyText: procurementCopyText(
      estimate.title +
        " — закупки (" +
        budgetVariantLabel(estimate.activeVariant) +
        ")",
      groups,
    ),
  };
}

const intentSchema = z.enum([
  "save-procurement",
  "add-offer",
  "delete-offer",
  "choose-offer",
]);

function requiredId(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const gate = await gateFeature(user.id, "materials");

  if (gate.kind === "not_entitled") {
    return data(
      { error: FEATURE_GATE_COPY.materials.hint, feature: "materials" },
      { status: 402 },
    );
  }

  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const itemId = requiredId(formData, "itemId");

  if (intent.data === "delete-offer") {
    const offerId = requiredId(formData, "offerId");

    if (!offerId) {
      return data({ error: "Не выбрана цена поставщика." }, { status: 400 });
    }

    if (!(await deleteProcurementOffer(user.id, params.id, offerId))) {
      notFound();
    }

    return data({ ok: "Цена поставщика удалена." });
  }

  if (intent.data === "choose-offer") {
    const offerId = requiredId(formData, "offerId");

    if (!offerId) {
      return data({ error: "Не выбрана цена поставщика." }, { status: 400 });
    }

    if (!(await chooseProcurementOffer(user.id, params.id, offerId))) {
      notFound();
    }

    return data({ ok: "Поставщик выбран для этой позиции." });
  }

  if (!itemId) {
    return data({ error: "Не выбрана позиция закупки." }, { status: 400 });
  }

  if (intent.data === "add-offer") {
    const parsed = parseProcurementOfferInput(formData);

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    const added = await addProcurementOffer(
      user.id,
      params.id,
      itemId,
      parsed.value,
    );

    if (!added.ok) notFound();

    return data({ ok: "Цена поставщика добавлена." });
  }

  const parsed = parseProcurementItemInput(formData);

  if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

  const saved = await saveProcurementItem(
    user.id,
    params.id,
    itemId,
    parsed.value,
  );

  if (saved !== "ok") notFound();

  return data({ ok: "Отметка сохранена." });
}

function StatusCounts({
  counts,
}: {
  counts: Record<(typeof PROCUREMENT_STATUSES)[number], number>;
}) {
  return (
    <Group gap="xs" wrap="wrap">
      {PROCUREMENT_STATUSES.map((status) => (
        <Badge key={status} variant="light" color="gray">
          {PROCUREMENT_STATUS_LABELS[status]}: {counts[status]}
        </Badge>
      ))}
    </Group>
  );
}

function OfferList({
  offers,
  itemId,
  chosenSupplier,
}: {
  offers: OfferView[];
  itemId: string;
  chosenSupplier: string;
}) {
  if (offers.length === 0) return null;

  return (
    <Stack gap="xs" data-testid="procurement-offers">
      {offers.map((offer) => (
        <Paper key={offer.id} withBorder p="xs" radius="sm">
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Group gap="xs" wrap="wrap">
              <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                {offer.supplier}
              </Text>
              <Badge variant="light">{offer.priceLabel}</Badge>
              {offer.isBest ? (
                <Badge variant="light" color="green">
                  Лучшая цена
                </Badge>
              ) : null}
            </Group>
            <Group gap="xs" wrap="wrap">
              {offer.supplier === chosenSupplier ? (
                <Badge variant="light" color="teal">
                  Выбрано
                </Badge>
              ) : (
                <Form method="post">
                  <input type="hidden" name="intent" value="choose-offer" />
                  <input type="hidden" name="itemId" value={itemId} />
                  <input type="hidden" name="offerId" value={offer.id} />
                  <Button type="submit" variant="light" size="xs">
                    Выбрать
                  </Button>
                </Form>
              )}
              <Form method="post">
                <input type="hidden" name="intent" value="delete-offer" />
                <input type="hidden" name="itemId" value={itemId} />
                <input type="hidden" name="offerId" value={offer.id} />
                <Button type="submit" variant="subtle" color="red" size="xs">
                  Удалить
                </Button>
              </Form>
            </Group>
          </Group>
          {offer.note ? (
            <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {offer.note}
            </Text>
          ) : null}
        </Paper>
      ))}
    </Stack>
  );
}

function ProcurementRowCard({
  row,
  extras,
}: {
  row: ProcurementRow;
  extras: RowExtras;
}) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="procurement-item">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="wrap">
              <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                {row.name}
              </Text>
              {row.unit ? (
                <Text size="xs" c="dimmed">
                  {row.unit}
                </Text>
              ) : null}
              <Badge variant="light" color="gray">
                {row.categoryLabel}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed">
              По смете: {formatQuantityMilli(row.derivedQuantityMilli)}{" "}
              {row.unit}
              {row.supplierLabel !== UNASSIGNED_SUPPLIER
                ? " · " + row.supplierLabel
                : ""}
            </Text>
          </Stack>
          <Group gap="xs" wrap="wrap">
            <Badge variant="light">{row.statusLabel}</Badge>
            <Text fw={600} data-testid="procurement-row-cost">
              {formatRub(row.costMinor)}
            </Text>
          </Group>
        </Group>

        <Divider />

        <Form method="post" data-testid="procurement-form">
          <input type="hidden" name="intent" value="save-procurement" />
          <input type="hidden" name="itemId" value={row.id} />
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <NativeSelect
                key={"status-" + row.status}
                label="Статус"
                name="status"
                defaultValue={row.status}
                data={PROCUREMENT_STATUSES.map((status) => ({
                  value: status,
                  label: PROCUREMENT_STATUS_LABELS[status],
                }))}
                styles={{ input: { minHeight: 44 } }}
              />
              <TextInput
                key={"quantity-" + row.quantityInput}
                label="Количество"
                name="quantity"
                inputMode="decimal"
                defaultValue={row.quantityInput}
                description={
                  row.quantityOverridden
                    ? "Изменено вручную. Очистите поле, чтобы вернуться к количеству из сметы."
                    : "Пустое поле — количество из сметы."
                }
                styles={{ input: { minHeight: 44 } }}
              />
              <TextInput
                key={"supplier-" + (row.supplierOverride ?? "")}
                label="Поставщик"
                name="supplier"
                defaultValue={row.supplierOverride ?? ""}
                placeholder={row.supplier ?? "Не выбран"}
                description="Можно выбрать из цен ниже или вписать вручную."
                styles={{ input: { minHeight: 44 } }}
              />
              <Textarea
                key={"note-" + row.note}
                label="Заметка"
                name="note"
                defaultValue={row.note}
                autosize
                minRows={1}
                maxRows={4}
                placeholder="Например: другой цвет, ждать поставку"
                styles={{ input: { minHeight: 44 } }}
              />
            </SimpleGrid>
            <Group gap="sm" wrap="wrap">
              <Button type="submit" style={{ minHeight: 44 }}>
                Сохранить отметку
              </Button>
            </Group>
          </Stack>
        </Form>

        <Divider />

        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Text fw={600} size="sm">
              Цены поставщиков
            </Text>
            <Text size="xs" c="dimmed">
              Введены вручную
            </Text>
          </Group>

          <OfferList
            offers={extras.offers}
            itemId={row.id}
            chosenSupplier={row.supplierLabel}
          />

          <Form
            key={"offer-form-" + extras.offers.length}
            method="post"
            data-testid="procurement-offer-form"
          >
            <input type="hidden" name="intent" value="add-offer" />
            <input type="hidden" name="itemId" value={row.id} />
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <TextInput
                label="Поставщик"
                name="offerSupplier"
                placeholder="Название магазина"
                required
                styles={{ input: { minHeight: 44 } }}
              />
              <TextInput
                label="Цена за единицу, ₽"
                name="offerPrice"
                inputMode="decimal"
                placeholder="0"
                required
                styles={{ input: { minHeight: 44 } }}
              />
              <TextInput
                label="Комментарий"
                name="offerNote"
                placeholder="Срок, наличие, доставка"
                styles={{ input: { minHeight: 44 } }}
              />
            </SimpleGrid>
            <Group mt="sm">
              <Button type="submit" variant="light" style={{ minHeight: 44 }}>
                Добавить цену
              </Button>
            </Group>
          </Form>
        </Stack>
      </Stack>
    </Paper>
  );
}

function DetachedRowCard({
  row,
}: {
  row: {
    id: string;
    name: string;
    unit: string;
    categoryLabel: string;
    supplierLabel: string;
    quantityLabel: string;
    statusLabel: string;
    note: string;
    offers: OfferView[];
  };
}) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="procurement-detached">
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <Text fw={600} style={{ overflowWrap: "anywhere" }}>
            {row.name}
          </Text>
          <Badge variant="light" color="gray">
            Удалено из сметы
          </Badge>
          <Badge variant="light">{row.statusLabel}</Badge>
          <Badge variant="light" color="gray">
            {row.categoryLabel}
          </Badge>
        </Group>
        <Text size="sm">
          {row.quantityLabel} {row.unit} · {row.supplierLabel}
        </Text>
        {row.note ? (
          <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            {row.note}
          </Text>
        ) : null}
        <OfferList
          offers={row.offers}
          itemId={row.id}
          chosenSupplier={row.supplierLabel}
        />
        <Text size="xs" c="dimmed">
          Материал удалён из сметы, но отметка и цены сохранены. В итог закупок
          он не входит.
        </Text>
      </Stack>
    </Paper>
  );
}

export default function ProcurementPage({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const [copied, setCopied] = useState(false);
  const {
    estimate,
    variantLabel,
    groups,
    extras,
    detached,
    summary,
    copyText,
  } = loaderData;

  async function copyList() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Container
      size="lg"
      py={{ base: "xl", sm: 80 }}
      className="procurement-page"
      data-testid="procurement-page"
    >
      <Stack gap="lg">
        <Group
          justify="space-between"
          align="flex-start"
          gap="md"
          wrap="wrap"
          className="procurement-no-print"
        >
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
              Закупки: {estimate.title}
            </Title>
            <Text c="dimmed" size="sm">
              Вариант бюджета: {variantLabel}.
              {estimate.clientName
                ? " Заказчик: " + estimate.clientName + "."
                : ""}
              {estimate.objectName
                ? " Объект: " + estimate.objectName + "."
                : ""}{" "}
              Список и цены видны только вам.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              component={Link}
              to={"/estimates/" + estimate.id}
              variant="default"
              style={{ minHeight: 44 }}
            >
              К смете
            </Button>
            <Button variant="default" onClick={() => window.print()}>
              Печать
            </Button>
            <Button variant="default" onClick={copyList}>
              {copied ? "Скопировано" : "Копировать список"}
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

        <Alert
          color="blue"
          title="Сравнение цен — ручное"
          data-testid="procurement-manual-note"
        >
          Сервис не подключается к магазинам и не парсит их сайты. Цены
          поставщиков вы вводите сами, чтобы сравнить предложения по одной
          позиции. Проверяйте наличие и срок поставки у поставщика.
        </Alert>

        <Paper withBorder p="md" radius="md">
          <Stack gap="sm">
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Text fw={600}>Итог закупок</Text>
              <Text size="xs" c="dimmed">
                Позиций: {summary.positions}
              </Text>
            </Group>
            <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  План по материалам
                </Text>
                <Text fw={700} data-testid="procurement-plan-total">
                  {summary.planCostLabel}
                </Text>
              </Stack>
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  Итог по количествам
                </Text>
                <Text fw={700} data-testid="procurement-list-total">
                  {summary.costLabel}
                </Text>
              </Stack>
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  Разница с планом
                </Text>
                <Text
                  fw={700}
                  c={summary.differenceMinor === 0 ? undefined : "orange"}
                  data-testid="procurement-difference"
                >
                  {summary.differenceMinor === 0
                    ? "0 ₽"
                    : (summary.differenceMinor > 0 ? "+" : "−") +
                      summary.differenceLabel}
                </Text>
              </Stack>
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  Статусы
                </Text>
                <StatusCounts counts={summary.counts} />
              </Stack>
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              Итог по количествам сходится с материалами сметы, пока количество
              не изменено вручную. Закупочные цены и маржа не показываются
              заказчику: у него нет доступа к этой странице.
            </Text>
          </Stack>
        </Paper>

        {groups.length === 0 ? (
          <Paper withBorder p="xl" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                Материалов для закупки нет
              </Title>
              <Text size="sm" c="dimmed">
                В варианте «{variantLabel}» нет материалов. Добавьте их в смету
                или переключите вариант — здесь появятся позиции с количеством,
                рассчитанным по норме и отходам. Отметки сохраняются между
                изменениями сметы.
              </Text>
              <Button
                component={Link}
                to={"/estimates/" + estimate.id}
                variant="default"
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Вернуться в смету
              </Button>
            </Stack>
          </Paper>
        ) : (
          groups.map((group) => (
            <Paper
              key={group.supplierLabel}
              withBorder
              p="md"
              radius="md"
              data-testid="procurement-group"
            >
              <Stack gap="md">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <Title
                    order={2}
                    size="h5"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {group.supplierLabel}
                  </Title>
                  <Group gap="xs" wrap="wrap">
                    <Badge variant="light" color="gray">
                      Позиций: {group.positions}
                    </Badge>
                    <Text fw={600}>{formatRub(group.costMinor)}</Text>
                  </Group>
                </Group>

                {group.categories.map((category) => (
                  <Stack key={category.categoryLabel} gap="sm">
                    <Group justify="space-between" gap="sm" wrap="wrap">
                      <Text fw={600} size="sm" c="dimmed">
                        {category.categoryLabel}
                      </Text>
                      <Text size="sm" c="dimmed">
                        {formatRub(category.costMinor)}
                      </Text>
                    </Group>
                    {category.rows.map((row) => (
                      <ProcurementRowCard
                        key={row.id}
                        row={row}
                        extras={extras[row.id] ?? { offers: [] }}
                      />
                    ))}
                  </Stack>
                ))}
              </Stack>
            </Paper>
          ))
        )}

        {detached.length > 0 ? (
          <Stack gap="sm" data-testid="procurement-detached-list">
            <Title order={2} size="h5">
              Удалено из сметы
            </Title>
            <Text size="sm" c="dimmed">
              Эти материалы больше не входят в смету. Отметки и введённые цены
              сохранены, но в итог закупок не входят.
            </Text>
            {detached.map((row) => (
              <DetachedRowCard key={row.id} row={row} />
            ))}
          </Stack>
        ) : null}
      </Stack>
    </Container>
  );
}

/**
 * A direct visit keeps the server's 403 but still explains it: the purchase
 * list is part of the Про catalogue, and a downgraded account keeps its marks
 * without gaining the page.
 */
export function ErrorBoundary() {
  const error = useRouteError();
  const forbidden = isRouteErrorResponse(error) && error.status === 403;

  return (
    <Container size="sm" py={{ base: "xl", sm: 80 }}>
      <Alert
        color={forbidden ? "blue" : "red"}
        title={forbidden ? "Закупки" : "Не удалось открыть закупки"}
        data-testid={forbidden ? "procurement-forbidden" : undefined}
      >
        <Stack gap="sm">
          <Text size="sm">
            {forbidden
              ? FEATURE_GATE_COPY.materials.hint
              : "Обновите страницу или вернитесь к смете."}
          </Text>
          <Button
            component={Link}
            to="/estimates"
            variant="light"
            style={{ alignSelf: "flex-start", minHeight: 44 }}
          >
            К сметам
          </Button>
        </Stack>
      </Alert>
    </Container>
  );
}
