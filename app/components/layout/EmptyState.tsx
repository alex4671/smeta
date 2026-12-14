import { Group, Paper, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The one empty state for lists: a bordered `Paper` with a light gray icon
 * badge, an `h5` title, a dimmed `size="sm"` explanation and the ways
 * forward. Keep the title specific to why the list is empty ("Пока нет смет",
 * "Ничего не найдено"); put the primary `Button` and any secondary
 * `Button`s/links in `actions`.
 *
 *   <EmptyState
 *     icon={<IconSearchOff size={22} stroke={1.75} />}
 *     title="Ничего не найдено"
 *     description="Измените запрос или сбросьте фильтры."
 *     actions={<Button component={Link} to="/estimates" variant="default">Сбросить фильтры</Button>}
 *   />
 */
export type EmptyStateProps = {
  /** A Tabler icon element, e.g. `<IconFileText size={22} stroke={1.75} />`. */
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** Buttons and links under the text; wrapped in a `Group gap="sm"`. */
  actions?: ReactNode;
};

export function EmptyState({
  icon,
  title,
  description,
  actions,
}: EmptyStateProps) {
  return (
    <Paper withBorder p="xl" radius="md">
      <Stack align="flex-start" gap="md">
        {icon ? (
          <ThemeIcon
            variant="light"
            color="gray"
            size="lg"
            radius="md"
            aria-hidden
          >
            {icon}
          </ThemeIcon>
        ) : null}
        <Stack gap={4} align="flex-start">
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
          <Group gap="sm" wrap="wrap">
            {actions}
          </Group>
        ) : null}
      </Stack>
    </Paper>
  );
}
