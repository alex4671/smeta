import {
  Alert,
  Anchor,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Container,
  Divider,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Guide, GuideSection } from "../../content/guides/types";
import { SiteFooter } from "../SiteFooter";
import { formatRuDate } from "../../lib/utils/dates";

/**
 * The one renderer every guide shares. Sections are data, so the heading
 * order, the table markup, the author line and the call to action cannot drift
 * between pages. A route only supplies the guide and, when it needs one, an
 * extra block (download card, PDF preview, tariff table).
 */
export type GuidePageProps = {
  guide: Guide;
  /** Rendered between the lead and the table of contents. */
  intro?: React.ReactNode;
  /** Rendered after the sections and before the FAQ. */
  children?: React.ReactNode;
};

const CALLOUT_COLOR = {
  info: "blue",
  warning: "yellow",
  success: "green",
} as const;

function ContentHeader() {
  return (
    <Box
      component="header"
      py="sm"
      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
    >
      <Container size="lg">
        <Group justify="space-between" gap="sm" wrap="wrap">
          <Anchor component={Link} to="/" underline="never" c="bright">
            <Text fw={700} fz="lg">
              Смета
            </Text>
          </Anchor>

          <Group gap="md" wrap="nowrap" visibleFrom="md">
            <Anchor component={Link} to="/shablony" c="dimmed" size="sm">
              Шаблоны
            </Anchor>
            <Anchor component={Link} to="/smeta-na-remont" c="dimmed" size="sm">
              Как составить смету
            </Anchor>
            <Anchor component={Link} to="/dlya-brigad" c="dimmed" size="sm">
              Для бригад
            </Anchor>
          </Group>

          <Group gap="xs" justify="flex-end" wrap="wrap">
            <Button component={Link} to="/demo" variant="default" size="sm">
              Демо
            </Button>
            <Button component={Link} to="/signup" size="sm">
              Создать смету
            </Button>
          </Group>
        </Group>
      </Container>
    </Box>
  );
}

function BreadcrumbsLine({ guide }: { guide: Guide }) {
  return (
    <Breadcrumbs
      separator="→"
      aria-label="Хлебные крошки"
      styles={{ separator: { color: "var(--mantine-color-dimmed)" } }}
    >
      {guide.breadcrumbs.map((crumb, index) => {
        const last = index === guide.breadcrumbs.length - 1;

        return last ? (
          <Text key={crumb.path} size="sm" c="dimmed">
            {crumb.name}
          </Text>
        ) : (
          <Anchor
            key={crumb.path}
            component={Link}
            to={crumb.path}
            size="sm"
            c="dimmed"
          >
            {crumb.name}
          </Anchor>
        );
      })}
    </Breadcrumbs>
  );
}

