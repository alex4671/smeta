import {
  Accordion,
  Button,
  Container,
  Table,
  Text,
  Title,
} from "@mantine/core";
import IconArrowRight from "@tabler/icons-react/icons/IconArrowRight";
import IconArrowUpRight from "@tabler/icons-react/icons/IconArrowUpRight";
import { Link } from "react-router";

import type { Guide, GuideSection } from "../../content/guides/types";
import { formatRuDate } from "../../lib/utils/dates";
import { MarketingShell } from "../marketing/MarketingShell";
import classes from "./GuidePage.module.css";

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

function pad(index: number) {
  return String(index + 1).padStart(2, "0");
}

function guideKind(path: string) {
  if (path.startsWith("/shablony")) return "Шаблоны документов";
  if (path === "/sravnenie-programm-dlya-smet") return "Сравнение программ";
  if (path === "/dlya-brigad") return "Для бригад и прорабов";
  if (path === "/sostavit-smetu") return "Как составить смету";
  if (path.startsWith("/smeta-na-")) return "Смета на работы";
  return "Гайд для ремонтных бригад";
}

function guideAsideText(path: string) {
  if (path.startsWith("/shablony")) {
    return "Готовые файлы и подсказки: что скачать, как подставить свои цены и что проверить перед отправкой.";
  }

  if (path === "/dlya-brigad") {
    return "Процесс, тарифы и ответы на вопросы, которые чаще всего задают бригады перед стартом.";
  }

  return "Практические заметки редакции «Сметы»: структура, примеры и чек-лист без общих советов.";
}

function BreadcrumbsLine({ guide }: { guide: Guide }) {
  return (
    <nav className={classes.breadcrumbs} aria-label="Хлебные крошки">
      {guide.breadcrumbs.map((crumb, index) => {
        const last = index === guide.breadcrumbs.length - 1;

        return (
          <span key={crumb.path} className={classes.crumb}>
            {last ? (
              <span aria-current="page">{crumb.name}</span>
            ) : (
              <Link to={crumb.path}>{crumb.name}</Link>
            )}
            {last ? null : <span className={classes.crumbArrow}>→</span>}
          </span>
        );
      })}
    </nav>
  );
}

