import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconAdjustments from "@tabler/icons-react/icons/IconAdjustments";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type {
  EditorActionData,
  ItemNumberDraft,
} from "../../lib/estimates/editor-types";
import {
  BUDGET_VARIANTS,
  BUDGET_VARIANT_LABELS,
} from "../../lib/estimates/variants";
import type { EstimateItemKind } from "../../lib/estimates/item-kind";
import { lineTotalMinor } from "../../lib/estimates/totals";
import { formatRublesInput, parseRubMinor } from "../../lib/utils/money";
import { parsePercentBp } from "../../lib/utils/percent";
import { parseQuantityMilli } from "../../lib/utils/quantity";
import { Notification } from "../Notification";
import { ITEM_NAME_LIST_ID, ITEM_UNIT_LIST_ID } from "./EstimateItemRow";
import type { ItemSuggestion } from "./EstimateItemRow";
import type { PriceItemPickerEntry } from "./PriceItemPicker";
import { InlineField } from "./InlineField";
import { SaveStatus } from "./SaveStatus";

/** The line as the editor body passes it: item data plus formatted labels. */
export type EstimateItemLineView = {
  id: string;
  name: string;
  unit: string;
  kind: EstimateItemKind;
  kindLabel: string;
  attached: boolean;
  clientVisible: boolean;
  variantGroup: "standard" | "comfort" | "premium" | null;
  variantGroupLabel: string;
  quantityInput: string;
  unitPriceInput: string;
  costInput: string;
  normInput: string;
  wasteInput: string;
  quantityMilli: number;
  unitPriceMinor: number;
  costPriceMinor: number;
  normQuantityMilli: number;
  wasteBasisPoints: number;
};

type ItemDraft = {
  name: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  cost: string;
  norm: string;
  waste: string;
};

function draftFromLine(item: EstimateItemLineView): ItemDraft {
  return {
    name: item.name,
    unit: item.unit,
    quantity: item.quantityInput,
    unitPrice: item.unitPriceInput,
    cost: item.costInput,
    norm: item.normInput,
    waste: item.wasteInput,
  };
}

function readVisibility(data: FormData): boolean {
  const values = data.getAll("clientVisible");

  if (values.length === 0) return true;

  return values.at(-1) === "1";
}

type EstimateItemLineProps = {
  estimateId: string;
  sectionId: string;
  item: EstimateItemLineView;
  index: number;
  suggestions: readonly ItemSuggestion[];
  priceItems: readonly PriceItemPickerEntry[];
  showCost: boolean;
  showVariant: boolean;
  showMaterials: boolean;
  action: string;
  totalLabel: string;
  /** Derived quantity of a material: shown, never typed. */
  quantityInput: string;
  onNumbersChange: (itemId: string, draft: ItemNumberDraft) => void;
};