function GuideTable({ table }: { table: NonNullable<GuideSection["table"]> }) {
  return (
    <Table.ScrollContainer minWidth={520}>
      <Table withTableBorder withColumnBorders striped>
        <Table.Thead>
          <Table.Tr>
            {table.headers.map((header) => (
              <Table.Th key={header}>
                <Text size="sm" fw={600}>
                  {header}
                </Text>
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {table.rows.map((row, rowIndex) => (
            <Table.Tr key={row.join("|") + rowIndex}>
              {row.map((cell, cellIndex) => (
                <Table.Td
                  key={cellIndex}
                  style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}
                >
                  <Text size="sm" fw={cellIndex === 0 ? 500 : 400}>
                    {cell}
                  </Text>
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
        {table.caption ? (
          <Table.Caption>
            <Text size="xs" c="dimmed">
              {table.caption}
            </Text>
          </Table.Caption>
        ) : null}
      </Table>
    </Table.ScrollContainer>
  );
}

function GuideBody({ guide }: { guide: Guide }) {
  return (
    <>
      {guide.sections.map((section, index) => (
        <Stack
          gap="sm"
          key={section.heading}
          id={"section-" + (index + 1)}
          style={{ scrollMarginTop: 24 }}
        >
          <Title order={2} size="h3">
            {section.heading}
          </Title>

          {section.paragraphs?.map((paragraph) => (
            <Text key={paragraph}>{paragraph}</Text>
          ))}

          {section.bullets ? (
            <List spacing={6} size="sm">
              {section.bullets.map((bullet) => (
                <List.Item key={bullet}>{bullet}</List.Item>
              ))}
            </List>
          ) : null}

          {section.table ? <GuideTable table={section.table} /> : null}

          {section.callout ? (
            <Alert
              variant="light"
              color={CALLOUT_COLOR[section.callout.tone ?? "info"] ?? "blue"}
              title={section.callout.title}
            >
              <Text size="sm">{section.callout.text}</Text>
            </Alert>
          ) : null}
        </Stack>
      ))}
    </>
  );
}

export function GuidePage({ guide, intro, children }: GuidePageProps) {
  return (
    <Box
      style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}
    >
      <ContentHeader />

      <Box component="main" style={{ flex: 1 }}>
        <Container size="md" py={{ base: "lg", sm: 48 }}>
          <Stack gap="lg">
            <Stack gap="sm">
              <BreadcrumbsLine guide={guide} />
              <Title
                order={1}
                size="h1"
                style={{ textWrap: "balance", overflowWrap: "anywhere" }}
              >
                {guide.h1}
              </Title>
              <Text size="lg" c="dimmed">
                {guide.lead}
              </Text>
              <Text size="sm" c="dimmed">
                {guide.author} · опубликовано {formatRuDate(guide.publishedAt)}{" "}
                · обновлено {formatRuDate(guide.updatedAt)}
              </Text>
            </Stack>

            {intro}

            <Paper withBorder radius="md" p="md">
              <Stack gap="xs">
                <Title order={2} size="h5">
                  Содержание
                </Title>
                <List size="sm" spacing={4}>
                  {guide.sections.map((section, index) => (
                    <List.Item key={section.heading}>
                      <Anchor href={"#section-" + (index + 1)} c="dimmed">
                        {section.heading}
                      </Anchor>
                    </List.Item>
                  ))}
                </List>
              </Stack>
            </Paper>

            <GuideBody guide={guide} />

            {children}

            <Divider />

            <Stack gap="md">
              <Title order={2} size="h3">
                Частые вопросы
              </Title>
              {guide.faq.map((entry) => (
                <Stack gap={4} key={entry.question}>
                  <Title order={3} size="h5">
                    {entry.question}
                  </Title>
                  <Text size="sm" c="dimmed">
                    {entry.answer}
                  </Text>
                </Stack>
              ))}
            </Stack>

            <Paper withBorder radius="md" p={{ base: "lg", sm: "xl" }}>
              <Stack gap="md" align="flex-start">
                <Title order={2} size="h3">
                  Соберите смету за пару минут
                </Title>
                <Text c="dimmed" maw={640}>
                  Демо-редактор открывается без регистрации и карты. Первые три
                  сметы — бесплатно: можно отправить заказчику ссылку и PDF.
                  Согласование и оплата — на «Про».
                </Text>
                <Group gap="sm">
                  <Button component={Link} to="/demo" size="md">
                    Открыть демо-редактор
                  </Button>
                  <Button
                    component={Link}
                    to="/signup"
                    variant="light"
                    size="md"
                  >
                    Создать смету бесплатно
                  </Button>
                </Group>
                <Text size="xs" c="dimmed">
                  Сохранение, ссылка и PDF — после входа. Демо можно попробовать
                  сразу.
                </Text>
              </Stack>
            </Paper>

            <Stack gap="md">
              <Title order={2} size="h3">
                Читайте дальше
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                {guide.related.map((link) => (
                  <Card key={link.href} withBorder radius="md" p="lg">
                    <Stack gap={4}>
                      <Anchor
                        component={Link}
                        to={link.href}
                        fw={600}
                        style={{
                          minHeight: 44,
                          display: "flex",
                          alignItems: "center",
                        }}
                      >
                        {link.label}
                      </Anchor>
                      {link.description ? (
                        <Text size="sm" c="dimmed">
                          {link.description}
                        </Text>
                      ) : null}
                    </Stack>
                  </Card>
                ))}
              </SimpleGrid>
            </Stack>
          </Stack>
        </Container>
      </Box>

      <SiteFooter />
    </Box>
  );
}
