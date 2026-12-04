import { Anchor, Card, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/ceny._index";
import { PriceIndexShell } from "../components/price-index/PriceIndexShell";
import { formatRuDate } from "../lib/utils/dates";
import { listRegionSummaries } from "../lib/price-index/index.server";
import { ensurePriceIndexFresh } from "../lib/price-index/rebuild.server";
import { priceIndexIndexMeta } from "../lib/price-index/seo";
import { canonicalUrl } from "../lib/seo/origin.server";

/**
 * The hub of the public index. Only regions with at least one publishable
 * figure are linked: a list of empty regional pages would be a thin page.
 */
export async function loader({ request }: Route.LoaderArgs) {
  await ensurePriceIndexFresh();

  return {
    regions: await listRegionSummaries(),
    url: canonicalUrl(request, "/ceny"),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return priceIndexIndexMeta({
    url: loaderData.url,
    published: loaderData.regions.length > 0,
  });
}

export default function PriceIndexPage({ loaderData }: Route.ComponentProps) {
  const { regions } = loaderData;

  return (
    <PriceIndexShell
      title="Индекс цен на ремонт по регионам"
      intro="Медианные цены на работы из прайс-листов подрядчиков. Данные обезличены и обновляются по расписанию."
    >
      {regions.length === 0 ? (
        <Stack gap="xs">
          <Title order={2} size="h4">
            Пока мало данных
          </Title>
          <Text c="dimmed">
            Индекс появится, когда по региону наберётся достаточно наблюдений.
            Загляните позже.
          </Text>
        </Stack>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          {regions.map((region) => (
            <Card key={region.code} withBorder radius="md" padding="lg">
              <Stack gap={4}>
                <Anchor
                  component={Link}
                  to={"/ceny/" + region.code}
                  fw={600}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  {region.name}
                </Anchor>
                <Text size="sm" c="dimmed">
                  {region.categories} категорий
                  {region.updatedAt
                    ? " · обновлено " + formatRuDate(region.updatedAt)
                    : ""}
                </Text>
              </Stack>
            </Card>
          ))}
        </SimpleGrid>
      )}
    </PriceIndexShell>
  );
}