/** One line: text that becomes a field on click, extras on a second line. */
export function EstimateItemLine({
  estimateId,
  sectionId,
  item,
  index,
  suggestions,
  priceItems,
  showCost,
  showVariant,
  showMaterials,
  action,
  totalLabel,
  quantityInput,
  onNumbersChange,
}: EstimateItemLineProps) {
  const fetcher = useFetcher<EditorActionData>();
  const rowAction = useFetcher<EditorActionData>();
  const attachAction = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const [draft, setDraft] = useState<ItemDraft>(() => draftFromLine(item));
  const error = fetcher.data?.error;
  const [extrasOpen, setExtrasOpen] = useState(false);
  const isMaterial = item.kind === "material";
  const attached = isMaterial && item.attached;
  const canHide = item.kind !== "work";
  const materialOptions = priceItems.filter(
    (entry) => entry.kind === "material",
  );
  // The toggle earns its place only when something is behind it.
  const hasExtras =
    showCost ||
    attached ||
    canHide ||
    (showMaterials && !isMaterial && materialOptions.length > 0);

  const reportNumbers = (next: ItemDraft) => {
    const form = autosave.formRef.current;
    const quantityMilli = parseQuantityMilli(next.quantity);
    const unitPriceMinor = parseRubMinor(next.unitPrice);
    const costPriceMinor = parseRubMinor(next.cost);
    const normQuantityMilli = parseQuantityMilli(next.norm);
    const wasteBasisPoints = parsePercentBp(next.waste);
    const clientVisible = form ? readVisibility(new FormData(form)) : true;

    try {
      if (quantityMilli !== null && unitPriceMinor !== null) {
        lineTotalMinor(quantityMilli, unitPriceMinor);
      }

      onNumbersChange(item.id, {
        quantityMilli,
        unitPriceMinor,
        costPriceMinor,
        normQuantityMilli,
        wasteBasisPoints,
        clientVisible,
      });
    } catch {
      onNumbersChange(item.id, {
        quantityMilli: null,
        unitPriceMinor: null,
        costPriceMinor: null,
        normQuantityMilli: null,
        wasteBasisPoints: null,
        clientVisible,
      });
    }
  };

  const update = (patch: Partial<ItemDraft>) => {
    const next = { ...draft, ...patch };

    setDraft(next);
    autosave.markDirty();
    autosave.schedule();
    reportNumbers(next);
  };

  const commit = () => {
    if (autosave.dirtyRef.current) autosave.submitNow();
  };

  /**
   * A name the owner has already billed fills the unit and the price when they
   * are still empty. The write waits for the next render, so the form carries
   * the filled values, not the old ones.
   */
  const commitName = () => {
    const typed = draft.name.trim().toLowerCase();
    const suggestion = suggestions.find(
      (entry) => entry.name.trim().toLowerCase() === typed,
    );

    if (!suggestion) {
      commit();
      return;
    }

    const unitEmpty = draft.unit.trim().length === 0;
    const priceIsPlaceholder =
      draft.unitPrice.trim().length === 0 ||
      parseRubMinor(draft.unitPrice) === 0;

    if (unitEmpty || priceIsPlaceholder) {
      const next = {
        ...draft,
        unit: unitEmpty ? suggestion.unit : draft.unit,
        unitPrice: priceIsPlaceholder
          ? formatRublesInput(suggestion.unitPriceMinor)
          : draft.unitPrice,
      };

      setDraft(next);
      autosave.markDirty();
      autosave.schedule();
      reportNumbers(next);
      return;
    }

    commit();
  };

  const actionButton = (
    intent: string,
    label: string,
    icon: ReactNode,
    extra: Record<string, string> = {},
    color?: "red",
  ) => (
    <rowAction.Form method="post" action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="estimateId" value={estimateId} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <input type="hidden" name="itemId" value={item.id} />
      {Object.entries(extra).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <ActionIcon
        type="submit"
        variant="subtle"
        color={color}
        size="lg"
        aria-label={label}
        title={label}
      >
        {icon}
      </ActionIcon>
    </rowAction.Form>
  );

  return (
    <Box
      style={{
        borderBottom: "1px solid var(--mantine-color-default-border)",
        paddingBlock: 2,
      }}
    >
      <Group gap={6} wrap="wrap" align="center">
        <form
          ref={autosave.formRef}
          method="post"
          action={action}
          data-draft-key={"item:" + item.id}
          onSubmit={(event) => {
            event.preventDefault();
            autosave.submitNow();
          }}
          style={{ flex: 1, minWidth: 0 }}
        >
          <input type="hidden" name="intent" value="save-item" />
          <input type="hidden" name="estimateId" value={estimateId} />
          <input type="hidden" name="sectionId" value={sectionId} />
          <input type="hidden" name="itemId" value={item.id} />

          <Group gap={6} wrap="wrap" align="center">
            <Text size="xs" c="dimmed" w={16} ta="right">
              {index + 1}
            </Text>

            <Group
              gap={4}
              wrap="nowrap"
              style={{ flex: "3 1 200px", minWidth: 0 }}
            >
              <InlineField
                name="name"
                value={draft.name}
                label="Название"
                placeholder="Название позиции"
                list={ITEM_NAME_LIST_ID}
                inputRole="textbox"
                style={{ flex: 1, minWidth: 0 }}
                onChange={(value) => update({ name: value })}
                onCommit={commitName}
              />
              {isMaterial ? (
                <Badge size="xs" variant="light" color="teal">
                  {item.kindLabel}
                </Badge>
              ) : null}
              {item.variantGroup ? (
                <Badge
                  size="xs"
                  variant="light"
                  color="blue"
                  data-testid="item-variant"
                >
                  {item.variantGroupLabel}
                </Badge>
              ) : null}
              {item.clientVisible ? null : (
                <Badge size="xs" variant="light" color="orange">
                  Скрыто от клиента
                </Badge>
              )}
            </Group>

            <InlineField
              name="unit"
              value={draft.unit}
              label="Единица"
              placeholder="ед."
              list={ITEM_UNIT_LIST_ID}
              style={{ flex: "0 1 76px", minWidth: 0 }}
              onChange={(value) => update({ unit: value })}
              onCommit={commit}
            />

            {attached ? (
              <>
                <input type="hidden" name="quantity" value={quantityInput} />
                <Text
                  size="sm"
                  c="dimmed"
                  ta="right"
                  aria-label="Количество материала"
                  style={{ flex: "0 1 84px", minWidth: 0 }}
                >
                  {quantityInput}
                </Text>
              </>
            ) : (
              <InlineField
                name="quantity"
                value={draft.quantity}
                label="Количество"
                placeholder="кол-во"
                numeric
                style={{ flex: "0 1 84px", minWidth: 0 }}
                onChange={(value) => update({ quantity: value })}
                onCommit={commit}
              />
            )}

            <InlineField
              name="unitPrice"
              value={draft.unitPrice}
              label="Цена, ₽"
              placeholder="цена"
              numeric
              style={{ flex: "0 1 96px", minWidth: 0 }}
              onChange={(value) => update({ unitPrice: value })}
              onCommit={commit}
            />

            <Text
              fw={600}
              size="sm"
              ta="right"
              style={{ width: 104, overflowWrap: "anywhere" }}
            >
              {totalLabel}
            </Text>
          </Group>

          <Box style={{ display: extrasOpen ? "block" : "none" }}>
            <Group gap="md" wrap="wrap" align="center" px={4} mt={2}>
              {showCost ? (
                <Group gap={4} wrap="nowrap">
                  <Text size="xs" c="dimmed">
                    Себестоимость, ₽
                  </Text>
                  <InlineField
                    name="cost"
                    value={draft.cost}
                    label="Себестоимость, ₽"
                    numeric
                    style={{ width: 96 }}
                    onChange={(value) => update({ cost: value })}
                    onCommit={commit}
                  />
                </Group>
              ) : null}

              {attached ? (
                <>
                  <Group gap={4} wrap="nowrap">
                    <Text size="xs" c="dimmed">
                      Норма на единицу
                    </Text>
                    <InlineField
                      name="norm"
                      value={draft.norm}
                      label="Норма на единицу"
                      numeric
                      style={{ width: 76 }}
                      onChange={(value) => update({ norm: value })}
                      onCommit={commit}
                    />
                  </Group>
                  <Group gap={4} wrap="nowrap">
                    <Text size="xs" c="dimmed">
                      Отходы, %
                    </Text>
                    <InlineField
                      name="waste"
                      value={draft.waste}
                      label="Отходы, %"
                      numeric
                      style={{ width: 64 }}
                      onChange={(value) => update({ waste: value })}
                      onCommit={commit}
                    />
                  </Group>
                </>
              ) : null}

              {canHide && showVariant ? (
                <NativeSelect
                  size="xs"
                  name="variantGroup"
                  aria-label="Вариант бюджета"
                  data={[
                    { value: "", label: "Общий для всех" },
                    ...BUDGET_VARIANTS.map((variant) => ({
                      value: variant,
                      label: BUDGET_VARIANT_LABELS[variant],
                    })),
                  ]}
                  defaultValue={item.variantGroup ?? ""}
                  onChange={() => {
                    autosave.markDirty();
                    autosave.schedule();
                  }}
                  onBlur={commit}
                  w={170}
                />
              ) : null}

              {canHide ? (
                <>
                  <input type="hidden" name="clientVisible" value="0" />
                  <Checkbox
                    size="xs"
                    name="clientVisible"
                    value="1"
                    defaultChecked={item.clientVisible}
                    label="Видно клиенту"
                    onChange={() => {
                      autosave.markDirty();
                      autosave.schedule();
                    }}
                  />
                </>
              ) : null}

              {autosave.saving || error ? (
                <SaveStatus saving={autosave.saving} error={error} />
              ) : null}
            </Group>
          </Box>

          <Button type="submit" variant="default" className="no-js-only">
            Сохранить позицию
          </Button>
        </form>

        <Group gap={2} wrap="nowrap">
          {hasExtras ? (
            <ActionIcon
              type="button"
              variant={extrasOpen ? "light" : "subtle"}
              color="gray"
              size="lg"
              onClick={() => setExtrasOpen((current) => !current)}
              aria-expanded={extrasOpen}
              aria-label="Дополнительные поля позиции"
              title="Себестоимость, вариант бюджета, видимость, материалы"
            >
              <IconAdjustments size={18} stroke={2} />
            </ActionIcon>
          ) : null}
          {actionButton(
            "move-item",
            "Переместить позицию выше",
            <IconArrowUp size={18} stroke={2} />,
            { direction: "up" },
          )}
          {actionButton(
            "move-item",
            "Переместить позицию ниже",
            <IconArrowDown size={18} stroke={2} />,
            { direction: "down" },
          )}
          {actionButton(
            "duplicate-item",
            "Дублировать позицию",
            <IconCopy size={18} stroke={2} />,
          )}
          {actionButton(
            "delete-item",
            "Удалить позицию",
            <IconTrash size={18} stroke={2} />,
            {},
            "red",
          )}
        </Group>
      </Group>

      {error ? (
        <Notification
          type="error"
          title="Позиция не сохранена"
          message={
            error +
            " Изменения остались в полях — исправьте значение и попробуйте снова."
          }
          resetKey={fetcher.data}
        />
      ) : null}

      {!isMaterial && showMaterials && materialOptions.length > 0 ? (
        <details>
          <summary
            style={{
              display: "flex",
              alignItems: "center",
              cursor: "pointer",
              fontWeight: 600,
              paddingInline: 4,
            }}
          >
            Материалы работы
          </summary>
          <Paper withBorder p="sm" radius="sm" mt="xs">
            <attachAction.Form method="post" action={action}>
              <input type="hidden" name="intent" value="attach-material" />
              <input type="hidden" name="estimateId" value={estimateId} />
              <input type="hidden" name="sectionId" value={sectionId} />
              <input type="hidden" name="itemId" value={item.id} />
              <Stack gap="sm">
                <NativeSelect
                  label="Материал в работу"
                  name="materialPriceItemId"
                  data={materialOptions.map((entry) => ({
                    value: entry.id,
                    label: entry.name + " · " + entry.priceLabel,
                  }))}
                  required
                />
                <Group grow align="flex-end" gap="sm" wrap="wrap">
                  <TextInput
                    label="Норма материала"
                    name="norm"
                    inputMode="decimal"
                    defaultValue="1"
                    required
                  />
                  <TextInput
                    label="Отходы материала, %"
                    name="waste"
                    inputMode="decimal"
                    defaultValue="0"
                  />
                </Group>
                <Button
                  type="submit"
                  variant="light"
                  loading={attachAction.state !== "idle"}
                  w={{ base: "100%", sm: "auto" }}
                >
                  Добавить материал
                </Button>
                {attachAction.data?.error ? (
                  <Text size="sm" c="red">
                    {attachAction.data.error}
                  </Text>
                ) : null}
              </Stack>
            </attachAction.Form>
          </Paper>
        </details>
      ) : null}
    </Box>
  );
}
