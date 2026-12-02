import { Alert, Box, Divider, List, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { LEGAL_DRAFT_NOTE } from "../../lib/legal/operator";

/**
 * The shell every legal document shares: its revision, the draft warning and a
 * readable measure on a phone. The warning is deliberately not dismissible.
 */
export function LegalDocumentPage({
  title,
  summary,
  version,
  children,
}: {
  title: string;
  summary: string;
  version: string;
  children: ReactNode;
}) {
  return (
    <Stack gap="lg">
      <Stack gap={6}>
        <Text size="xs" fw={600} c="dimmed" tt="uppercase" lts={0.6}>
          Юридический документ
        </Text>
        <Title order={1} size="h2" style={{ overflowWrap: "anywhere" }}>
          {title}
        </Title>
        <Text c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {summary}
        </Text>
        <Text size="sm" c="dimmed">
          Редакция от {version}
        </Text>
      </Stack>

      <Alert
        color="yellow"
        title="Черновик: нужна проверка юристом"
        role="note"
      >
        <Text size="sm">{LEGAL_DRAFT_NOTE}</Text>
      </Alert>

      <Stack gap="xl">{children}</Stack>

      <Divider />
      <Text size="xs" c="dimmed">
        Версия документа: {version}. Согласия, принятые под предыдущей
        редакцией, сохраняют свою версию в журнале согласий.
      </Text>
    </Stack>
  );
}

export function LegalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap="sm">
      <Title order={2} size="h4">
        {title}
      </Title>
      <Box>{children}</Box>
    </Stack>
  );
}

export function LegalParagraph({ children }: { children: ReactNode }) {
  return (
    <Text
      size="sm"
      style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}
    >
      {children}
    </Text>
  );
}

export function LegalList({ items }: { items: readonly ReactNode[] }) {
  return (
    <List size="sm" spacing={6} withPadding>
      {items.map((item, index) => (
        <List.Item key={index}>{item}</List.Item>
      ))}
    </List>
  );
}
