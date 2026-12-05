import { Box, Divider, List, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { LEGAL_DRAFT_NOTE } from "../../lib/legal/operator";
import classes from "./LegalDocumentPage.module.css";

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
      <header className={classes.head}>
        <div className={classes.eyebrow}>Юридический документ</div>
        <Title order={1} className={classes.title}>
          {title}
        </Title>
        <p className={classes.summary}>{summary}</p>
        <div className={classes.meta}>Редакция от {version}</div>
      </header>

      <div className={classes.warning} role="note">
        <span className={classes.warningLabel}>
          Черновик: нужна проверка юристом
        </span>
        <p className={classes.warningText}>{LEGAL_DRAFT_NOTE}</p>
      </div>

      <Stack gap="xl" className={classes.content}>
        {children}
      </Stack>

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
      <Title order={2} size="h4" className={classes.sectionTitle}>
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
      className={classes.paragraph}
      style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}
    >
      {children}
    </Text>
  );
}

export function LegalList({ items }: { items: readonly ReactNode[] }) {
  return (
    <List size="sm" spacing={6} withPadding className={classes.list}>
      {items.map((item, index) => (
        <List.Item key={index}>{item}</List.Item>
      ))}
    </List>
  );
}
