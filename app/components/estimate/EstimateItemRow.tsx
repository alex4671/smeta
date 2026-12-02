import {
  ActionIcon,
  Button,
  Grid,
  Group,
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
import type { EditorActionData } from "../../lib/estimates/editor-types";
import type { HistorySuggestion } from "../../lib/estimates/history";
import { lineTotalMinor } from "../../lib/estimates/totals";
import { formatRublesInput, parseRubMinor } from "../../lib/utils/money";
import {
  formatQuantityMilli,
  parseQuantityMilli,
} from "../../lib/utils/quantity";
import { Notification } from "../Notification";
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
};

type ItemRowProps = {
  estimateId: string;
  sectionId: string;
  item: EstimateItemView;
  index: number;
  suggestions: readonly ItemSuggestion[];
  action: string;
  totalLabel: string;
  onNumbersChange: (
    itemId: string,
    quantityMilli: number | null,
    unitPriceMinor: number | null,
  ) => void;
};

/**
 * One line. The numeric fields report every keystroke to the editor, which
 * recomputes the whole document optimistically with the same pure module the
 * server uses. The row itself saves on a short debounce and on blur.
 */
export function EstimateItemRow({
  estimateId,
  sectionId,
  item,
  index,
  suggestions,
  action,
  totalLabel,
  onNumbersChange,
}: ItemRowProps) {
  const fetcher = useFetcher<EditorActionData>();
  const rowAction = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const error = fetcher.data?.error;

  const reportNumbers = () => {
    const form = autosave.formRef.current;
    if (!form) return;

    const data = new FormData(form);
    const quantityMilli = parseQuantityMilli(data.get("quantity"));
    const unitPriceMinor = parseRubMinor(data.get("unitPrice"));

    try {
      if (quantityMilli !== null && unitPriceMinor !== null) {
        lineTotalMinor(quantityMilli, unitPriceMinor);
      }
      onNumbersChange(item.id, quantityMilli, unitPriceMinor);
    } catch {
      onNumbersChange(item.id, null, null);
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
    if (!form) return;

    const nameInput = form.elements.namedItem("name");
    const unitInput = form.elements.namedItem("unit");
    const priceInput = form.elements.namedItem("unitPrice");

    if (
      !(nameInput instanceof HTMLInputElement) ||
      !(unitInput instanceof HTMLInputElement) ||
      !(priceInput instanceof HTMLInputElement)
    ) {
      return;
    }

    const typed = nameInput.value.trim().toLowerCase();
    const suggestion = suggestions.find(
      (entry) => entry.name.trim().toLowerCase() === typed,
    );

    if (!suggestion) return;

    const priceTyped = priceInput.value.trim();
    const priceIsPlaceholder =
      priceTyped.length === 0 || parseRubMinor(priceTyped) === 0;
    const unitIsEmpty = unitInput.value.trim().length === 0;

    if (unitIsEmpty || priceIsPlaceholder) {
      unitInput.value = suggestion.unit;
    }

    if (priceIsPlaceholder) {
      priceInput.value = formatRublesInput(suggestion.unitPriceMinor);
    }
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
          <Text size="xs" c="dimmed">
            Позиция {index + 1}
          </Text>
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
      </Stack>
    </Paper>
  );
}
