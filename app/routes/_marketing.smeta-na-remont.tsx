import { Anchor, Card, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.smeta-na-remont";
import { GuidePage } from "../components/content/GuidePage";
import { WorkGuideLinks } from "../components/content/WorkGuideLinks";
import { smetaNaRemont } from "../content/guides/smeta-na-remont";
import { WORK_GUIDES } from "../content/guides/works";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/smeta-na-remont") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaNaRemont }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaNaRemont,
      }),
    },
  ];
}

function WorkIndex() {
  return (
    <Stack gap="md">
      <Title order={2} size="h3">
        Сметы на отдельные работы
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {WORK_GUIDES.map((guide) => (
          <Card key={guide.path} withBorder radius="md" p="lg">
            <Stack gap={4}>
              <Anchor
                component={Link}
                to={guide.path}
                fw={600}
                style={{
                  minHeight: 44,
                  display: "flex",
                  alignItems: "center",
                }}
              >
                {guide.h1}
              </Anchor>
              <Text size="sm" c="dimmed">
                {guide.description}
              </Text>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

export default function SmetaNaRemontPage() {
  return (
    <GuidePage guide={smetaNaRemont}>
      <WorkIndex />
      <WorkGuideLinks />
    </GuidePage>
  );
}
