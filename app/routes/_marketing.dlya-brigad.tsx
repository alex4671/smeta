import { Button, Card, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.dlya-brigad";
import { GuidePage } from "../components/content/GuidePage";
import { dlyaBrigad } from "../content/guides/dlya-brigad";
import { billingConfig } from "../lib/billing/config.server";
import { planTiers } from "../lib/billing/plans.server";
import {
  buildLandingPricing,
  type LandingPlanCard,
} from "../lib/landing/pricing";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

function PlanCards({ cards }: { cards: LandingPlanCard[] }) {
  return (
    <Stack gap="md">
      <Title order={2} size="h3">
        Тарифы
      </Title>
      <SimpleGrid cols={{ base: 1, xs: 2, md: 3, xl: 5 }} spacing="md">
        {cards.map((card) => (
          <Card
            key={card.tier}
            withBorder
            radius="md"
            p="lg"
            style={
              card.featured
                ? {
                    borderColor: "var(--mantine-primary-color-filled)",
                    borderWidth: 2,
                  }
                : undefined
            }
          >
            <Stack gap="xs" h="100%">
              <Text fw={700}>{card.name}</Text>
              <Text size="sm" c="dimmed" style={{ minHeight: 40 }}>
                {card.description}
              </Text>
              <Text fw={700} size="lg">
                {card.priceLabel}
              </Text>
              <Text size="xs" c="dimmed">
                {card.priceNote}
              </Text>
              <Button
                component={Link}
                to="/signup"
                variant={card.featured ? "filled" : "default"}
                size="sm"
                fullWidth
                mt="auto"
              >
                {card.tier === "free" ? "Начать бесплатно" : "Выбрать тариф"}
              </Button>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        Цены — из каталога сервиса, оплата через ЮKassa. Подписку можно отменить
        в любой момент, доступ сохранится до конца оплаченного периода.
      </Text>
    </Stack>
  );
}

export function loader({ request }: Route.LoaderArgs) {
  const pricing = buildLandingPricing(
    planTiers({ annualEnabled: billingConfig().annualEnabled }),
  );

  return {
    url: canonicalUrl(request, "/dlya-brigad"),
    cards: pricing.cards,
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: dlyaBrigad }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: dlyaBrigad,
      }),
    },
  ];
}

export default function DlyaBrigadPage({ loaderData }: Route.ComponentProps) {
  return (
    <GuidePage guide={dlyaBrigad}>
      <PlanCards cards={loaderData.cards} />
    </GuidePage>
  );
}
