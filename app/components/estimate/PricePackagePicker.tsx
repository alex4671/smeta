import {
  Badge,
  Button,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { Link } from "react-router";

export type PricePackagePickerLine = {
  id: string;
  name: string;
  unit: string;
  quantityLabel: string;
  priceLabel: string;
  kindLabel: string;
  archived: boolean;
};

export type PricePackagePickerEntry = {
  id: string;
  name: string;
  description: string;
  category: string;
  lines: readonly PricePackagePickerLine[];
};

export type PricePackagePickerSection = { id: string; title: string };

/**
 * The editor's "insert a package" panel. It is a plain <details> with real
 * POST forms, so it works without JavaScript. Every line shows the saved
 * snapshot — the picker never claims the current catalogue price. The target
 * is an existing section or a new one; the server inserts every line in one
 * transaction and never mutates the package.
 */
export function PricePackagePicker({
  action,
  packages,
  sections,
}: {
  action: string;
  packages: readonly PricePackagePickerEntry[];
  sections: readonly PricePackagePickerSection[];
}) {
  return (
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
        Вставить пакет
      </summary>

      <Paper withBorder p="sm" radius="sm" mt="xs">
        <Stack gap="md">
          {packages.length === 0 ? (
            <Text size="sm" c="dimmed">
              Пакетов пока нет. Сохраните раздел или выбранные строки как пакет
              ниже или создайте его в{" "}
              <Link to="/price-list/packages">прайс-листе</Link>.
            </Text>
          ) : (
            packages.map((entry) => {
              const defaultSection = sections[0]?.id ?? "";

              return (
                <Paper key={entry.id} withBorder p="sm" radius="sm">
                  <Stack gap="sm">
                    <Stack gap={2}>
                      <Group gap="xs" wrap="wrap">
                        <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                          {entry.name}
                        </Text>
                        {entry.category ? (
                          <Badge variant="light" color="gray">
                            {entry.category}
                          </Badge>
                        ) : null}
                        <Badge variant="light" color="gray">
                          Строк: {entry.lines.length}
                        </Badge>
                      </Group>
                      {entry.description ? (
                        <Text
                          size="sm"
                          c="dimmed"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {entry.description}
                        </Text>
                      ) : null}
                    </Stack>

                    <Stack gap={4}>
                      {entry.lines.map((line) => (
                        <Group
                          key={line.id}
                          justify="space-between"
                          gap="sm"
                          wrap="wrap"
                        >
                          <Text
                            size="sm"
                            style={{ overflowWrap: "anywhere", flex: 1 }}
                          >
                            {line.name}
                            {line.archived ? (
                              <Text span size="xs" c="dimmed">
                                {" "}
                                · позиция в архиве
                              </Text>
                            ) : null}
                          </Text>
                          <Text
                            size="sm"
                            c="dimmed"
                            style={{ whiteSpace: "nowrap" }}
                          >
                            {line.quantityLabel} {line.unit} · {line.priceLabel}{" "}
                            / {line.unit}
                          </Text>
                        </Group>
                      ))}
                    </Stack>

                    <form method="post" action={action}>
                      <input
                        type="hidden"
                        name="intent"
                        value="insert-price-package"
                      />
                      <input type="hidden" name="packageId" value={entry.id} />
                      <Stack gap="sm">
                        <NativeSelect
                          label="Куда вставить"
                          name="sectionId"
                          defaultValue={defaultSection}
                          data={[
                            ...sections.map((section) => ({
                              value: section.id,
                              label: section.title,
                            })),
                            { value: "", label: "Новый раздел" },
                          ]}
                          styles={{ input: { minHeight: 44 } }}
                        />
                        <TextInput
                          label="Название нового раздела для пакета"
                          name="newSectionTitle"
                          placeholder={entry.name}
                          styles={{ input: { minHeight: 44 } }}
                        />
                        <Button
                          type="submit"
                          style={{ minHeight: 44 }}
                          w={{ base: "100%", sm: "auto" }}
                          aria-label={"Вставить пакет " + entry.name}
                        >
                          Вставить пакет
                        </Button>
                      </Stack>
                    </form>
                  </Stack>
                </Paper>
              );
            })
          )}

          <Text size="xs">
            <Link to="/price-list/packages">Открыть пакеты работ</Link>
          </Text>
        </Stack>
      </Paper>
    </details>
  );
}
