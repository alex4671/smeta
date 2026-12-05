import {
  Anchor,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.sostavit-smetu";
import { GuidePage } from "../components/content/GuidePage";
import { sostavitSmetu } from "../content/guides/sostavit-smetu";
import { billingConfig } from "../lib/billing/config.server";
import { planTiers } from "../lib/billing/plans.server";
import {
  contentJsonLd,
  contentMeta,
  softwareApplicationJsonLd,
} from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

const EXAMPLE_ROWS = [
  { work: "Демонтаж плитки", unit: "м²", quantity: 12, price: 350, sum: 4_200 },
  {
    work: "Штукатурка стен",
    unit: "м²",
    quantity: 45,
    price: 650,
    sum: 29_250,
  },
  {
    work: "Укладка плитки",
    unit: "м²",
    quantity: 12,
    price: 1_400,
    sum: 16_800,
  },
] as const;

const EXAMPLE_TOTAL = 50_250;

function formatRub(value: number) {
  return new Intl.NumberFormat("ru-RU").format(value) + " ₽";
}

function ResultPreview() {
  return (
    <Paper withBorder radius="md" p="lg">
      <Stack gap="sm">
        <Group
          justify="space-between"
          align="flex-start"
          gap="sm"
          wrap="nowrap"
        >
          <Stack gap={2}>
            <Title order={2} size="h4">
              Смета на санузел
            </Title>
            <Text size="xs" c="dimmed">
              Пример, подставьте свои цены
            </Text>
          </Stack>
          <Text size="sm" fw={500} style={{ whiteSpace: "nowrap" }}>
            № 1 · 05.12.2026
          </Text>
        </Group>

        <Stack gap={6}>
          {EXAMPLE_ROWS.map((row) => (
            <Group
              key={row.work}
              justify="space-between"
              align="flex-start"
              gap="sm"
              wrap="nowrap"
            >
              <Stack gap={0} style={{ minWidth: 0 }}>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {row.work}
                </Text>
                <Text size="xs" c="dimmed">
                  {row.quantity} {row.unit} × {formatRub(row.price)}
                </Text>
              </Stack>
              <Text size="sm" fw={500} style={{ whiteSpace: "nowrap" }}>
                {formatRub(row.sum)}
              </Text>
            </Group>
          ))}
        </Stack>

        <Group
          justify="space-between"
          gap="sm"
          wrap="nowrap"
          pt="xs"
          style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
        >
          <Text fw={600}>Итого</Text>
          <Text fw={700} size="xl" style={{ whiteSpace: "nowrap" }}>
            {formatRub(EXAMPLE_TOTAL)}
          </Text>
        </Group>

        <Group gap="sm">
          <Button component={Link} to="/demo" size="md">
            Открыть демо-редактор
          </Button>
          <Button component={Link} to="/signup" variant="light" size="md">
            Создать смету бесплатно
          </Button>
        </Group>

        <Text size="xs" c="dimmed">
          Демо — без регистрации и карты. Первые три сметы бесплатны.
        </Text>
      </Stack>
    </Paper>
  );
}

function MoreLinks() {
  return (
    <Stack gap="md">
      <Title order={2} size="h3">
        Ещё по теме
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Paper withBorder radius="md" p="lg">
          <Stack gap={4}>
            <Anchor component={Link} to="/ceny" fw={600}>
              Цены на работы по регионам
            </Anchor>
            <Text size="sm" c="dimmed">
              Медианные цены из прайсов подрядчиков — когда по региону хватает
              данных.
            </Text>
          </Stack>
        </Paper>
        <Paper withBorder radius="md" p="lg">
          <Stack gap={4}>
            <Anchor component={Link} to="/audit" fw={600}>
              Проверить смету подрядчика
            </Anchor>
            <Text size="sm" c="dimmed">
              Загрузите смету и посмотрите, что в ней стоит перепроверить.
            </Text>
          </Stack>
        </Paper>
      </SimpleGrid>
    </Stack>
  );
}

export function loader({ request }: Route.LoaderArgs) {
  const config = billingConfig();
  const offers = planTiers({ annualEnabled: config.annualEnabled }).map(
    (tier) => ({
      name: tier.name,
      priceMinor: tier.monthly.amountMinor,
    }),
  );

  return {
    url: canonicalUrl(request, "/sostavit-smetu"),
    offers,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const application = softwareApplicationJsonLd({
    url: loaderData.url,
    description: sostavitSmetu.description,
    offers: loaderData.offers,
  });

  return [
    ...contentMeta({ url: loaderData.url, guide: sostavitSmetu }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: sostavitSmetu,
      }),
    },
    ...(application ? [{ "script:ld+json": application }] : []),
  ];
}

export default function SostavitSmetuPage() {
  return (
    <GuidePage guide={sostavitSmetu} intro={<ResultPreview />}>
      <MoreLinks />
    </GuidePage>
  );
}
