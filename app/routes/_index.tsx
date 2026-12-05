import {
  Accordion,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Container,
  Divider,
  Group,
  List,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link, redirect } from "react-router";

import type { Route } from "./+types/_index";
import { ServiceWorkerRegistration } from "../components/ServiceWorkerRegistration";
import { SiteFooter } from "../components/SiteFooter";
import { optionalSession } from "../lib/auth/session.server";
import { findVerifiedBrandByHost } from "../lib/brand/brand-settings.server";
import { normalizeHost } from "../lib/brand/domain";
import { getPageForUser } from "../lib/brigade/brigade.server";
import { billingConfig } from "../lib/billing/config.server";
import { planTiers } from "../lib/billing/plans.server";
import { landingJsonLd, landingMeta } from "../lib/landing/meta";
import {
  buildLandingPricing,
  formatAiDrafts,
  type LandingPlanCard,
} from "../lib/landing/pricing";
import { buildLandingSampleView } from "../lib/landing/sample-view";
import { canonicalUrl } from "../lib/seo/origin.server";

const SAMPLE_PDF_URL = "/smeta-sample.pdf";

const AUDIENCE = [
  {
    title: "Бригадир",
    text: "Считает сам после объекта. Нужно быстро собрать работы, показать заказчику аккуратную смету и не потерять договорённости.",
  },
  {
    title: "Прораб",
    text: "Ведёт несколько объектов. Важно видеть, что согласовано, сколько получено и что осталось в долге.",
  },
  {
    title: "ИП в отделке",
    text: "Сам отвечает за смету, документы и деньги. Нужен один процесс без внедрения и обучения.",
  },
] as const;

const STEPS = [
  {
    title: "Создайте смету",
    text: "Разделы, позиции, количество и цена. Свои расценки, материалы и итог считаются сразу.",
  },
  {
    title: "Отправьте ссылку",
    text: "Скопируйте ссылку в любой мессенджер. Заказчик откроет смету на телефоне без регистрации и установки приложения.",
  },
  {
    title: "Получите согласование на «Про»",
    text: "На тарифе «Про» заказчик согласует смету, задаст вопрос или отклонит её с причиной. Вы увидите дату, имя и телефон.",
  },
  {
    title: "Доведите до оплаты",
    text: "Запишите аванс, этапы и остаток — сервис сам посчитает долг и просрочку. На «Про» заказчик может оплатить этап по ссылке, а акт закроет выполненные работы.",
  },
] as const;

const WORKS = [
  "Редактор смет с итогами по разделам",
  "Свой прайс и пакеты работ",
  "Материалы, себестоимость и маржа",
  "Варианты бюджета: стандарт, комфорт, премиум",
  "PDF с условиями, QR и вашими контактами",
  "Публичная ссылка; согласование — на «Про»",
  "График платежей и учёт оплат",
  "Фотографии, Telegram-уведомления и демо без регистрации",
  "Акт выполненных работ и прогресс по актам",
  "Онлайн-оплата заказчиком по ссылке и чек",
] as const;

const SOON = [
  "Мобильное приложение в сторах",
  "Интеграции с 1С и CRM",
] as const;

type LandingExample = {
  title: string;
  number: string | null;
  date: string | null;
  validUntil: string | null;
  contractor: string | null;
  contractorPhone: string | null;
  total: string;
  rows: Array<{ label: string; value: string }>;
};

