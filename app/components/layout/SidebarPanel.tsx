import {
  ActionIcon,
  Group,
  Menu,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconDots from "@tabler/icons-react/icons/IconDots";
import type { ReactNode } from "react";

/**
 * The sticky-column surface: one `Paper withBorder p="sm" radius="md"` whose
 * blocks are stacked with `gap="sm"` and separated by `Divider`. The
 * reference order is: `SidebarTitleBlock`, `Divider`, summary
 * (`SidebarStats` or a custom totals block), `Divider`, `SidebarActions`,
 * `Divider`, optionally `PageTabs`.
 *
 *   <PageGrid sidebar={
 *     <SidebarPanel>
 *       <SidebarTitleBlock title="Сметы" badges={<Badge>…</Badge>} meta="…" />
 *       <Divider />
 *       <SidebarStats items={stats} />
 *       <Divider />
 *       <SidebarActions>
 *         <Button size="sm" fullWidth>…</Button>
 *         <SidebarActionRow>
 *           <Button size="xs" variant="default">…</Button>
 *           <SidebarOverflow label="Действия"><Menu.Item>…</Menu.Item></SidebarOverflow>
 *         </SidebarActionRow>
 *       </SidebarActions>
 *     </SidebarPanel>
 *   }>…</PageGrid>
 */
export function SidebarPanel({ children }: { children: ReactNode }) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap="sm">{children}</Stack>
    </Paper>
  );
}

export type SidebarTitleBlockProps = {
  /** The page H1 (`Title order={1} size="h5"`). */
  title: ReactNode;
  /** Badges under the title: a wrapping `Group gap={6}` of light Badges. */
  badges?: ReactNode;
  /** Dimmed meta line under the badges: number, date, email, context. */
  meta?: ReactNode;
};

/** Title, status badges and one dimmed meta line at the top of the sidebar. */
export function SidebarTitleBlock({
  title,
  badges,
  meta,
}: SidebarTitleBlockProps) {
  return (
    <Stack gap={4}>
      <Title order={1} size="h5" style={{ overflowWrap: "anywhere" }}>
        {title}
      </Title>
      {badges ? (
        <Group gap={6} wrap="wrap">
          {badges}
        </Group>
      ) : null}
      {meta ? (
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {meta}
        </Text>
      ) : null}
    </Stack>
  );
}

export type SidebarStat = {
  /** Dimmed label on the left. */
  label: ReactNode;
  /** Value on the right, kept on one line and wrapped only when it must. */
  value: ReactNode;
  /** The headline figure: bold and `lg` (e.g. the client total). */
  emphasis?: boolean;
};

/** The sidebar totals/summary block: label/value rows with `gap={2}`. */
export function SidebarStats({ items }: { items: readonly SidebarStat[] }) {
  return (
    <Stack gap={2}>
      {items.map((item, index) => (
        <Group
          key={index}
          justify="space-between"
          gap="sm"
          wrap="nowrap"
          align="baseline"
        >
          <Text size="sm" c="dimmed">
            {item.label}
          </Text>
          <Text
            size={item.emphasis ? "lg" : "sm"}
            fw={item.emphasis ? 700 : undefined}
            style={{ overflowWrap: "anywhere", textAlign: "right" }}
          >
            {item.value}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** The sidebar action stack (`gap="xs"`): one primary full-width button, then rows. */
export function SidebarActions({ children }: { children: ReactNode }) {
  return <Stack gap="xs">{children}</Stack>;
}

/** A wrapping row of secondary controls (`Button size="xs" variant="default"` + overflow). */
export function SidebarActionRow({ children }: { children: ReactNode }) {
  return (
    <Group gap="xs" wrap="wrap">
      {children}
    </Group>
  );
}

export type SidebarOverflowProps = {
  /** Accessible name and tooltip of the icon button, e.g. "Действия со сметой". */
  label: string;
  /** `Menu.Item` children, including `Menu.Divider` where needed. */
  children: ReactNode;
  /** Dropdown width in px. Defaults to 220. */
  width?: number;
};

/** The default-variant `ActionIcon` + `Menu` overflow button of a sidebar row. */
export function SidebarOverflow({
  label,
  children,
  width = 220,
}: SidebarOverflowProps) {
  return (
    <Menu position="bottom-end" shadow="md" width={width}>
      <Menu.Target>
        <ActionIcon
          variant="default"
          size="lg"
          aria-label={label}
          title={label}
        >
          <IconDots size={18} stroke={2} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>{children}</Menu.Dropdown>
    </Menu>
  );
}
