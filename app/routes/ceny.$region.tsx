import {
  Alert,
  Anchor,
  Card,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/ceny.$region";
import { PriceIndexShell } from "../components/price-index/PriceIndexShell";
import { formatRub } from "../lib/utils/money";
import { sortedBy } from "../lib/utils/sort";
import {
  getRegionIndex,
  type RegionIndex,
} from "../lib/price-index/index.server";
import { ensurePriceIndexFresh } from "../lib/price-index/rebuild.server";
import { priceIndexRegionMeta } from "../lib/price-index/seo";
import { canonicalUrl } from "../lib/seo/origin.server";

/**
 * One region: every observed category, with the publishable units. A category
 * whose only figures are thin is shown by name with «мало данных» and is not
 * linked, so a crawler does not walk into a page with nothing to index.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  await ensurePriceIndexFresh();

  const view = await getRegionIndex(params.region);

  if (!view) throw new Response("Регион не найден", { status: 404 });

  return {
    ...view,
    url: canonicalUrl(request, "/ceny/" + view.code),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return priceIndexRegionMeta({
    regionName: loaderData.name,
    url: loaderData.url,
    published: loaderData.groups.some((group) => group.published),
  });
}

type CategoryEntry = {
  slug: string;
  label: string;
  published: boolean;
  units: Array<{ unit: string; medianMinor: number; sampleCount: number }>;
};

function categoriesOf(view: RegionIndex): CategoryEntry[] {
  const entries = new Map<string, CategoryEntry>();

  for (const group of view.groups) {
    const entry = entries.get(group.categorySlug) ?? {
      slug: group.categorySlug,
      label: group.categoryLabel,
      published: false,
      units: [],
    };

    if (group.published) {
      entry.published = true;
      entry.units.push({
        unit: group.unit,
        medianMinor: group.medianMinor,
        sampleCount: group.sampleCount,
      });
    }

    entries.set(group.categorySlug, entry);
  }

  return sortedBy([...entries.values()], (left, right) =>
    left.label.localeCompare(right.label, "ru"),
  );
}

export default function RegionPage({ loaderData }: Route.ComponentProps) {
  const { name, groups } = loaderData;
  const categories = categoriesOf(loaderData);
  const published = groups.some((group) => group.published);

  return (
    <PriceIndexShell
      title={"Цены на ремонт: " + name}
      intro="Медианные цены по категориям работ в регионе. Источник — обезличенные прайс-листы подрядчиков."
    >
      {!published ? (
        <Alert color="yellow" title="Мало данных">
          По региону {name} пока недостаточно наблюдений, чтобы показать цены.
          Индекс публикуется только при выборке от десяти наблюдений и трёх
          подрядчиков.
        </Alert>
      ) : null}

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {categories.map((category) => (
          <Card
            key={category.slug}
            withBorder
            radius="md"
            padding="lg"
            style={{ minHeight: 44 }}
          >
            <Stack gap="xs">
              {category.published ? (
                <Anchor
                  component={Link}
                  to={"/ceny/" + loaderData.code + "/" + category.slug}
                  fw={600}
                  style={{
                    minHeight: 44,
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  {category.label}
                </Anchor>
              ) : (
                <Title order={2} size="h5">
                  {category.label}
                </Title>
              )}

              {category.units.length === 0 ? (
                <Text size="sm" c="dimmed">
                  мало данных
                </Text>
              ) : (
                category.units.map((unit) => (
                  <Text key={unit.unit} size="sm" c="dimmed">
                    медиана {formatRub(unit.medianMinor)} за {unit.unit} ·{" "}
                    {unit.sampleCount} наблюдений
                  </Text>
                ))
              )}
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </PriceIndexShell>
  );
}
