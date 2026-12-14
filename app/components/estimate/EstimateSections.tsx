import { Box, Stack, Text, Title } from "@mantine/core";

import type { ItemSuggestion } from "./EstimateItemRow";
import {
  EstimateSectionBlock,
  type EstimateSectionView,
} from "./EstimateSectionBlock";
import { ITEM_NAME_LIST_ID, ITEM_UNIT_LIST_ID } from "./EstimateItemRow";
import type { PriceItemPickerEntry } from "./PriceItemPicker";

type EstimateSectionsProps = {
  estimateId: string;
  sections: readonly EstimateSectionView[];
  suggestions: readonly ItemSuggestion[];
  unitOptions: readonly string[];
  priceItems: readonly PriceItemPickerEntry[];
  showCost: boolean;
  showVariant: boolean;
  showMaterials: boolean;
  action: string;
};

/**
 * The editor body: one datalist per page, then every section as a dense list.
 * Item and unit suggestions come from the owner's own history.
 */
export function EstimateSections({
  estimateId,
  sections,
  suggestions,
  unitOptions,
  priceItems,
  showCost,
  showVariant,
  showMaterials,
  action,
}: EstimateSectionsProps) {
  return (
    <Box>
      <datalist id={ITEM_NAME_LIST_ID}>
        {suggestions.map((suggestion) => (
          <option key={suggestion.name} value={suggestion.name}>
            {suggestion.name}
          </option>
        ))}
      </datalist>
      <datalist id={ITEM_UNIT_LIST_ID}>
        {unitOptions.map((unit) => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
      </datalist>

      {sections.length === 0 ? (
        <Box py="xl">
          <Stack gap="xs">
            <Title order={2} size="h5">
              В смете пока нет разделов и позиций
            </Title>
            <Text size="sm" c="dimmed">
              Пока итог нулевой. Добавьте раздел, затем позиции с количеством и
              ценой — итог пересчитается сразу.
            </Text>
          </Stack>
        </Box>
      ) : (
        <Stack gap="lg">
          {sections.map((section, index) => (
            <EstimateSectionBlock
              key={section.id}
              estimateId={estimateId}
              section={section}
              sectionIndex={index}
              suggestions={suggestions}
              priceItems={priceItems}
              showCost={showCost}
              showVariant={showVariant}
              showMaterials={showMaterials}
              action={action}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}