export async function loader({ request }: Route.LoaderArgs) {
  // A verified custom domain opens the owner's public page instead of the
  // marketing site. The Host header is the only input; there is no wildcard
  // DNS automation, and a downgraded owner stops matching on the next request.
  const host = normalizeHost(
    request.headers.get("host") ?? new URL(request.url).host,
  );
  const custom = await findVerifiedBrandByHost(host);

  if (custom) {
    const page = await getPageForUser(custom.userId);

    if (page?.enabled) throw redirect("/b/" + page.slug);
  }

  const session = await optionalSession(request);
  const sample = buildLandingSampleView();
  const config = billingConfig();
  const pricing = buildLandingPricing(
    planTiers({ annualEnabled: config.annualEnabled }),
  );

  const example: LandingExample = {
    title: sample.title,
    number: sample.number,
    date: sample.documentDateLabel,
    validUntil: sample.validUntilLabel,
    contractor: sample.contractor.name,
    contractorPhone: sample.contractor.phone,
    total: sample.totalLabel,
    rows: sample.sections
      .flatMap((section) => section.items)
      .slice(0, 5)
      .map((item) => ({ label: item.name, value: item.totalLabel })),
  };

  return {
    signedIn: session !== null,
    canonicalUrl: canonicalUrl(request, "/"),
    example,
    pricing,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const url = loaderData?.canonicalUrl;
  const faq = faqEntries({
    annualEnabled: loaderData?.pricing.annualEnabled ?? false,
  });

  return [
    ...landingMeta({ url }),
    ...(url && loaderData
      ? landingJsonLd({
          url,
          offers: loaderData.pricing.cards.map((card) => ({
            name: card.name,
            priceMinor: card.priceMinor,
          })),
          faq,
        })
      : []),
  ];
}

function LandingHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <Box
      component="header"
      py="sm"
      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
    >
      <Container size="lg">
        <Group justify="space-between" gap="sm" wrap="nowrap">
          <Anchor component={Link} to="/" underline="never" c="bright">
            <Text fw={700} fz="lg">
              Смета
            </Text>
          </Anchor>

          <Group gap="md" wrap="nowrap" visibleFrom="md">
            <Anchor href="#how" c="dimmed" size="sm" underline="hover">
              Как это работает
            </Anchor>
            <Anchor href="#pricing" c="dimmed" size="sm" underline="hover">
              Тарифы
            </Anchor>
            <Anchor component={Link} to="/shablony" c="dimmed" size="sm">
              Шаблоны
            </Anchor>
            <Anchor component={Link} to="/smeta-na-remont" c="dimmed" size="sm">
              Смета на ремонт
            </Anchor>
            <Anchor href="#faq" c="dimmed" size="sm" underline="hover">
              Вопросы
            </Anchor>
          </Group>

          <Group gap="xs" justify="flex-end" wrap="wrap">
            {signedIn ? (
              <Button component={Link} to="/estimates" size="sm">
                Мои сметы
              </Button>
            ) : (
              <>
                <Button component={Link} to="/login" variant="subtle" size="sm">
                  Войти
                </Button>
                <Button component={Link} to="/signup" size="sm">
                  Создать смету
                </Button>
              </>
            )}
          </Group>
        </Group>
      </Container>
    </Box>
  );
}

function StatusRow({
  label,
  detail,
  color,
}: {
  label: string;
  detail: string;
  color: "green" | "blue";
}) {
  return (
    <Group gap="xs" align="flex-start" wrap="nowrap">
      <Badge
        variant="light"
        color={color}
        size="sm"
        circle
        aria-hidden="true"
        style={{ flex: "0 0 auto" }}
      >
        {color === "green" ? "✓" : "•"}
      </Badge>
      <Stack gap={0} style={{ minWidth: 0 }}>
        <Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>
          {label}
        </Text>
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {detail}
        </Text>
      </Stack>
    </Group>
  );
}

