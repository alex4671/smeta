import { Group, Paper, Stack, Text, Title } from "@mantine/core";
import type { PaperProps } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The content card of the redesigned pages, matching the editor panels:
 * `Paper withBorder p="md" radius="md"`, with a compact heading
 * (`Title order={2} size="h5"`), an optional dimmed `size="sm"`
 * description, an optional actions group on the right of the heading row and
 * the body. The heading row wraps on phones.
 *
 *   <DataPanel title="Фильтры" description="Поиск по названию или клиенту."
 *     actions={<Button size="compact-sm" variant="default">Сбросить</Button>}>
 *     {form}
 *   </DataPanel>
 *
 * Extra Paper props (`data-testid`, `id`, `className`…) pass through.
 */
export type DataPanelProps = {
  /** Panel heading (h2, size h5). */
  title: ReactNode;
  /** Dimmed one-line explanation under the heading. */
  description?: ReactNode;
  /** Controls on the right of the heading row, wrapped in a `Group gap="xs"`. */
  actions?: ReactNode;
  children: ReactNode;
} & Omit<PaperProps, "children" | "p" | "radius" | "withBorder" | "title">;

export function DataPanel({
  title,
  description,
  actions,
  children,
  ...paperProps
}: DataPanelProps) {
  return (
    <Paper withBorder p="md" radius="md" {...paperProps}>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={2} size="h5">
              {title}
            </Title>
            {description ? (
              <Text size="sm" c="dimmed">
                {description}
              </Text>
            ) : null}
          </Stack>
          {actions ? (
            <Group gap="xs" wrap="wrap">
              {actions}
            </Group>
          ) : null}
        </Group>
        {children}
      </Stack>
    </Paper>
  );
}
