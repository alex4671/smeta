import { Group, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The title row of screens without a sidebar: the page H1
 * (`Title order={1} size="h5"`, same weight as the sidebar title block),
 * an optional dimmed description, and the action buttons/links on the right
 * (they wrap under the title on narrow screens). In the main column it is the
 * first child of `PageGrid`.
 *
 *   <PageHeader title="Клиенты"
 *     description="История смет, долг и следующее действие по каждому заказчику."
 *     actions={<Button component={Link} to="/objects" variant="default">Объекты</Button>} />
 */
export type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned actions, wrapped in a `Group gap="sm"`. */
  actions?: ReactNode;
};

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <Group justify="space-between" align="flex-end" wrap="wrap" gap="md">
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Title order={1} size="h5" style={{ overflowWrap: "anywhere" }}>
          {title}
        </Title>
        {description ? (
          <Text c="dimmed" size="sm">
            {description}
          </Text>
        ) : null}
      </Stack>
      {actions ? (
        <Group gap="sm" wrap="wrap">
          {actions}
        </Group>
      ) : null}
    </Group>
  );
}
