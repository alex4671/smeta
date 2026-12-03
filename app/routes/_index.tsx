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
import { Link } from "react-router";

import type { Route } from "./+types/_index";
import { ServiceWorkerRegistration } from "../components/ServiceWorkerRegistration";
import { SiteFooter } from "../components/SiteFooter";
import { optionalSession } from "../lib/auth/session.server";
import { landingMeta } from "../lib/landing/meta";
import { buildLandingSampleView } from "../lib/landing/sample-view";

const SAMPLE_PDF_URL = "/smeta-sample.pdf";

const AUDIENCE = [
  {
    title: "Бригадир",
    text: "Считает сам после объекта. Нужно быстро собрать работы и показать заказчику аккуратный документ, а не фото таблицы.",
  },
  {
    title: "Прораб",
    text: "Ведёт несколько объектов. Важно не терять расценки и подставлять прошлые позиции, а не считать всё заново.",
  },
  {
    title: "ИП в отделке",
    text: "Сам отвечает за смету и КП. Нужен документ с контактами и логотипом, без внедрения и обучения.",
  },
] as const;

const STEPS = [
  {
    title: "Добавьте работы",
    text: "Разделы, позиции, количество и цена. Прошлые позиции подставляют единицу и расценку.",
  },
  {
    title: "Проверьте итог",
    text: "Суммы по разделам и общий итог считаются сразу. Скидка или наценка — одним полем.",
  },
  {
    title: "Отправьте заказчику",
    text: "Скачайте PDF с контактами и логотипом или отправьте ссылку — заказчик откроет её без регистрации.",
  },
] as const;

const CAPABILITIES = [
  {
    title: "С телефона",
    text: "Редактор рассчитан на узкий экран: крупные поля, цифровая клавиатура, без горизонтальной прокрутки.",
  },
  {
    title: "Свои расценки",
    text: "Не нормативная база, а ваш прайс. При вводе работы сервис подсказывает прошлые позиции и цены.",
  },
  {
    title: "PDF с логотипом",
    text: "Разделы, количество, цена, итог и контакты. На платных тарифах — ваш логотип и без подписи сервиса.",
  },
  {
    title: "Ссылка заказчику",
    text: "Публичная страница на телефоне: смета, кнопка скачать PDF и кнопка позвонить. Ссылку можно отозвать.",
  },
] as const;

const FREE_FEATURES = [
  "До трёх смет",
  "Полный редактор и итоги",
  "PDF и ссылка заказчику",
  "Подпись «Сделано в Смете»",
] as const;

const PAID_FEATURES = [
  "Без ограничения на число смет",
  "PDF без подписи сервиса",
  "Логотип и контакты в PDF",
  "Всё из бесплатного тарифа",
] as const;

const FAQ = [
  {
    question: "Чем это лучше Excel?",
    answer:
      "В Excel вы вручную тянете формулы и собираете документ. Здесь сумма считается сразу, а PDF выглядит одинаково аккуратно на телефоне и в печати.",
  },
  {
    question: "Нужно ли проходить обучение?",
    answer:
      "Нет. Всё сводится к списку работ с количеством и ценой. Первую смету можно собрать за пять минут, без курсов и настройки.",
  },
  {
    question: "Нужны ли нормативные базы?",
    answer:
      "Нет. Сервис считает по вашим расценкам, а не по нормативным сборникам. Вы сами задаёте единицы и цены.",
  },
  {
    question: "Можно ли вести свой прайс?",
    answer:
      "Да. Сервис запоминает ваши прошлые позиции и подставляет единицу и цену, когда вы вводите похожее название работы.",
  },
  {
    question: "Что увидит заказчик по ссылке?",
    answer:
      "Смету в читаемом виде на телефоне, кнопку скачать PDF и кнопку позвонить. Регистрация заказчику не нужна.",
  },
  {
    question: "Можно ли заплатить за год?",
    answer:
      "Да. Годовая оплата дешевле месячной на 15%: например, «Про» стоит 15 198 ₽ за год вместо 17 880 ₽ при оплате по месяцам. Доступ действует весь оплаченный год, продление — по той же годовой цене.",
  },
  {
    question: "Что будет после отмены подписки?",
    answer:
      "Сметы останутся доступными: их можно открыть, скачать и отправить заказчику. Новые сверх бесплатного лимита в три сметы создать не получится.",
  },
] as const;