function ResultCard({ example }: { example: LandingExample }) {
  return (
    <Paper
      withBorder
      radius="lg"
      p={{ base: "md", sm: "lg" }}
      maw={460}
      w="100%"
      mx="auto"
      style={{
        boxShadow: "0 18px 50px light-dark(rgba(0,0,0,0.10), rgba(0,0,0,0.45))",
      }}
    >
      <Stack gap="md">
        <Group
          justify="space-between"
          align="flex-start"
          gap="sm"
          wrap="nowrap"
        >
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text fw={700} style={{ overflowWrap: "anywhere" }}>
              {example.title}
            </Text>
            <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {example.contractor}
            </Text>
          </Stack>
          <Badge variant="light" color="green" style={{ flex: "0 0 auto" }}>
            Согласована
          </Badge>
        </Group>

        <Divider />

        <Group justify="space-between" gap="sm" wrap="nowrap">
          <Text size="sm" c="dimmed">
            Итого для заказчика
          </Text>
          <Text fw={700} size="xl" style={{ whiteSpace: "nowrap" }}>
            {example.total}
          </Text>
        </Group>

        <Stack gap="sm">
          <StatusRow
            label="Отправлена"
            detail="ссылка без регистрации"
            color="green"
          />
          <StatusRow
            label="Открыта"
            detail="заказчик посмотрел смету"
            color="green"
          />
          <StatusRow
            label="Согласована"
            detail="имя, телефон и дата сохранены"
            color="green"
          />
          <StatusRow
            label="Оплата"
            detail="аванс и этапы — в графике платежей"
            color="blue"
          />
        </Stack>

        <Text size="xs" c="dimmed">
          Пример данных. Ваша смета проходит те же шаги.
        </Text>
      </Stack>
    </Paper>
  );
}

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description?: string;
}) {
  return (
    <Stack gap="xs" mb={{ base: "lg", sm: "xl" }} maw={720}>
      <Text size="sm" fw={600} c="dimmed" tt="uppercase" lts={0.6}>
        {eyebrow}
      </Text>
      <Title order={2} size="h2">
        {title}
      </Title>
      {description ? (
        <Text c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {description}
        </Text>
      ) : null}
    </Stack>
  );
}

function PublicPagePreview({ example }: { example: LandingExample }) {
  const subtitle = [
    example.number ? "№ " + example.number : null,
    example.date ? "от " + example.date : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Paper
      withBorder
      radius="lg"
      p={{ base: "md", sm: "lg" }}
      data-testid="public-page-example"
    >
      <Stack gap="sm">
        <Group
          justify="space-between"
          align="flex-start"
          gap="sm"
          wrap="nowrap"
        >
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text fw={700} style={{ overflowWrap: "anywhere" }}>
              {example.title}
            </Text>
            <Text size="xs" c="dimmed">
              {subtitle}
            </Text>
            <Text size="sm" fw={500}>
              {example.contractor}
            </Text>
          </Stack>
          <Badge variant="light" color="gray" style={{ flex: "0 0 auto" }}>
            Пример
          </Badge>
        </Group>

        <Divider />

        <Stack gap={8}>
          {example.rows.map((row) => (
            <Group
              key={row.label}
              justify="space-between"
              gap="sm"
              wrap="nowrap"
            >
              <Text size="sm" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                {row.label}
              </Text>
              <Text size="sm" fw={500} style={{ whiteSpace: "nowrap" }}>
                {row.value}
              </Text>
            </Group>
          ))}
        </Stack>

        <Divider />

        <Group justify="space-between" gap="sm" wrap="nowrap">
          <Text fw={600}>Итого</Text>
          <Text
            fw={700}
            size="xl"
            style={{ whiteSpace: "nowrap" }}
            data-testid="example-total"
          >
            {example.total}
          </Text>
        </Group>

        <Group gap="sm" grow>
          <Button disabled title="Кнопка согласования доступна на тарифе «Про»">
            Согласовать смету
          </Button>
          <Button
            component="a"
            href={SAMPLE_PDF_URL}
            target="_blank"
            rel="noreferrer"
            variant="default"
          >
            Скачать PDF
          </Button>
        </Group>

        <Text size="xs" c="dimmed">
          Так заказчик видит смету по вашей ссылке: без регистрации, установки
          приложения и горизонтальной прокрутки.
        </Text>
      </Stack>
    </Paper>
  );
}