function GuideTable({ table }: { table: NonNullable<GuideSection["table"]> }) {
  return (
    <div className={classes.tableWrap}>
      <Table.ScrollContainer minWidth={520}>
        <Table className={classes.table}>
          <Table.Thead>
            <Table.Tr>
              {table.headers.map((header) => (
                <Table.Th key={header}>{header}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {table.rows.map((row, rowIndex) => (
              <Table.Tr key={row.join("|") + rowIndex}>
                {row.map((cell, cellIndex) => (
                  <Table.Td key={cellIndex}>{cell}</Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {table.caption ? (
        <p className={classes.tableCaption}>{table.caption}</p>
      ) : null}
    </div>
  );
}

function Callout({
  callout,
}: {
  callout: NonNullable<GuideSection["callout"]>;
}) {
  return (
    <aside className={classes.callout} data-tone={callout.tone ?? "info"}>
      <span className={classes.calloutLabel}>
        {callout.tone === "warning"
          ? "Важно"
          : callout.tone === "success"
            ? "Полезно"
            : "К сведению"}
      </span>
      {callout.title ? (
        <strong className={classes.calloutTitle}>{callout.title}</strong>
      ) : null}
      <p className={classes.calloutText}>{callout.text}</p>
    </aside>
  );
}

function GuideBody({ guide }: { guide: Guide }) {
  return (
    <>
      {guide.sections.map((section, index) => (
        <section
          className={classes.section}
          key={section.heading}
          id={"section-" + (index + 1)}
        >
          <div className={classes.sectionHead}>
            <span className={classes.sectionNumber}>{pad(index)}</span>
            <Title order={2} className={classes.sectionTitle}>
              {section.heading}
            </Title>
          </div>

          {section.paragraphs?.map((paragraph) => (
            <p key={paragraph} className={classes.paragraph}>
              {paragraph}
            </p>
          ))}

          {section.bullets ? (
            <ul className={classes.bullets}>
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          ) : null}

          {section.table ? <GuideTable table={section.table} /> : null}

          {section.callout ? <Callout callout={section.callout} /> : null}
        </section>
      ))}
    </>
  );
}

function GuideFaq({ guide }: { guide: Guide }) {
  return (
    <section className={classes.faq}>
      <div className={classes.sectionHead}>
        <span className={classes.sectionNumber}>FAQ</span>
        <Title order={2} className={classes.sectionTitle}>
          Частые вопросы
        </Title>
      </div>

      <Accordion
        variant="separated"
        radius={0}
        className={classes.accordion}
        defaultValue="0"
      >
        {guide.faq.map((entry, index) => (
          <Accordion.Item key={entry.question} value={String(index)}>
            <Accordion.Control className={classes.accordionControl}>
              <span className={classes.faqNumber}>{pad(index)}</span>
              <span className={classes.faqQuestion}>{entry.question}</span>
            </Accordion.Control>
            <Accordion.Panel>
              <Text size="sm" className={classes.accordionText}>
                {entry.answer}
              </Text>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </section>
  );
}

function GuideCta() {
  return (
    <section className={classes.cta}>
      <div className={classes.ctaCopy}>
        <span className={classes.ctaEyebrow}>Демо без регистрации</span>
        <Title order={2} c="white" className={classes.ctaTitle}>
          Соберите смету за пару минут
        </Title>
        <p className={classes.ctaLead}>
          Демо-редактор открывается без регистрации и карты. Первые три сметы —
          бесплатно: можно отправить заказчику ссылку и PDF. Согласование и
          оплата — на «Про».
        </p>
      </div>

      <div className={classes.ctaActions}>
        <Button
          component={Link}
          to="/demo"
          size="lg"
          className={classes.ctaLight}
          rightSection={<IconArrowRight size={18} />}
        >
          Открыть демо-редактор
        </Button>
        <Button
          component={Link}
          to="/signup"
          size="lg"
          variant="outline"
          className={classes.ctaOutline}
        >
          Создать смету бесплатно
        </Button>
        <span className={classes.ctaNote}>
          Сохранение, ссылка и PDF — после входа. Демо можно попробовать сразу.
        </span>
      </div>
    </section>
  );
}

function RelatedLinks({ guide }: { guide: Guide }) {
  return (
    <section className={classes.related}>
      <div className={classes.sectionHead}>
        <span className={classes.sectionNumber}>Ещё</span>
        <Title order={2} className={classes.sectionTitle}>
          Читайте дальше
        </Title>
      </div>

      <div className={classes.relatedGrid}>
        {guide.related.map((link, index) => (
          <Link key={link.href} to={link.href} className={classes.relatedCard}>
            <span className={classes.relatedTop}>
              <span className={classes.relatedIndex}>{pad(index)}</span>
              <IconArrowUpRight size={16} stroke={1.8} />
            </span>
            <strong className={classes.relatedTitle}>{link.label}</strong>
            {link.description ? (
              <span className={classes.relatedText}>{link.description}</span>
            ) : null}
          </Link>
        ))}
      </div>
    </section>
  );
}

export function GuidePage({ guide, intro, children }: GuidePageProps) {
  return (
    <MarketingShell>
      <article>
        <header className={classes.hero}>
          <Container size="lg">
            <BreadcrumbsLine guide={guide} />

            <div className={classes.heroGrid}>
              <div className={classes.heroCopy}>
                <div className={classes.eyebrow}>{guideKind(guide.path)}</div>

                <Title order={1} className={classes.title}>
                  {guide.h1}
                </Title>

                <p className={classes.lead}>{guide.lead}</p>

                <div className={classes.meta}>
                  <span>{guide.author}</span>
                  <span>Опубликовано {formatRuDate(guide.publishedAt)}</span>
                  <span>Обновлено {formatRuDate(guide.updatedAt)}</span>
                </div>
              </div>

              <aside className={classes.heroAside}>
                <span className={classes.asideLabel}>В материале</span>
                <div className={classes.asideStats}>
                  <div>
                    <strong>{guide.sections.length}</strong>
                    <span>разделов</span>
                  </div>
                  <div>
                    <strong>{guide.faq.length}</strong>
                    <span>вопросов</span>
                  </div>
                  <div>
                    <strong>{guide.related.length}</strong>
                    <span>материалов</span>
                  </div>
                </div>
                <p className={classes.asideText}>
                  {guideAsideText(guide.path)}
                </p>
                <Button
                  component={Link}
                  to="/demo"
                  className={classes.asideButton}
                  rightSection={<IconArrowRight size={16} />}
                >
                  Открыть демо
                </Button>
              </aside>
            </div>
          </Container>
        </header>

        <section className={classes.body}>
          <Container size="lg">
            <div className={classes.bodyGrid}>
              <aside className={classes.rail}>
                <nav className={classes.toc} aria-label="Содержание">
                  <span className={classes.railLabel}>Содержание</span>
                  <ol className={classes.tocList}>
                    {guide.sections.map((section, index) => (
                      <li key={section.heading}>
                        <a href={"#section-" + (index + 1)}>
                          <span className={classes.tocNumber}>
                            {pad(index)}
                          </span>
                          <span>{section.heading}</span>
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>

                <div className={classes.railCta}>
                  <span className={classes.railLabel}>Демо</span>
                  <p>Смета без регистрации и карты.</p>
                  <Button
                    component={Link}
                    to="/demo"
                    size="sm"
                    variant="default"
                  >
                    Попробовать
                  </Button>
                </div>
              </aside>

              <div className={classes.prose}>
                {intro}
                <GuideBody guide={guide} />
                {children}
                <GuideFaq guide={guide} />
                <GuideCta />
                <RelatedLinks guide={guide} />
              </div>
            </div>
          </Container>
        </section>
      </article>
    </MarketingShell>
  );
}