type LandingPreview = {
  title: string;
  number: string | null;
  date: string | null;
  contractor: string | null;
  rows: Array<{ label: string; value: string }>;
  total: string;
};

export async function loader({ request }: Route.LoaderArgs) {
  const session = await optionalSession(request);
  const sample = buildLandingSampleView();

  return {
    signedIn: session !== null,
    ogUrl: new URL("/", request.url).toString(),
    preview: {
      title: sample.title,
      number: sample.number,
      date: sample.documentDateLabel,
      contractor: sample.contractor.name,
      rows: sample.sections
        .flatMap((section) => section.items)
        .slice(0, 4)
        .map((item) => ({ label: item.name, value: item.totalLabel })),
      total: sample.totalLabel,
    } satisfies LandingPreview,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return landingMeta({ url: loaderData?.ogUrl });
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

function DocumentPreview({ preview }: { preview: LandingPreview }) {
  return (
    <Paper
      withBorder
      radius="md"
      p={{ base: "md", sm: "lg" }}
      maw={440}
      w="100%"
      mx="auto"
      style={{
        boxShadow: "0 18px 50px light-dark(rgba(0,0,0,0.10), rgba(0,0,0,0.45))",
      }}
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
              {preview.title}
              {preview.number ? ` № ${preview.number}` : null}
            </Text>
            <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {[preview.contractor, preview.date].filter(Boolean).join(" · ")}
            </Text>
          </Stack>
          <Badge variant="light" color="gray">
            Пример
          </Badge>
        </Group>

        <Divider />

        <Stack gap={8}>
          {preview.rows.map((row) => (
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

        <Group justify="space-between" wrap="nowrap">
          <Text fw={700}>Итого</Text>
          <Text fw={700} style={{ whiteSpace: "nowrap" }}>
            {preview.total}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          Заказчик, объект, срок действия и примечание — в самом PDF.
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
    <Stack gap="xs" mb={{ base: "lg", sm: "xl" }} maw={680}>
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

export default function Landing({ loaderData }: Route.ComponentProps) {
  const { signedIn, preview } = loaderData;
  const primaryTo = signedIn ? "/estimates" : "/signup";
  const primaryLabel = signedIn ? "Перейти к сметам" : "Создать смету";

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

                <Title order={1} fz={{ base: 36, sm: 52 }} lh={1.05} maw={600}>
                  Смета за 5 минут
                </Title>

                <Text fz={{ base: "lg", sm: "xl" }} c="dimmed" maw={600}>
                  Смета и КП для бригады за 5 минут — с телефона, без обучения и
                  нормативных баз.
                </Text>

                <Text fz="md" c="dimmed" maw={600}>
                  Ваши расценки, аккуратный PDF и ссылка заказчику — вместо
                  вечера в Excel.
                </Text>

                <Group gap="sm">
                  <Button component={Link} to={primaryTo} size="md">
                    {primaryLabel}
                  </Button>
                  <Button component={Link} to="/demo" variant="light" size="md">
                    Попробовать без регистрации
                  </Button>
                  <Button
                    component="a"
                    href={SAMPLE_PDF_URL}
                    target="_blank"
                    rel="noreferrer"
                    variant="default"
                    size="md"
                  >
                    Посмотреть пример PDF
                  </Button>
                </Group>

                <Text size="sm" c="dimmed">
                  Бесплатно — три сметы. Карта не нужна.
                </Text>
              </Stack>

              <DocumentPreview preview={preview} />
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Для кого"
              title="Для тех, кто считает сам"
              description="Бригадир, прораб или ИП в отделке: 2–10 человек в бригаде и 5–20 смет в месяц."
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
          py={{ base: 40, sm: 64 }}
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Как это работает"
              title="Три шага до готового документа"
            />

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="lg">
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
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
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
                <Button component={Link} to="/demo" size="md">
                  Открыть демо-редактор
                </Button>
              </Stack>
            </Paper>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Возможности"
              title="Всё, что нужно для сметы и КП"
              description="Без лишних разделов, нормативных баз и внедрения. Только работа, цена и документ для заказчика."
            />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              {CAPABILITIES.map((capability) => (
                <Paper key={capability.title} withBorder radius="md" p="lg">
                  <Stack gap="xs">
                    <Text fw={600}>{capability.title}</Text>
                    <Text size="sm" c="dimmed">
                      {capability.text}
                    </Text>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          id="pricing"
          py={{ base: 40, sm: 64 }}
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <SectionHeading
              eyebrow="Тариф"
              title="Сколько стоит"
              description="Начните бесплатно. Переходите на «Смету», когда смет станет больше трёх. Годовая оплата дешевле месячной на 15%."
            />

            <SimpleGrid
              cols={{ base: 1, md: 2 }}
              spacing="md"
              style={{ alignItems: "stretch" }}
            >
              <Card withBorder radius="md" p="xl">
                <Stack gap="md" h="100%">
                  <Stack gap={4}>
                    <Text fw={600} c="dimmed">
                      Бесплатно
                    </Text>
                    <Title order={3} size="h2">
                      0 ₽
                    </Title>
                    <Text size="sm" c="dimmed">
                      Попробовать на реальном заказчике.
                    </Text>
                  </Stack>

                  <List size="sm" spacing={6}>
                    {FREE_FEATURES.map((feature) => (
                      <List.Item key={feature}>{feature}</List.Item>
                    ))}
                  </List>

                  <Button
                    component={Link}
                    to="/signup"
                    variant="default"
                    fullWidth
                    mt="auto"
                  >
                    Начать бесплатно
                  </Button>
                </Stack>
              </Card>

              <Card withBorder radius="md" p="xl">
                <Stack gap="md" h="100%">
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Text fw={600} c="dimmed">
                      Про
                    </Text>
                    <Badge variant="light" color="gray">
                      Для постоянной работы
                    </Badge>
                  </Group>

                  <Stack gap={2}>
                    <Title order={3} size="h2">
                      1 490 ₽/мес
                    </Title>
                    <Text size="sm" c="dimmed">
                      Или 15 198 ₽ за год — выгода 15%.
                    </Text>
                  </Stack>

                  <List size="sm" spacing={6}>
                    {PAID_FEATURES.map((feature) => (
                      <List.Item key={feature}>{feature}</List.Item>
                    ))}
                  </List>

                  <Button component={Link} to={primaryTo} fullWidth mt="auto">
                    {signedIn ? "Перейти к сметам" : "Оформить «Смету»"}
                  </Button>

                  <Text size="xs" c="dimmed">
                    Оплата через ЮKassa. Отменить можно в любой момент — сметы
                    останутся доступными.
                  </Text>
                </Stack>
              </Card>
            </SimpleGrid>
          </Container>
        </Box>

        <Box
          component="section"
          py={{ base: 40, sm: 64 }}
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <SectionHeading eyebrow="Вопросы" title="Частые вопросы" />

            <Accordion variant="separated" radius="md" chevronPosition="right">
              {FAQ.map((entry, index) => (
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
          style={{
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Container size="lg">
            <Paper withBorder radius="md" p={{ base: "lg", sm: "xl" }}>
              <Stack gap="md" align="flex-start">
                <Title order={2} size="h3">
                  Соберите первую смету за 5 минут
                </Title>
                <Text c="dimmed" maw={640}>
                  Бесплатно, без карты. Три сметы — чтобы попробовать на
                  настоящем заказчике и отправить ему готовый PDF.
                </Text>
                <Button component={Link} to={primaryTo} size="md">
                  {primaryLabel}
                </Button>
              </Stack>
            </Paper>
          </Container>
        </Box>
      </Box>

      <SiteFooter />
    </Stack>
  );
}
