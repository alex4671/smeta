import {
  Alert,
  Anchor,
  Badge,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/ceny.$region_.$category";
import { PriceIndexShell } from "../components/price-index/PriceIndexShell";
import { formatRub } from "../lib/utils/money";
import {
  getCategoryIndex,
  getRegionIndex,
  listRegionsForCategory,
} from "../lib/price-index/index.server";
import { ensurePriceIndexFresh } from "../lib/price-index/rebuild.server";
import {
  priceIndexCategoryMeta,
  priceIndexRegionPhrase,
} from "../lib/price-index/seo";
import { canonicalUrl } from "../lib/seo/origin.server";

/**
 * One region + category, the page a search query lands on. Figures are shown
 * per unit because «плитка за м²» and «плитка за упаковку» are not comparable.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  await ensurePriceIndexFresh();

  const view = await getCategoryIndex(params.region, params.category);

  if (!view) throw new Response("Категория не найдена", { status: 404 });

  const [regionView, otherRegions] = await Promise.all([
    getRegionIndex(view.code),
    listRegionsForCategory(view.slug),
  ]);

  const relatedCategories = new Map<string, string>();

  for (const group of regionView?.groups ?? []) {
    if (!group.published || group.categorySlug === view.slug) continue;

    relatedCategories.set(group.categorySlug, group.categoryLabel);
  }

  return {
    ...view,
    relatedCategories: [...relatedCategories.entries()].map(
      ([slug, label]) => ({ slug, label }),
    ),
    otherRegions: otherRegions
      .filter((region) => region.code !== view.code)
      .map((region) => ({ code: region.code, name: region.name })),
    url: canonicalUrl(request, "/ceny/" + view.code + "/" + view.slug),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const headline = loaderData.groups.find((group) => group.published);

  return priceIndexCategoryMeta({
    regionName: loaderData.name,
    categoryLabel: loaderData.label,
    url: loaderData.url,
    published: loaderData.published,
    ...(headline && headline.published
      ? {
          unit: headline.unit,
          medianMinor: headline.medianMinor,
          p25Minor: headline.p25Minor,
          p75Minor: headline.p75Minor,
          sampleCount: headline.sampleCount,
          updatedAt: loaderData.updatedAt,
        }
      : {}),
  });
}

export default function CategoryPage({ loaderData }: Route.ComponentProps) {
  const {
    name,
    code,
    label,
    groups,
    published,
    relatedCategories,
    otherRegions,
  } = loaderData;
  const headline = groups.find((group) => group.published);
  const where = priceIndexRegionPhrase(name);
  const heading = headline
    ? label + " " + where + ": цены за " + headline.unit
    : label + " " + where;

  return (
    <PriceIndexShell
      title={heading}
      intro="Медианная цена и диапазон половины цен по обезличенным прайс-листам подрядчиков региона."
    >
      {!published ? (
        <Alert color="yellow" title="Мало данных">
          По категории «{label}» в регионе {name} пока недостаточно наблюдений.
          Цифры появятся, когда наберётся выборка от десяти наблюдений и трёх
          подрядчиков.
        </Alert>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          {groups.map((group) => (
            <Card
              key={group.unit + group.published}
              withBorder
              radius="md"
              padding="lg"
            >
              <Stack gap="xs">
                <Group justify="space-between" gap="sm" wrap="nowrap">
                  <Text fw={600}>за {group.unit}</Text>
                  {group.published ? (
                    <Badge variant="light">
                      {group.sampleCount} наблюдений
                    </Badge>
                  ) : null}
                </Group>
                {group.published ? (
                  <>
                    <Title order={2} size="h3">
                      медиана {formatRub(group.medianMinor)}
                    </Title>
                    <Text size="sm" c="dimmed">
                      половина цен: {formatRub(group.p25Minor)} –{" "}
                      {formatRub(group.p75Minor)}
                    </Text>
                  </>
                ) : (
                  <Text size="sm" c="dimmed">
                    мало данных
                  </Text>
                )}
              </Stack>
            </Card>
          ))}
        </SimpleGrid>
      )}

      {relatedCategories.length > 0 ? (
        <Stack gap="xs">
          <Title order={2} size="h5">
            Другие категории в регионе {name}
          </Title>
          <Group gap="md" wrap="wrap">
            {relatedCategories.map((category) => (
              <Anchor
                key={category.slug}
                component={Link}
                to={"/ceny/" + code + "/" + category.slug}
                size="sm"
                style={{ minHeight: 44, display: "flex", alignItems: "center" }}
              >
                {category.label}
              </Anchor>
            ))}
          </Group>
        </Stack>
      ) : null}

      {otherRegions.length > 0 ? (
        <Stack gap="xs">
          <Title order={2} size="h5">
            {label} в других регионах
          </Title>
          <Group gap="md" wrap="wrap">
            {otherRegions.map((region) => (
              <Anchor
                key={region.code}
                component={Link}
                to={"/ceny/" + region.code + "/" + loaderData.slug}
                size="sm"
                style={{ minHeight: 44, display: "flex", alignItems: "center" }}
              >
                {region.name}
              </Anchor>
            ))}
          </Group>
        </Stack>
      ) : null}

      <Anchor component={Link} to={"/ceny/" + code} size="sm">
        Все категории региона {name}
      </Anchor>
    </PriceIndexShell>
  );
}
