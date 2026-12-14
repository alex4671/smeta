import { ActionIcon, Box, Button, Group, Text } from "@mantine/core";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type {
  EditorActionData,
  ItemNumberDraft,
} from "../../lib/estimates/editor-types";
import { EstimateItemLine } from "./EstimateItemLine";
import type { EstimateItemLineView } from "./EstimateItemLine";
import type { ItemSuggestion } from "./EstimateItemRow";
import { InlineField } from "./InlineField";
import { PriceItemPicker, type PriceItemPickerEntry } from "./PriceItemPicker";
import { SaveStatus } from "./SaveStatus";

export type EstimateSectionView = {
  id: string;
  title: string;
  items: EstimateItemLineView[];
};

type SectionBlockProps = {
  estimateId: string;
  section: EstimateSectionView;
  suggestions: readonly ItemSuggestion[];
  priceItems: readonly PriceItemPickerEntry[];
  showCost: boolean;
  showVariant: boolean;
  showMaterials: boolean;
  action: string;
  totalLabel: string;
  itemTotalLabels: readonly string[];
  itemQuantityInputs: readonly string[];
  onNumbersChange: (itemId: string, draft: ItemNumberDraft) => void;
};

/** One section: an editable title, a dense line list and its own actions. */
export function EstimateSectionBlock({
  estimateId,
  section,
  suggestions,
  priceItems,
  showCost,
  showVariant,
  showMaterials,
  action,
  totalLabel,
  itemTotalLabels,
  itemQuantityInputs,
  onNumbersChange,
}: SectionBlockProps) {
  const renameFetcher = useFetcher<EditorActionData>();
  const sectionFetcher = useFetcher<EditorActionData>();
  const addItemFetcher = useFetcher<EditorActionData>();
  const rename = useAutosave(renameFetcher);
  const [title, setTitle] = useState(section.title);

  const sectionAction = (
    intent: string,
    label: string,
    icon: ReactNode,
    extra: Record<string, string> = {},
    color?: "red",
  ) => (
    <sectionFetcher.Form method="post" action={action}>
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
        color={color}
      >
        {icon}
      </ActionIcon>
    </sectionFetcher.Form>
  );

  return (
    <Box component="section" aria-label={section.title}>
      <Group
        gap="xs"
        wrap="wrap"
        align="center"
        style={{
          position: "sticky",
          top: 0,
          zIndex: 2,
          background: "var(--mantine-color-body)",
          paddingBlock: 4,
          borderBottom: "1px solid var(--mantine-color-default-border)",
        }}
      >
        <form
          ref={rename.formRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            rename.submitNow();
          }}
          style={{ flex: "1 1 220px", minWidth: 0 }}
        >
          <input type="hidden" name="intent" value="rename-section" />
          <input type="hidden" name="estimateId" value={estimateId} />
          <input type="hidden" name="sectionId" value={section.id} />
          <InlineField
            name="title"
            value={title}
            label="Раздел"
            placeholder="Без названия"
            onChange={(value) => {
              setTitle(value);
              rename.markDirty();
              rename.schedule();
            }}
            onCommit={() => {
              if (rename.dirtyRef.current) rename.submitNow();
            }}
          />
          {rename.saving || renameFetcher.data?.error ? (
            <SaveStatus
              saving={rename.saving}
              error={renameFetcher.data?.error}
            />
          ) : null}
        </form>

        <Group gap="xs" wrap="wrap" align="center">
          <Text fw={600} size="sm" style={{ whiteSpace: "nowrap" }}>
            Итого по разделу: {totalLabel}
          </Text>
          {sectionAction(
            "move-section",
            "Переместить раздел выше",
            <IconArrowUp size={18} stroke={2} />,
            { direction: "up" },
          )}
          {sectionAction(
            "move-section",
            "Переместить раздел ниже",
            <IconArrowDown size={18} stroke={2} />,
            { direction: "down" },
          )}
          {sectionAction(
            "delete-section",
            "Удалить раздел",
            <IconTrash size={18} stroke={2} />,
            {},
            "red",
          )}
        </Group>
      </Group>

      <Group gap={6} wrap="wrap" align="center" py={2} px={4} visibleFrom="sm">
        <Text size="xs" c="dimmed" w={16} ta="right">
          №
        </Text>
        <Text size="xs" c="dimmed" style={{ flex: "3 1 200px" }}>
          Название
        </Text>
        <Text size="xs" c="dimmed" style={{ flex: "0 1 76px" }}>
          Ед.
        </Text>
        <Text size="xs" c="dimmed" ta="right" style={{ flex: "0 1 84px" }}>
          Кол-во
        </Text>
        <Text size="xs" c="dimmed" ta="right" style={{ flex: "0 1 96px" }}>
          Цена, ₽
        </Text>
        <Text size="xs" c="dimmed" ta="right" style={{ width: 104 }}>
          Сумма
        </Text>
      </Group>

      {section.items.length === 0 ? (
        <Text size="sm" c="dimmed" py="sm">
          В разделе пока нет позиций. Добавьте первую — название, единицу,
          количество и цену.
        </Text>
      ) : (
        section.items.map((item, index) => (
          <EstimateItemLine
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
        ))
      )}

      <Group justify="space-between" gap="sm" mt="xs">
        <addItemFetcher.Form method="post" action={action}>
          <input type="hidden" name="intent" value="add-item" />
          <input type="hidden" name="estimateId" value={estimateId} />
          <input type="hidden" name="sectionId" value={section.id} />
          <Button
            type="submit"
            variant="default"
            leftSection={<IconPlus size={18} stroke={2} />}
            loading={addItemFetcher.state !== "idle"}
          >
            Добавить позицию
          </Button>
        </addItemFetcher.Form>

        <Text fw={600} style={{ whiteSpace: "nowrap" }}>
          {totalLabel}
        </Text>
      </Group>

      <PriceItemPicker
        action={action}
        sectionId={section.id}
        items={priceItems}
      />
    </Box>
  );
}
