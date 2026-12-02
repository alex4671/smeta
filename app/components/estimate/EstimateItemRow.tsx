import {
  ActionIcon,
  Autocomplete,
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
import { lineTotalMinor } from "../../lib/estimates/totals";
import { parseRubMinor } from "../../lib/utils/money";
import { parseQuantityMilli } from "../../lib/utils/quantity";
import { Notification } from "../Notification";
import { SaveStatus } from "./SaveStatus";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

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
  units: readonly string[];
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
  units,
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
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                required
              />
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 2 }}>
              <Autocomplete
                label="Единица"
                name="unit"
                data={units}
                defaultValue={item.unit}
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