function PricingCard({
  card,
  signedIn,
}: {
  card: LandingPlanCard;
  signedIn: boolean;
}) {
  const free = card.tier === "free";
  const to = free
    ? signedIn
      ? "/estimates"
      : "/signup"
    : signedIn
      ? "/billing"
      : "/signup";
  const label = free
    ? signedIn
      ? "Перейти к сметам"
      : "Начать бесплатно"
    : signedIn
      ? "Выбрать тариф"
      : "Создать аккаунт и выбрать";

  return (
    <Card
      withBorder
      radius="md"
      p="lg"
      data-testid={"plan-" + card.tier}
      style={
        card.featured
          ? {
              borderColor: "var(--mantine-primary-color-filled)",
              borderWidth: 2,
            }
          : undefined
      }
    >
      <Stack gap="sm" h="100%">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Title order={3} size="h5">
            {card.name}
          </Title>
          {card.featured ? (
            <Badge variant="light" color="blue" style={{ flex: "0 0 auto" }}>
              Чаще всего
            </Badge>
          ) : null}
        </Group>

        <Text size="sm" c="dimmed" style={{ minHeight: 42 }}>
          {card.description}
        </Text>

        <Stack gap={2}>
          <Group gap={6} align="baseline" wrap="wrap">
            <Text fw={700} size="xl" style={{ whiteSpace: "nowrap" }}>
              {card.priceLabel}
            </Text>
            <Text size="sm" c="dimmed">
              {card.priceNote}
            </Text>
          </Group>
          {card.annualLabel && card.annualSavingPercent !== null ? (
            <Text size="sm" c="dimmed">
              или {card.annualLabel} за год · −{card.annualSavingPercent}%
            </Text>
          ) : null}
        </Stack>

        <Divider />

        <List size="sm" spacing={6}>
          {card.highlights.map((highlight) => (
            <List.Item key={highlight}>{highlight}</List.Item>
          ))}
          {card.showAiDraftsLine ? (
            <List.Item>{formatAiDrafts(card.aiDraftsPerMonth)}</List.Item>
          ) : null}
        </List>

        <Button
          component={Link}
          to={to}
          variant={card.featured ? "filled" : "default"}
          fullWidth
          mt="auto"
        >
          {label}
        </Button>
      </Stack>
    </Card>
  );
}

