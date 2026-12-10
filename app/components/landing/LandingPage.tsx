import {
  Accordion,
  Anchor,
  Button,
  Container,
  Text,
  Title,
} from "@mantine/core";
import IconArrowRight from "@tabler/icons-react/icons/IconArrowRight";
import IconArrowUpRight from "@tabler/icons-react/icons/IconArrowUpRight";
import IconCheck from "@tabler/icons-react/icons/IconCheck";
import IconFileDescription from "@tabler/icons-react/icons/IconFileDescription";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconSignature from "@tabler/icons-react/icons/IconSignature";
import IconWallet from "@tabler/icons-react/icons/IconWallet";
import { Link } from "react-router";

import { ServiceWorkerRegistration } from "../ServiceWorkerRegistration";
import { SiteFooter } from "../SiteFooter";
import { formatAiDrafts } from "../../lib/landing/pricing";
import {
  annualNote,
  AUDIENCES,
  CAPABILITIES,
  planAction,
  SAMPLE_PDF_URL,
  STEPS,
} from "./content";
import classes from "./LandingPage.module.css";
import type { LandingData } from "./types";

function restPositionsLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;

  if (mod10 === 1 && mod100 !== 11) return "позиция";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return "позиции";
  }

  return "позиций";
}

const STEP_ICONS = [IconFileDescription, IconLink, IconSignature, IconWallet];

function EstimatePaper({ data }: { data: LandingData }) {
  const { example } = data;

  return (
    <div className={classes.paperWrap}>
      <div className={classes.paperShadow} aria-hidden="true" />
      <article className={classes.paper} data-testid="public-page-example">
        <div className={classes.paperTop}>
          <div>
            <span className={classes.paperLabel}>СМЕТА</span>
            <strong>
              {example.number ? `№ ${example.number}` : "№ 24/06"}
            </strong>
          </div>
          <span className={classes.stamp}>Согласовано</span>
        </div>

        <h2 className={classes.paperTitle}>{example.title}</h2>
        <div className={classes.paperMeta}>
          <span>{example.contractor}</span>
          <span>{example.date}</span>
        </div>

        <div className={classes.paperRows}>
          {example.rows.slice(0, 4).map((row) => (
            <div key={row.label} className={classes.paperRow}>
              <span>{row.label}</span>
              <strong>{row.value}</strong>
            </div>
          ))}
          {example.rows.length > 4 ? (
            <div className={classes.paperRow}>
              <span>
                … и ещё {example.rows.length - 4}{" "}
                {restPositionsLabel(example.rows.length - 4)} в полной смете
              </span>
            </div>
          ) : null}
        </div>

        <div className={classes.paperTotal}>
          <span>Итого для заказчика</span>
          <strong data-testid="example-total">{example.total}</strong>
        </div>

        <div className={classes.paperFooter}>
          <span>PDF · ссылка · QR</span>
          <a href={SAMPLE_PDF_URL}>Скачать PDF</a>
        </div>
      </article>

      <div className={classes.docNote}>
        <span className={classes.docNoteDot} />
        <div>
          <strong>Ссылка уже у заказчика</strong>
          <span>Открыта на телефоне, без регистрации</span>
          <a href={SAMPLE_PDF_URL} className={classes.docNoteLink}>
            Посмотреть пример PDF
          </a>
        </div>
      </div>
    </div>
  );
}

function SectionHead({
  index,
  title,
  description,
}: {
  index: string;
  title: string;
  description?: string;
}) {
  return (
    <div className={classes.sectionHead}>
      <span className={classes.sectionIndex}>{index}</span>
      <div>
        <Title order={2} className={classes.sectionTitle}>
          {title}
        </Title>
        {description ? (
          <Text component="p" className={classes.sectionDescription}>
            {description}
          </Text>
        ) : null}
      </div>
    </div>
  );
}

