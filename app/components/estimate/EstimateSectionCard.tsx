import {
  ActionIcon,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import type { ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type {
  EditorActionData,
  ItemNumberDraft,
} from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";
import {
  EstimateItemRow,
  type EstimateItemView,
  type ItemSuggestion,
} from "./EstimateItemRow";
import { PriceItemPicker, type PriceItemPickerEntry } from "./PriceItemPicker";
import { SaveStatus } from "./SaveStatus";

export type EstimateSectionView = {
  id: string;
  title: string;
  items: EstimateItemView[];
};

type SectionCardProps = {
  estimateId: string;
  section: EstimateSectionView;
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
  itemTotalLabels: readonly string[];
  itemQuantityInputs: readonly string[];
  onNumbersChange: (itemId: string, draft: ItemNumberDraft) => void;
};

/** One section: its editable name, totals, ordered lines and add action. */
export function EstimateSectionCard({
  estimateId,
  section,
  suggestions,
  priceItems,
  showCost = true,
  showVariant = true,
  showMaterials = true,
  action,
  totalLabel,
  itemTotalLabels,
  itemQuantityInputs,
  onNumbersChange,
}: SectionCardProps) {
  const fetcher = useFetcher<EditorActionData>();
  const sectionAction = useFetcher<EditorActionData>();
  const addItemAction = useFetcher<EditorActionData>();
  const {
    dirtyRef: autosaveDirtyRef,
    formRef: autosaveFormRef,
    markDirty: autosaveMarkDirty,
    saving: autosaveSaving,
    schedule: autosaveSchedule,
    submitNow: autosaveSubmitNow,
  } = useAutosave(fetcher);
  const error = fetcher.data?.error;

  const change = () => {
    autosaveMarkDirty();
    autosaveSchedule();
  };
  const blur = () => {
    if (autosaveDirtyRef.current) autosaveSubmitNow();
  };

  const actionButton = (
    intent: string,
    label: string,
    icon: ReactNode,
    extra: Record<string, string> = {},
  ) => (
    <sectionAction.Form method="post" action={action}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="estimateId" value={estimateId} />
      <input type="hidden" name="sectionId" value={section.id} />
      {Object.entries(extra).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <ActionIcon
        type="submit"
        variant="subtle"
        size="lg"
        aria-label={label}
        title={label}
        color={intent === "delete-section" ? "red" : undefined}
      >
        {icon}
      </ActionIcon>
    </sectionAction.Form>
  );

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={4}>
          <Group justify="space-between" align="flex-end" gap="sm" wrap="wrap">
            <form
              ref={autosaveFormRef}
              method="post"
              action={action}
              onSubmit={(event) => {
                event.preventDefault();
                autosaveSubmitNow();
              }}
              style={{ flex: 1, minWidth: 0 }}
            >
              <input type="hidden" name="intent" value="rename-section" />
              <input type="hidden" name="estimateId" value={estimateId} />
              <input type="hidden" name="sectionId" value={section.id} />
              <TextInput
                label="Раздел"
                name="title"
                defaultValue={section.title}
                onChange={change}
                onBlur={blur}
                required
              />
              <Button
                type="submit"
                variant="subtle"
                className="no-js-only"
                mt={4}
              >
                Сохранить название
              </Button>
            </form>
            <Group gap="xs" align="center" wrap="wrap">
              <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                Итого по разделу: {totalLabel}
              </Text>
              <Group gap={2}>
                {actionButton(
                  "move-section",
                  "Переместить раздел выше",
                  <IconArrowUp size={18} stroke={2} />,
                  { direction: "up" },
                )}
                {actionButton(
                  "move-section",
                  "Переместить раздел ниже",
                  <IconArrowDown size={18} stroke={2} />,
                  { direction: "down" },
                )}
                {actionButton(
                  "delete-section",
                  "Удалить раздел",
                  <IconTrash size={18} stroke={2} />,
                )}
              </Group>
            </Group>
          </Group>
          <SaveStatus saving={autosaveSaving} error={error} />
        </Stack>

        {error ? (
          <Notification
            type="error"
            title="Название раздела не сохранено"
            message={
              error +
              " Изменения остались в поле — исправьте значение и попробуйте снова."
            }
            resetKey={fetcher.data}
          />
        ) : null}

        {section.items.length === 0 ? (
          <Text size="sm" c="dimmed">
            В разделе пока нет позиций. Добавьте первую — название, единицу,
            количество и цену.
          </Text>
        ) : (
          <Stack gap="sm">
            {section.items.map((item, index) => (
              <EstimateItemRow
                key={item.id}
                estimateId={estimateId}
                sectionId={section.id}
                item={item}
                index={index}
                suggestions={suggestions}
                priceItems={priceItems}
                showCost={showCost}
                showVariant={showVariant}
                showMaterials={showMaterials}
                action={action}
                totalLabel={itemTotalLabels[index] ?? "—"}
                quantityInput={itemQuantityInputs[index] ?? item.quantityInput}
                onNumbersChange={onNumbersChange}
              />
            ))}
          </Stack>
        )}

        <PriceItemPicker
          action={action}
          sectionId={section.id}
          items={priceItems}
        />

        <Group justify="space-between" gap="sm">
          <addItemAction.Form method="post" action={action}>
            <input type="hidden" name="intent" value="add-item" />
            <input type="hidden" name="estimateId" value={estimateId} />
            <input type="hidden" name="sectionId" value={section.id} />
            <Button
              type="submit"
              variant="default"
              leftSection={<IconPlus size={18} stroke={2} />}
              loading={addItemAction.state !== "idle"}
            >
              Добавить позицию
            </Button>
          </addItemAction.Form>

          <Title order={3} size="h6" style={{ whiteSpace: "nowrap" }}>
            {totalLabel}
          </Title>
        </Group>
      </Stack>
    </Paper>
  );
}