export function faqEntries({ annualEnabled }: { annualEnabled: boolean }) {
  return [
    {
      question: "Сколько стоит и что входит в бесплатный тариф?",
      answer:
        "Бесплатно — три сметы, полный редактор, PDF с подписью сервиса, ссылка заказчику и 3 ИИ-черновика. Карта не нужна. Дальше — «Старт» за 690 ₽, «Про» за 1 490 ₽, «Бригада» за 2 990 ₽ и «Бизнес» за 6 990 ₽ в месяц; что входит, видно в таблице выше.",
    },
    ...(annualEnabled
      ? [
          {
            question: "Как считается годовая оплата?",
            answer:
              "Год — это 12 месяцев со скидкой 15%. Точная сумма указана в карточке тарифа, и именно она списывается при оплате. Например, «Про» стоит 1 490 ₽ в месяц или 15 198 ₽ за год.",
          },
        ]
      : []),
    {
      question: "Что заказчик увидит по ссылке?",
      answer:
        "Публичную страницу сметы: состав работ, количество, цены и итог. Заказчику не нужна регистрация или приложение. Он может скачать PDF и позвонить, а на «Про» — ещё и согласовать смету. Страница закрыта от поисковых систем, а ссылку можно отозвать.",
    },
    {
      question: "Как проходит согласование?",
      answer:
        "На тарифе «Про» и выше. Заказчик указывает имя и телефон, подтверждает согласие на обработку данных и нажимает «Согласовать смету». Вы видите дату, имя, телефон, версию сметы и получаете уведомление. Если что-то не подходит, заказчик может задать вопрос или отклонить смету с причиной.",
    },
    {
      question: "Можно ли принимать оплату в сервисе?",
      answer:
        "Да. Вручную — аванс, этапы и остаток, способ оплаты и комментарий: сервис считает полученное, ожидаемое, просрочку и остаток долга. На тарифе «Про» и выше заказчик может оплатить этап или его часть по ссылке без регистрации, с автоматическим чеком.",
    },
    {
      question: "Как закрыть выполненные работы?",
      answer:
        "На тарифе «Про» и выше из выбранных позиций и фактических объёмов формируется акт за период: с процентом выполнения, подписями и PDF. Акт ссылается на версию сметы и не меняет её, а заказчик видит прогресс на публичной странице.",
    },
    {
      question: "Какие лимиты у ИИ?",
      answer:
        "На бесплатном тарифе — 3 ИИ-черновика в месяц, на платных — 50, 200, 500 и 1 500 по лестнице тарифов. ИИ берёт цены из вашего прайса, помечает результат как черновик и никогда не отправляет смету заказчику без вашего подтверждения.",
    },
    {
      question: "Где хранятся данные и кто их видит?",
      answer:
        "Данные хранятся в сервисе. Публичная страница открывается только по ссылке с токеном и не индексируется. Ссылку можно отозвать в любой момент. Свои данные можно выгрузить или удалить в разделе «Аккаунт»; мы не подключаем сторонние трекеры.",
    },
    {
      question: "Можно ли отменить подписку и вернуть деньги?",
      answer:
        "Подписку можно отменить в любой момент в разделе «Оплата». Доступ сохранится до конца оплаченного периода, скрытых списаний нет. Условия возврата — в публичной оферте и правилах возврата; неиспользованную часть периода можно вернуть.",
    },
    {
      question: "Нужна ли карта, чтобы попробовать демо?",
      answer:
        "Нет. Демо-редактор работает без регистрации и карты на предзаполненной смете. Можно менять реквизиты, количество и цены и сразу видеть итог. Сохранение, отправка и PDF требуют входа; демо сохранится в браузере и создастся в один клик.",
    },
  ];
}

