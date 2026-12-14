import { ActionIcon, Box, Button, Group, Text } from "@mantine/core";
import IconArrowDown from "@tabler/icons-react/icons/IconArrowDown";
import IconArrowUp from "@tabler/icons-react/icons/IconArrowUp";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useState, type ReactNode } from "react";
import { useFetcher } from "react-router";

import { useAutosave } from "../../hooks/useAutosave";
import type { EditorActionData } from "../../lib/estimates/editor-types";
import { formatRub } from "../../lib/utils/money";
import { useDraftView } from "./EstimateDrafts";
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
  sectionIndex: number;
  suggestions: readonly ItemSuggestion[];
  priceItems: readonly PriceItemPickerEntry[];
  showCost: boolean;
  showVariant: boolean;
  showMaterials: boolean;
  action: string;
};

/** One section: an editable title, a dense line list and its own actions. */
export function EstimateSectionBlock({
  estimateId,
  section,
  sectionIndex,
  suggestions,
  priceItems,
  showCost,
  showVariant,
  showMaterials,
  action,
}: SectionBlockProps) {
  const renameFetcher = useFetcher<EditorActionData>();
  const sectionFetcher = useFetcher<EditorActionData>();
  const addItemFetcher = useFetcher<EditorActionData>();
  const {
    dirtyRef: renameDirtyRef,
    formRef: renameFormRef,
    markDirty: renameMarkDirty,
    saving: renameSaving,
    schedule: renameSchedule,
    submitNow: renameSubmitNow,
  } = useAutosave(renameFetcher);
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
          ref={renameFormRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            renameSubmitNow();
          }}
          style={{ flex: "1 1 200px", minWidth: 0 }}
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
              renameMarkDirty();
              renameSchedule();
            }}
            onCommit={() => {
              if (renameDirtyRef.current) renameSubmitNow();
            }}
          />
        </form>

        <Group gap="xs" wrap="wrap" align="center">
          <SectionTotal index={sectionIndex} prefix />
          {renameSaving || renameFetcher.data?.error ? (
            <SaveStatus
              saving={renameSaving}
              error={renameFetcher.data?.error}
            />
          ) : null}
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

      <div className="estimate-line-columns" aria-hidden="true">
        <Text size="xs" c="dimmed">
          Название
        </Text>
        <Text size="xs" c="dimmed">
          Ед.
        </Text>
        <Text size="xs" c="dimmed" ta="right">
          Кол-во
        </Text>
        <Text size="xs" c="dimmed" ta="right">
          Цена, ₽
        </Text>
        <Text size="xs" c="dimmed" ta="right">
          Сумма
        </Text>
      </div>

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
            sectionIndex={sectionIndex}
            item={item}
            index={index}
            suggestions={suggestions}
            priceItems={priceItems}
            showCost={showCost}
            showVariant={showVariant}
            showMaterials={showMaterials}
            action={action}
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

        <SectionTotal index={sectionIndex} />
      </Group>

      <PriceItemPicker
        action={action}
        sectionId={section.id}
        items={priceItems}
      />
    </Box>
  );
}

/**
 * The section total is a leaf that reads the draft state, so a keystroke in
 * one line updates it without the section's rows rendering again.
 */
function SectionTotal({
  index,
  prefix = false,
}: {
  index: number;
  prefix?: boolean;
}) {
  const { totals } = useDraftView();
  const total = formatRub(totals.sections[index]?.clientTotalMinor ?? 0);

  return (
    <Text fw={600} size="sm" style={{ whiteSpace: "nowrap" }}>
      {prefix ? "Итого по разделу: " : null}
      {total}
    </Text>
  );
}
