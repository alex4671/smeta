import {
  Button,
  NativeSelect,
  SimpleGrid,
  Stack,
  TextInput,
} from "@mantine/core";
import { Form } from "react-router";

import { COMMON_UNITS } from "../../lib/estimates/inputs";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export const PRICE_ITEM_CATEGORY_LIST_ID = "price-item-categories";
export const PRICE_ITEM_UNIT_LIST_ID = "price-item-units";

export type PriceItemFormValues = {
  kind: string;
  name: string;
  unit: string;
  price: string;
  cost: string;
  category: string;
  sku: string;
  supplier: string;
};

type PriceItemFormProps = {
  action: string;
  intent: "create" | "save";
  values?: Partial<PriceItemFormValues>;
  categories: readonly string[];
  submitLabel: string;
};

/**
 * One form for creating and editing a catalogue position. Every field is a
 * plain input in a real <form>, so the catalogue still works without
 * JavaScript; the page around it shows the result of the submit.
 */
export function PriceItemForm({
  action,
  intent,
  values = {},
  categories,
  submitLabel,
}: PriceItemFormProps) {
  return (
    <Form method="post" action={action}>
      <input type="hidden" name="intent" value={intent} />

      <Stack gap="sm">
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <NativeSelect
            label="Вид"
            name="kind"
            defaultValue={values.kind ?? "work"}
            data={[
              { value: "work", label: "Работа" },
              { value: "material", label: "Материал" },
            ]}
            styles={TOUCH_INPUT}
            required
          />
          <TextInput
            label="Категория"
            name="category"
            defaultValue={values.category ?? ""}
            placeholder="Например, Плитка"
            list={PRICE_ITEM_CATEGORY_LIST_ID}
            styles={TOUCH_INPUT}
          />
        </SimpleGrid>

        <TextInput
          label="Название"
          name="name"
          defaultValue={values.name ?? ""}
          placeholder="Например, Укладка плитки"
          styles={TOUCH_INPUT}
          required
        />

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <TextInput
            label="Единица"
            name="unit"
            defaultValue={values.unit ?? ""}
            placeholder="м²"
            list={PRICE_ITEM_UNIT_LIST_ID}
            styles={TOUCH_INPUT}
            required
          />
          <TextInput
            label="Цена, ₽"
            name="price"
            inputMode="decimal"
            defaultValue={values.price ?? "0"}
            styles={TOUCH_INPUT}
            required
          />
          <TextInput
            label="Себестоимость, ₽"
            name="cost"
            inputMode="decimal"
            defaultValue={values.cost ?? "0"}
            styles={TOUCH_INPUT}
          />
        </SimpleGrid>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput
            label="Артикул"
            name="sku"
            defaultValue={values.sku ?? ""}
            styles={TOUCH_INPUT}
          />
          <TextInput
            label="Поставщик"
            name="supplier"
            defaultValue={values.supplier ?? ""}
            styles={TOUCH_INPUT}
          />
        </SimpleGrid>

        <datalist id={PRICE_ITEM_CATEGORY_LIST_ID}>
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </datalist>
        <datalist id={PRICE_ITEM_UNIT_LIST_ID}>
          {COMMON_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {unit}
            </option>
          ))}
        </datalist>

        <Button
          type="submit"
          style={{ minHeight: 44 }}
          w={{ base: "100%", sm: "auto" }}
        >
          {submitLabel}
        </Button>
      </Stack>
    </Form>
  );
}
