import {
  Button,
  Checkbox,
  Group,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";

export type SaveAsPackageSection = {
  id: string;
  title: string;
  items: readonly { id: string; name: string; unit: string }[];
};

/**
 * Save an estimate back into the catalogue: a whole section or a ticked set
 * of lines becomes a package with the current values. Plain POST forms keep
 * the panel usable without JavaScript.
 */
export function SaveAsPackagePanel({
  action,
  sections,
}: {
  action: string;
  sections: readonly SaveAsPackageSection[];
}) {
  const hasItems = sections.some((section) => section.items.length > 0);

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
        Сохранить как пакет
      </summary>

      <Paper withBorder p="sm" radius="sm" mt="xs">
        <Stack gap="lg">
          {sections.length === 0 ? (
            <Text size="sm" c="dimmed">
              Сначала добавьте раздел и строки — их можно сохранить как пакет.
            </Text>
          ) : (
            <>
              <form method="post" action={action}>
                <input
                  type="hidden"
                  name="intent"
                  value="create-package-from-section"
                />
                <Stack gap="sm">
                  <Text fw={600} size="sm">
                    Сохранить раздел
                  </Text>
                  <NativeSelect
                    label="Раздел"
                    name="sectionId"
                    data={sections.map((section) => ({
                      value: section.id,
                      label:
                        section.title + " · строк: " + section.items.length,
                    }))}
                    styles={{ input: { minHeight: 44 } }}
                    required
                  />
                  <TextInput
                    label="Название пакета"
                    name="name"
                    placeholder={
                      "Например, " + (sections[0]?.title ?? "Ванная под ключ")
                    }
                    maxLength={120}
                    styles={{ input: { minHeight: 44 } }}
                  />
                  <Text size="xs" c="dimmed">
                    Пустое название заменится названием выбранного раздела.
                  </Text>
                  <Button
                    type="submit"
                    variant="default"
                    style={{ minHeight: 44 }}
                    w={{ base: "100%", sm: "auto" }}
                  >
                    Сохранить раздел как пакет
                  </Button>
                </Stack>
              </form>

              <form method="post" action={action}>
                <input
                  type="hidden"
                  name="intent"
                  value="create-package-from-items"
                />
                <Stack gap="sm">
                  <Text fw={600} size="sm">
                    Сохранить выбранные строки
                  </Text>
                  {hasItems ? (
                    <Stack gap="xs">
                      {sections.map((section) => (
                        <Stack key={section.id} gap={4}>
                          <Text size="xs" c="dimmed">
                            {section.title}
                          </Text>
                          {section.items.map((item) => (
                            <Checkbox
                              key={item.id}
                              name="itemIds"
                              value={item.id}
                              label={item.name + " · " + item.unit}
                            />
                          ))}
                        </Stack>
                      ))}
                    </Stack>
                  ) : (
                    <Text size="sm" c="dimmed">
                      В смете пока нет строк.
                    </Text>
                  )}
                  <TextInput
                    label="Название пакета"
                    name="name"
                    placeholder="Выбранные работы"
                    required
                    maxLength={120}
                    styles={{ input: { minHeight: 44 } }}
                  />
                  <Group>
                    <Button
                      type="submit"
                      variant="default"
                      style={{ minHeight: 44 }}
                      w={{ base: "100%", sm: "auto" }}
                    >
                      Сохранить строки как пакет
                    </Button>
                  </Group>
                </Stack>
              </form>
            </>
          )}
        </Stack>
      </Paper>
    </details>
  );
}
