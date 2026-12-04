import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Grid,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import type { ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type {
  EditorActionData,
  ItemNumberDraft,
} from "../../lib/estimates/editor-types";
import type { HistorySuggestion } from "../../lib/estimates/history";
import type { EstimateItemKind } from "../../lib/estimates/item-kind";
import {
  BUDGET_VARIANTS,
  BUDGET_VARIANT_LABELS,
  type BudgetVariant,
} from "../../lib/estimates/variants";
import { lineTotalMinor } from "../../lib/estimates/totals";
import { formatRublesInput, parseRubMinor } from "../../lib/utils/money";
import { parsePercentBp } from "../../lib/utils/percent";
import {
  formatQuantityMilli,
  parseQuantityMilli,
} from "../../lib/utils/quantity";
import { Notification } from "../Notification";
import type { PriceItemPickerEntry } from "./PriceItemPicker";
import { SaveStatus } from "./SaveStatus";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

// A datalist input maps to the combobox role. The name field keeps role
// "textbox": the suggestions are an optional helper, and the field is still a
// plain text input, which is what a screen reader and the keyboard should meet.
/* oxlint-disable jsx-a11y/prefer-tag-over-role */

/**
 * The editor renders one datalist per page; every row points at it.
 */
export const ITEM_NAME_LIST_ID = "estimate-item-names";
export const ITEM_UNIT_LIST_ID = "estimate-item-units";

/**
 * Write a value into an input the way a person would. Mantine keeps its own
 * state for an input, so a bare DOM assignment is undone by the next render;
 * the input event runs the normal onChange path and marks the form dirty.
 */
function applyInputValue(field: HTMLInputElement, value: string): void {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** What a row needs from a history row: the count stays on the server side. */
export type ItemSuggestion = Pick<
  HistorySuggestion,
  "name" | "unit" | "unitPriceMinor"
>;

export type EstimateItemView = {
  id: string;
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
  quantityInput: string;
  unitPriceInput: string;
  kind: EstimateItemKind;
  kindLabel: string;
  attached: boolean;
  costPriceMinor: number;
  costInput: string;
  costLabel: string;
  normQuantityMilli: number;
  normInput: string;
  wasteBasisPoints: number;
  wasteInput: string;
  clientVisible: boolean;
  /** standard | comfort | premium, or null for a line common to every offer. */
  variantGroup: BudgetVariant | null;
  variantGroupLabel: string;
};

type ItemRowProps = {
  estimateId: string;
  sectionId: string;
  item: EstimateItemView;
  index: number;
  suggestions: readonly ItemSuggestion[];
  priceItems: readonly PriceItemPickerEntry[];
  /** False for a role that may not see cost or margin. */
  showCost?: boolean;
  /** False when the plan has no budget variants. */
  showVariant?: boolean;
  /** False when the plan has no material library. */
  showMaterials?: boolean;
  action: string;
  totalLabel: string;
  quantityInput: string;
  onNumbersChange: (itemId: string, draft: ItemNumberDraft) => void;
};

function readVisibility(data: FormData): boolean {
  const values = data.getAll("clientVisible");

  if (values.length === 0) return true;

  return values.at(-1) === "1";
}

/**
 * One line. The numeric fields report every keystroke to the editor, which
 * recomputes the whole document optimistically with the same pure module the
 * server uses. The row itself saves on a short debounce and on blur.
 *
 * A material attached to a work shows its derived quantity instead of an
 * input; its norm, waste, purchase price and visibility stay editable. A work
 * can attach a material from the owner's catalogue without leaving the row.
 */
export function EstimateItemRow({
  estimateId,
  sectionId,
  item,
  index,
  suggestions,
  priceItems,
  showCost = true,
  showVariant = true,
  showMaterials = true,
  action,
  totalLabel,
  quantityInput,
  onNumbersChange,
}: ItemRowProps) {
  const fetcher = useFetcher<EditorActionData>();
  const rowAction = useFetcher<EditorActionData>();
  const attachAction = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const error = fetcher.data?.error;
  const isMaterial = item.kind === "material";
  const attached = isMaterial && item.attached;
  const canHide = item.kind !== "work";
  const materialOptions = priceItems.filter(
    (entry) => entry.kind === "material",
  );

  const reportNumbers = () => {
    const form = autosave.formRef.current;
    if (!form) return;

    const data = new FormData(form);
    const quantityMilli = parseQuantityMilli(data.get("quantity"));
    const unitPriceMinor = parseRubMinor(data.get("unitPrice"));
    const costPriceMinor = parseRubMinor(data.get("cost"));
    const normQuantityMilli = parseQuantityMilli(data.get("norm"));
    const wasteBasisPoints = parsePercentBp(data.get("waste"));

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
        clientVisible: readVisibility(data),
      });
    } catch {
      onNumbersChange(item.id, {
        quantityMilli: null,
        unitPriceMinor: null,
        costPriceMinor: null,
        normQuantityMilli: null,
        wasteBasisPoints: null,
        clientVisible: readVisibility(data),
      });
    }
  };

  const change = () => {
    autosave.markDirty();
    autosave.schedule();
    reportNumbers();
  };

  /**
   * A name the user has already billed fills the two fields that carry no real
   * value yet: an empty unit, or the zero price a new line starts with. A unit
   * and a price that have already been typed in stay exactly as they are.
   */
  const fillFromHistory = () => {
    const form = autosave.formRef.current;
    if (!form) return false;

    const nameField = form.elements.namedItem("name");
    const unitField = form.elements.namedItem("unit");
    const priceField = form.elements.namedItem("unitPrice");

    if (
      !(nameField instanceof HTMLInputElement) ||
      !(unitField instanceof HTMLInputElement) ||
      !(priceField instanceof HTMLInputElement)
    ) {
      return false;
    }

    const typed = nameField.value.trim().toLowerCase();
    const suggestion = suggestions.find(
      (entry) => entry.name.trim().toLowerCase() === typed,
    );

    if (!suggestion) return false;

    const priceTyped = priceField.value.trim();
    const priceIsPlaceholder =
      priceTyped.length === 0 || parseRubMinor(priceTyped) === 0;
    const unitIsEmpty = unitField.value.trim().length === 0;

    if (unitIsEmpty || priceIsPlaceholder) {
      applyInputValue(unitField, suggestion.unit);
    }

    if (priceIsPlaceholder) {
      applyInputValue(priceField, formatRublesInput(suggestion.unitPriceMinor));
    }

    return true;
  };

  const changeName = () => {
    fillFromHistory();
    change();
  };

  /**
   * Phone-speed quantity without opening the keyboard: +1 for another unit
   * and ×2 for a doubled surface. The same parser and formatter as typed
   * input are used, so the stored thousandths never go through a float.
   */
  const bumpQuantity = (mode: "one" | "double") => {
    const form = autosave.formRef.current;
    if (!form) return;

    const input = form.elements.namedItem("quantity");

    if (!(input instanceof HTMLInputElement)) return;

    const current = parseQuantityMilli(input.value) ?? 0;
    const next = mode === "one" ? current + 1000 : current * 2;

    if (!Number.isSafeInteger(next)) return;

    input.value = formatQuantityMilli(next);
    change();
  };

  const blur = () => {
    if (autosave.dirtyRef.current) autosave.submitNow();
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
        style={{ minHeight: 44, minWidth: 44 }}
      >
        {icon}
      </ActionIcon>
    </rowAction.Form>
  );

  return (
    <Paper withBorder p="sm" radius="sm">
      <Stack gap="sm">
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Group gap="xs" wrap="wrap">
            <Text size="xs" c="dimmed">
              Позиция {index + 1}
            </Text>
            <Badge variant="light" color={isMaterial ? "teal" : "gray"}>
              {item.kindLabel}
            </Badge>
            {canHide ? (
              <Badge
                variant="light"
                color={item.variantGroup ? "blue" : "gray"}
                data-testid="item-variant"
              >
                {item.variantGroupLabel}
              </Badge>
            ) : null}
            {item.clientVisible ? null : (
              <Badge variant="light" color="orange">
                Скрыто от клиента
              </Badge>
            )}
          </Group>
          <Group gap={2}>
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

        <form
          ref={autosave.formRef}
          method="post"
          action={action}
          data-draft-key={"item:" + item.id}
          onSubmit={(event) => {
            event.preventDefault();
            autosave.submitNow();
          }}
        >
          <input type="hidden" name="intent" value="save-item" />
          <input type="hidden" name="estimateId" value={estimateId} />
          <input type="hidden" name="sectionId" value={sectionId} />
          <input type="hidden" name="itemId" value={item.id} />

          <Grid gap="sm" align="end">
            <Grid.Col span={{ base: 12, sm: 4 }}>
              <TextInput
                label="Название"
                name="name"
                defaultValue={item.name}
                list={ITEM_NAME_LIST_ID}
                role="textbox"
                onChange={changeName}
                onBlur={blur}
                styles={TOUCH_INPUT}
                required
              />
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 2 }}>
              <TextInput
                label="Единица"
                name="unit"
                defaultValue={item.unit}
                list={ITEM_UNIT_LIST_ID}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                required
              />
            </Grid.Col>
            <Grid.Col span={{ base: 6, sm: 2 }}>
              {attached ? (
                <TextInput
                  label="Количество материала"
                  name="quantity"
                  value={quantityInput}
                  readOnly
                  styles={TOUCH_INPUT}
                />
              ) : (
                <>
                  <TextInput
                    label="Количество"
                    name="quantity"
                    inputMode="decimal"
                    defaultValue={item.quantityInput}
                    onChange={change}
                    onBlur={blur}
                    styles={TOUCH_INPUT}
                    required
                  />
                  <Group gap={4} mt={4} wrap="nowrap">
                    <Button
                      type="button"
                      variant="light"
                      size="compact-sm"
                      onClick={() => bumpQuantity("one")}
                      aria-label="Увеличить количество на 1"
                      style={{ minHeight: 44 }}
                    >
                      +1
                    </Button>
                    <Button
                      type="button"
                      variant="light"
                      size="compact-sm"
                      onClick={() => bumpQuantity("double")}
                      aria-label="Удвоить количество"
                      style={{ minHeight: 44 }}
                    >
                      ×2
                    </Button>
                  </Group>
                </>
              )}
            </Grid.Col>
            <Grid.Col span={{ base: 6, sm: 2 }}>
              <TextInput
                label="Цена, ₽"
                name="unitPrice"
                inputMode="decimal"
                defaultValue={item.unitPriceInput}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                required
              />
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 2 }}>
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  Сумма
                </Text>
                <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                  {totalLabel}
                </Text>
              </Stack>
            </Grid.Col>
          </Grid>

          <Grid gap="sm" align="end" mt="sm">
            {showCost ? (
              <Grid.Col span={{ base: 6, sm: 3 }}>
                <TextInput
                  label="Себестоимость, ₽"
                  name="cost"
                  inputMode="decimal"
                  defaultValue={item.costInput}
                  onChange={change}
                  onBlur={blur}
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
            ) : null}
            {attached ? (
              <>
                <Grid.Col span={{ base: 6, sm: 3 }}>
                  <TextInput
                    label="Норма на единицу"
                    name="norm"
                    inputMode="decimal"
                    defaultValue={item.normInput}
                    onChange={change}
                    onBlur={blur}
                    styles={TOUCH_INPUT}
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 6, sm: 3 }}>
                  <TextInput
                    label="Отходы, %"
                    name="waste"
                    inputMode="decimal"
                    defaultValue={item.wasteInput}
                    onChange={change}
                    onBlur={blur}
                    styles={TOUCH_INPUT}
                  />
                </Grid.Col>
              </>
            ) : null}
            {canHide && showVariant ? (
              <Grid.Col span={{ base: 12, sm: 3 }}>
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
                  onChange={change}
                  onBlur={blur}
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
            ) : null}
            {canHide ? (
              <Grid.Col span={{ base: 12, sm: 3 }}>
                <input type="hidden" name="clientVisible" value="0" />
                <Checkbox
                  name="clientVisible"
                  value="1"
                  defaultChecked={item.clientVisible}
                  label="Видно клиенту"
                  onChange={change}
                  styles={{ input: { minHeight: 24, minWidth: 24 } }}
                />
              </Grid.Col>
            ) : null}
          </Grid>

          <Stack gap={4} align="flex-start" mt="sm">
            <Button type="submit" variant="default" className="no-js-only">
              Сохранить позицию
            </Button>
            <SaveStatus saving={autosave.saving} error={error} />
          </Stack>
        </form>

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
                minHeight: 44,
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
                    styles={TOUCH_INPUT}
                    required
                  />
                  <Group grow align="flex-end" gap="sm" wrap="wrap">
                    <TextInput
                      label="Норма материала"
                      name="norm"
                      inputMode="decimal"
                      defaultValue="1"
                      styles={TOUCH_INPUT}
                      required
                    />
                    <TextInput
                      label="Отходы материала, %"
                      name="waste"
                      inputMode="decimal"
                      defaultValue="0"
                      styles={TOUCH_INPUT}
                    />
                  </Group>
                  <Button
                    type="submit"
                    variant="light"
                    loading={attachAction.state !== "idle"}
                    style={{ minHeight: 44 }}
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
      </Stack>
    </Paper>
  );
}
