import { Button, Group, Paper, Stack, Text, TextInput } from "@mantine/core";
import { useState } from "react";
import { Form, Link } from "react-router";

import { matchesPriceItemSearch } from "../../lib/price-list/price-items";

export type PriceItemPickerEntry = {
  id: string;
  name: string;
  unit: string;
  kind: "work" | "material";
  kindLabel: string;
  category: string;
  priceLabel: string;
  favorite: boolean;
};

const INSERT_LIMIT = 100;

/**
 * The editor's "insert from the price list" panel. It is a plain <details>
 * with real POST forms, so it works without JavaScript; typing in the search
 * field filters the already-loaded active positions on the client. Archived
 * and foreign positions never reach the browser, so they cannot be inserted
 * from here.
 */
export function PriceItemPicker({
  action,
  sectionId,
  items,
}: {
  action: string;
  sectionId: string;
  items: readonly PriceItemPickerEntry[];
}) {
  const [query, setQuery] = useState("");
  const matched = items.filter((item) => matchesPriceItemSearch(item, query));
  const visible = matched.slice(0, INSERT_LIMIT);

  return (
    <details style={{ width: "100%" }}>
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
        Вставить из прайса
      </summary>

      <Paper withBorder p="sm" radius="sm" mt="xs">
        <Stack gap="sm">
          <TextInput
            label="Поиск по прайсу"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Название или категория"
            styles={{ input: { minHeight: 44 } }}
          />

          {items.length === 0 ? (
            <Text size="sm" c="dimmed">
              В прайсе пока нет активных позиций.{" "}
              <Link to="/price-list/new">Добавьте первую</Link>.
            </Text>
          ) : visible.length === 0 ? (
            <Text size="sm" c="dimmed">
              Ничего не найдено. Измените запрос.
            </Text>
          ) : (
            <Stack gap="xs">
              {visible.map((item) => (
                <Group
                  key={item.id}
                  justify="space-between"
                  gap="sm"
                  wrap="wrap"
                >
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      size="sm"
                      fw={600}
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {item.name}
                    </Text>
                    <Text
                      size="xs"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {item.kindLabel} · {item.category || "Без категории"} ·{" "}
                      {item.priceLabel} / {item.unit}
                    </Text>
                  </Stack>
                  <Form method="post" action={action}>
                    <input
                      type="hidden"
                      name="intent"
                      value="insert-price-item"
                    />
                    <input type="hidden" name="sectionId" value={sectionId} />
                    <input type="hidden" name="priceItemId" value={item.id} />
                    <input type="hidden" name="kind" value={item.kind} />
                    <Button
                      type="submit"
                      variant="light"
                      style={{ minHeight: 44 }}
                      aria-label={`Вставить ${item.name}`}
                    >
                      Вставить
                    </Button>
                  </Form>
                </Group>
              ))}
            </Stack>
          )}

          {matched.length > INSERT_LIMIT ? (
            <Text size="xs" c="dimmed">
              Показаны первые {INSERT_LIMIT} позиций — уточните поиск.
            </Text>
          ) : null}

          <Text size="xs">
            <Link to="/price-list">Открыть прайс-лист</Link>
          </Text>
        </Stack>
      </Paper>
    </details>
  );
}