export default function Landing({ loaderData }: Route.ComponentProps) {
  const { signedIn, example, pricing } = loaderData;
  const primaryTo = signedIn ? "/estimates" : "/signup";
  const primaryLabel = signedIn ? "Перейти к сметам" : "Создать смету";
  const faq = faqEntries({ annualEnabled: pricing.annualEnabled });

  return (
    <Stack gap={0}>
      <ServiceWorkerRegistration />
      <LandingHeader signedIn={signedIn} />

      <Box component="main">
        <Box component="section" py={{ base: 40, sm: 72 }}>
          <Container size="lg">
            <SimpleGrid
              cols={{ base: 1, md: 2 }}
              spacing={{ base: 32, md: 56 }}
              verticalSpacing={{ base: 40, md: 32 }}
              style={{ alignItems: "center" }}
            >
              <Stack gap="lg">
                <Badge
                  variant="light"
                  color="gray"
                  size="lg"
                  radius="sm"
                  w="fit-content"
                >
                  Для бригад, прорабов и ИП в отделке
                </Badge>

                <Title order={1} fz={{ base: 36, sm: 52 }} lh={1.05} maw={660}>
                  Смета и КП для ремонта — за пять минут
                </Title>

                <Text fz={{ base: "lg", sm: "xl" }} c="dimmed" maw={620}>
                  Соберите смету и отправьте ссылку. Заказчик откроет её на
                  телефоне и увидит состав, цены и итог. На «Про» он ещё и
                  согласует смету, а вы отметите аванс, этапы и остаток — без
                  Excel и переписки.
                </Text>

                <Group gap="sm">
                  <Button component={Link} to="/demo" size="md">
                    Попробовать демо
                  </Button>
                  <Button
                    component={Link}
                    to={primaryTo}
                    variant="light"
                    size="md"
                  >
                    {primaryLabel}
                  </Button>
                  <Button
                    component="a"
                    href="#example"
                    variant="default"
                    size="md"
                  >
                    Пример страницы
                  </Button>
                </Group>

                <Text size="sm" c="dimmed">
                  Бесплатно — три сметы. Демо — без регистрации и карты.
                </Text>
              </Stack>

              <ResultCard example={example} />
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Для кого"
              title="Для тех, кто считает и отвечает за результат"
              description="Бригада до 10 человек, 5–20 смет в месяц. Без внедрения и нормативных баз."
            />

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
              {AUDIENCE.map((item) => (
                <Card key={item.title} withBorder radius="md" p="lg">
                  <Stack gap="xs">
                    <Text fw={700} fz="lg">
                      {item.title}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {item.text}
                    </Text>
                  </Stack>
                </Card>
              ))}
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          id="example"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Пример"
              title="Смета глазами заказчика"
              description="Не таблица на два экрана, а понятное предложение с итогом и кнопками. Ниже — макет публичной страницы и настоящий пример PDF."
            />

            <SimpleGrid
              cols={{ base: 1, md: 2 }}
              spacing={{ base: 32, md: 56 }}
            >
              <PublicPagePreview example={example} />

              <Stack gap="md">
                <Title order={3} size="h4">
                  Что увидит заказчик
                </Title>
                <List size="sm" spacing="sm">
                  <List.Item>
                    Состав работ, количество, цену и итог — без горизонтальной
                    прокрутки.
                  </List.Item>
                  <List.Item>
                    Кнопки «Скачать PDF» и «Позвонить»; на «Про» — ещё и
                    «Согласовать смету».
                  </List.Item>
                  <List.Item>
                    На «Про»: согласование с именем, телефоном и согласием на
                    обработку данных.
                  </List.Item>
                  <List.Item>
                    Страницу без индексации в поиске; ссылку можно отозвать.
                  </List.Item>
                </List>

                <Group gap="sm">
                  <Button
                    component="a"
                    href={SAMPLE_PDF_URL}
                    target="_blank"
                    rel="noreferrer"
                    variant="default"
                  >
                    Посмотреть пример PDF
                  </Button>
                  <Button component={Link} to="/demo" variant="light">
                    Открыть демо
                  </Button>
                </Group>

                <Text size="sm" c="dimmed">
                  Пример PDF собран тем же движком, что и ваши документы:
                  условия, реквизиты и QR на страницу сметы.
                </Text>
              </Stack>
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          id="how"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Как это работает"
              title="Создать → отправить → согласовать и оплатить"
            />

            <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="lg">
              {STEPS.map((step, index) => (
                <Stack key={step.title} gap="xs">
                  <Badge
                    variant="light"
                    color="gray"
                    size="lg"
                    radius="sm"
                    w="fit-content"
                  >
                    Шаг {index + 1}
                  </Badge>
                  <Title order={3} size="h4">
                    {step.title}
                  </Title>
                  <Text size="sm" c="dimmed">
                    {step.text}
                  </Text>
                </Stack>
              ))}
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <Paper withBorder radius="md" p={{ base: "lg", sm: "xl" }}>
              <Stack gap="md" align="flex-start">
                <Title order={2} size="h3">
                  Попробуйте редактор без регистрации
                </Title>
                <Text c="dimmed" maw={680}>
                  Откройте демо на предзаполненной смете: поменяйте количество
                  или цену и увидите, как пересчитывается итог. Сохранение,
                  ссылка и PDF — уже после входа.
                </Text>
                <Group gap="sm">
                  <Button component={Link} to="/demo" size="md">
                    Открыть демо-редактор
                  </Button>
                  <Button
                    component={Link}
                    to="/audit"
                    variant="default"
                    size="md"
                  >
                    Проверить смету
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Честно"
              title="Что уже работает, а что — скоро"
              description="Мы не прячем неготовые функции за формулировками. Вот как есть."
            />

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <Paper withBorder radius="md" p="lg">
                <Stack gap="sm">
                  <Title order={3} size="h5">
                    Уже работает
                  </Title>
                  <List size="sm" spacing={6}>
                    {WORKS.map((item) => (
                      <List.Item key={item}>{item}</List.Item>
                    ))}
                  </List>
                </Stack>
              </Paper>

              <Paper withBorder radius="md" p="lg">
                <Stack gap="sm">
                  <Title order={3} size="h5">
                    Скоро
                  </Title>
                  <List size="sm" spacing={6}>
                    {SOON.map((item) => (
                      <List.Item key={item}>{item}</List.Item>
                    ))}
                  </List>
                  <Text size="sm" c="dimmed">
                    Эти возможности появятся позже. Мы не продаём их как готовые
                    и не обещаем точную дату.
                  </Text>
                </Stack>
              </Paper>
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          id="pricing"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Тарифы"
              title="0 / 690 / 1 490 / 2 990 / 6 990 ₽"
              description={
                pricing.annualEnabled
                  ? "Цены — из того же каталога, что и оплата. Годовая оплата — 12 месяцев со скидкой 15%, точная сумма в карточке."
                  : "Цены — из того же каталога, что и оплата. Начните бесплатно: карта не нужна."
              }
            />

            <SimpleGrid
              cols={{ base: 1, xs: 2, md: 3, xl: 5 }}
              spacing="md"
              style={{ alignItems: "stretch" }}
            >
              {pricing.cards.map((card) => (
                <PricingCard key={card.tier} card={card} signedIn={signedIn} />
              ))}
            </SimpleGrid>

            <Text size="xs" c="dimmed" mt="md">
              Оплата через ЮKassa. Подписку можно отменить в любой момент —
              доступ сохранится до конца оплаченного периода. Цены указаны в
              рублях.
            </Text>
          </Container>
        </Box>

        <Box
          component="section"
          id="faq"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Вопросы"
              title="Частые вопросы"
              description="Цена, данные, отмена, лимиты ИИ и бесплатный вход."
            />

            <Accordion variant="separated" radius="md" chevronPosition="right">
              {faq.map((entry, index) => (
                <Accordion.Item key={entry.question} value={String(index)}>
                  <Accordion.Control>{entry.question}</Accordion.Control>
                  <Accordion.Panel>
                    <Text size="sm" c="dimmed">
                      {entry.answer}
                    </Text>
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Container size="lg">
            <Paper withBorder radius="md" p={{ base: "lg", sm: "xl" }}>
              <Stack gap="md" align="flex-start">
                <Title order={2} size="h3">
                  Начните с демо или трёх бесплатных смет
                </Title>
                <Text c="dimmed" maw={640}>
                  Демо — без регистрации и карты. Бесплатный тариф — три сметы,
                  чтобы попробовать на настоящем заказчике и отправить ему
                  ссылку.
                </Text>
                <Group gap="sm">
                  <Button component={Link} to="/demo" size="md">
                    Попробовать демо
                  </Button>
                  <Button
                    component={Link}
                    to={primaryTo}
                    variant="light"
                    size="md"
                  >
                    {primaryLabel}
                  </Button>
                </Group>
                <Text size="sm" c="dimmed">
                  Нужен файл? Скачайте{" "}
                  <Anchor component={Link} to="/shablony" size="sm">
                    шаблон сметы в Excel или PDF
                  </Anchor>{" "}
                  или прочитайте,{" "}
                  <Anchor component={Link} to="/smeta-na-remont" size="sm">
                    как составить смету на ремонт
                  </Anchor>
                  .
                </Text>
                <Text size="sm" c="dimmed">
                  Хотите сразу в браузере?{" "}
                  <Anchor component={Link} to="/sostavit-smetu" size="sm">
                    Составьте смету онлайн
                  </Anchor>{" "}
                  или сравните{" "}
                  <Anchor
                    component={Link}
                    to="/sravnenie-programm-dlya-smet"
                    size="sm"
                  >
                    программы для смет
                  </Anchor>
                  .
                </Text>
              </Stack>
            </Paper>
          </Container>
        </Box>
      </Box>

      <SiteFooter />
    </Stack>
  );
}