export function LandingPage({ data }: { data: LandingData }) {
  const { signedIn, pricing, faq } = data;
  const primaryTo = signedIn ? "/estimates" : "/signup";
  const primaryLabel = signedIn ? "Перейти к сметам" : "Создать смету";

  return (
    <div className={classes.root}>
      <ServiceWorkerRegistration />

      <div className={classes.announcement}>
        <Container size="lg">
          <div className={classes.announcementInner}>
            <span>Для бригад, прорабов и ИП в отделке</span>
            <span className={classes.announcementRight}>
              3 сметы бесплатно · без карты
            </span>
          </div>
        </Container>
      </div>

      <header className={classes.header}>
        <Container size="lg">
          <div className={classes.headerInner}>
            <Link
              to="/"
              className={classes.wordmark}
              aria-label="Смета — на главную"
            >
              СМЕТА<span>®</span>
            </Link>

            <nav className={classes.nav} aria-label="Основная навигация">
              <a href="#how">Как работает</a>
              <a href="#product">Что внутри</a>
              <a href="#pricing">Тарифы</a>
              <Link to="/shablony">Шаблоны</Link>
              <Link to="/smeta-na-remont">Смета на ремонт</Link>
            </nav>

            <div className={classes.headerActions}>
              {signedIn ? (
                <Button
                  component={Link}
                  to="/estimates"
                  variant="subtle"
                  color="dark"
                  size="sm"
                >
                  Мои сметы
                </Button>
              ) : (
                <Button
                  component={Link}
                  to="/login"
                  variant="subtle"
                  color="dark"
                  size="sm"
                >
                  Войти
                </Button>
              )}
              <Button
                component={Link}
                to={primaryTo}
                size="sm"
                className={classes.darkButton}
              >
                {primaryLabel}
              </Button>
            </div>
          </div>
        </Container>
      </header>

      <main>
        <section className={classes.hero}>
          <Container size="lg">
            <div className={classes.heroGrid}>
              <div className={classes.heroCopy}>
                <div className={classes.eyebrow}>
                  Смета, КП и деньги в одном месте
                </div>

                <Title order={1} className={classes.heroTitle}>
                  Смета и КП для ремонта — за пять минут
                </Title>

                <p className={classes.heroLead}>
                  Заказчик откроет её на телефоне и увидит состав, цены и итог.
                  На «Про» он ещё и согласует смету, а вы отметите аванс, этапы
                  и остаток — без Excel и переписки.
                </p>

                <div className={classes.heroActions}>
                  <Button
                    component={Link}
                    to="/demo"
                    size="lg"
                    className={classes.primaryButton}
                    rightSection={<IconArrowUpRight size={18} stroke={2} />}
                  >
                    Попробовать демо
                  </Button>
                  <Button
                    component={Link}
                    to={primaryTo}
                    size="lg"
                    variant="outline"
                    color="dark"
                  >
                    {primaryLabel}
                  </Button>
                </div>

                <div className={classes.proofRow}>
                  <span>
                    <IconCheck size={15} stroke={2.4} />
                    Без регистрации в демо
                  </span>
                  <span>
                    <IconCheck size={15} stroke={2.4} />
                    Ссылка заказчику
                  </span>
                  <span>
                    <IconCheck size={15} stroke={2.4} />
                    PDF и оплаты
                  </span>
                </div>
              </div>

              <EstimatePaper data={data} />
            </div>
          </Container>
        </section>

        <section className={classes.stats} aria-label="Коротко о продукте">
          <Container size="lg">
            <div className={classes.statsGrid}>
              <div className={classes.stat}>
                <strong>5 минут</strong>
                <span>на первую смету</span>
              </div>
              <div className={classes.stat}>
                <strong>3 сметы</strong>
                <span>бесплатно на старте</span>
              </div>
              <div className={classes.stat}>
                <strong>0 ₽</strong>
                <span>демо и вход без карты</span>
              </div>
              <div className={classes.stat}>
                <strong>1 процесс</strong>
                <span>от расчёта до оплаты</span>
              </div>
            </div>
          </Container>
        </section>

        <section className={classes.section} id="how">
          <Container size="lg">
            <SectionHead
              index="01 / Процесс"
              title="Один процесс вместо пяти вкладок"
              description="Смета не заканчивается на цифре. Дальше — ссылка, согласование, оплаты и акт. Всё связано с одной версией документа."
            />

            <div className={classes.stepsGrid}>
              {STEPS.map((step, index) => {
                const Icon = STEP_ICONS[index] ?? IconFileDescription;

                return (
                  <div key={step.title} className={classes.step}>
                    <div className={classes.stepTop}>
                      <span className={classes.stepNumber}>0{index + 1}</span>
                      <Icon size={20} stroke={1.7} />
                    </div>
                    <h3>{step.title}</h3>
                    <p>{step.text}</p>
                    <span className={classes.stepTag}>{step.short}</span>
                  </div>
                );
              })}
            </div>
          </Container>
        </section>

        <section className={classes.section} id="product">
          <Container size="lg">
            <div className={classes.productGrid}>
              <div className={classes.productIntro}>
                <span className={classes.sectionIndex}>02 / Что внутри</span>
                <Title order={2} className={classes.productTitle}>
                  Не только цифры. Весь путь до оплаты.
                </Title>
                <p className={classes.productLead}>
                  Excel показывает сумму. Смета показывает, что с ней
                  происходит: кто открыл, что согласовал, сколько заплатил и
                  какие работы закрыты.
                </p>
                <div className={classes.productNote}>
                  <span>Для бригад до 20 человек</span>
                  <span>Сметы без ограничения</span>
                  <span>Без внедрения и нормативных баз</span>
                </div>
              </div>

              <div className={classes.featureList}>
                {CAPABILITIES.map((item, index) => (
                  <div key={item.title} className={classes.featureRow}>
                    <span className={classes.featureIndex}>
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <h3>{item.title}</h3>
                      <p>{item.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Container>
        </section>

        <section className={classes.audienceSection}>
          <Container size="lg">
            <SectionHead
              index="03 / Для кого"
              title="Для тех, кто считает и отвечает за результат"
              description="Бригадир, прораб или ИП. Один инструмент, один язык и никакой отдельной CRM."
            />

            <div className={classes.audienceGrid}>
              {AUDIENCES.map((item, index) => (
                <div key={item.title} className={classes.audience}>
                  <span className={classes.audienceIndex}>0{index + 1}</span>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                  <span className={classes.audienceMeta}>{item.meta}</span>
                </div>
              ))}
            </div>
          </Container>
        </section>

        <section className={classes.section} id="pricing">
          <Container size="lg">
            <SectionHead
              index="04 / Тарифы"
              title="Платите за то, чем пользуетесь"
              description={
                pricing.annualEnabled
                  ? "Цены — из того же каталога, что и оплата. Годовая оплата — 12 месяцев со скидкой 15%."
                  : "Цены — из того же каталога, что и оплата. Начните бесплатно: карта не нужна."
              }
            />

            <div className={classes.priceTable}>
              <div className={classes.priceHeadRow} aria-hidden="true">
                <span>Тариф</span>
                <span>Что входит</span>
                <span>Цена</span>
                <span />
              </div>

              {pricing.cards.map((card) => {
                const action = planAction(card, signedIn);
                const annual = annualNote(card);

                return (
                  <div
                    key={card.tier}
                    className={
                      card.featured
                        ? `${classes.priceRow} ${classes.priceRowFeatured}`
                        : classes.priceRow
                    }
                    data-testid={`plan-${card.tier}`}
                  >
                    <div className={classes.planName}>
                      <div className={classes.planNameLine}>
                        <h3>{card.name}</h3>
                        {card.featured ? (
                          <span className={classes.featuredTag}>
                            Чаще всего
                          </span>
                        ) : null}
                      </div>
                      <p>{card.description}</p>
                    </div>

                    <ul className={classes.planFeatures}>
                      {card.highlights.map((highlight) => (
                        <li key={highlight}>{highlight}</li>
                      ))}
                      {card.showAiDraftsLine ? (
                        <li>{formatAiDrafts(card.aiDraftsPerMonth)}</li>
                      ) : null}
                    </ul>

                    <div className={classes.planPrice}>
                      <div>
                        <strong>{card.priceLabel}</strong>
                        <span>{card.priceNote}</span>
                      </div>
                      {annual ? <small>{annual}</small> : null}
                    </div>

                    <Button
                      component={Link}
                      to={action.to}
                      variant={card.featured ? "filled" : "outline"}
                      color="dark"
                      className={
                        card.featured
                          ? `${classes.planButton} ${classes.planButtonFeatured}`
                          : classes.planButton
                      }
                    >
                      {action.label}
                    </Button>
                  </div>
                );
              })}
            </div>

            <p className={classes.pricingFootnote}>
              Оплата через ЮKassa. Подписку можно отменить в любой момент —
              доступ сохранится до конца оплаченного периода. Цены указаны в
              рублях.
            </p>
          </Container>
        </section>

        <section
          className={`${classes.section} ${classes.faqSection}`}
          id="faq"
        >
          <Container size="lg">
            <div className={classes.faqGrid}>
              <div className={classes.faqIntro}>
                <span className={classes.sectionIndex}>05 / Вопросы</span>
                <Title order={2} className={classes.faqTitle}>
                  Коротко о главном
                </Title>
                <Text component="p" className={classes.sectionDescription}>
                  Цена, данные, отмена, лимиты ИИ и бесплатный вход.
                </Text>

                <div className={classes.faqSupport}>
                  <span className={classes.faqSupportLabel}>
                    Не нашли ответ?
                  </span>
                  <a
                    href="mailto:al.kulchenko@gmail.com"
                    className={classes.faqSupportLink}
                  >
                    al.kulchenko@gmail.com
                    <IconArrowUpRight size={14} stroke={2} />
                  </a>
                  <span className={classes.faqSupportNote}>
                    Отвечаем в течение рабочего дня.
                  </span>
                </div>
              </div>

              <Accordion
                variant="separated"
                radius={0}
                className={classes.accordion}
                defaultValue="0"
              >
                {faq.map((entry, index) => (
                  <Accordion.Item key={entry.question} value={String(index)}>
                    <Accordion.Control className={classes.faqControl}>
                      <span className={classes.faqNumber}>
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className={classes.faqQuestion}>
                        {entry.question}
                      </span>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Text size="sm" className={classes.accordionText}>
                        {entry.answer}
                      </Text>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            </div>
          </Container>
        </section>

        <section className={classes.finalCta}>
          <Container size="lg">
            <div className={classes.finalCtaGrid}>
              <div>
                <span className={classes.finalEyebrow}>Начните с демо</span>
                <Title order={2} c="white" className={classes.finalTitle}>
                  Первая смета — сегодня. Без карты и внедрения.
                </Title>
                <p className={classes.finalLead}>
                  Поменяйте цифры в демо или создайте аккаунт и получите три
                  сметы бесплатно. Ссылку заказчику можно отправить сразу.
                </p>
              </div>

              <div className={classes.finalActions}>
                <Button
                  component={Link}
                  to="/demo"
                  size="lg"
                  className={classes.lightButton}
                  rightSection={<IconArrowRight size={18} />}
                >
                  Попробовать демо
                </Button>
                <Button
                  component={Link}
                  to={primaryTo}
                  size="lg"
                  variant="outline"
                  color="white"
                  className={classes.outlineLightButton}
                >
                  {primaryLabel}
                </Button>
                <Anchor
                  component={Link}
                  to="/shablony"
                  className={classes.finalLink}
                >
                  Скачать шаблон сметы в Excel или PDF
                </Anchor>
              </div>
            </div>
          </Container>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
