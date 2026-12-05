import { Box, Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.shablony.smeta-pdf";
import { GuidePage } from "../components/content/GuidePage";
import { smetaPdf } from "../content/guides/smeta-pdf";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

const SAMPLE_PDF = "/smeta-sample.pdf";

function PdfPreview() {
  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap="sm">
        <Title order={2} size="h4" px="xs" pt="xs">
          Образец документа
        </Title>
        <Box
          component="iframe"
          src={SAMPLE_PDF}
          title="Образец сметы в PDF"
          style={{
            width: "100%",
            height: 520,
            border: 0,
            borderRadius: 4,
            background: "var(--mantine-color-gray-1)",
          }}
        />
        <Group gap="sm" px="xs" pb="xs">
          <Button
            component="a"
            href={SAMPLE_PDF}
            target="_blank"
            rel="noreferrer"
          >
            Открыть PDF
          </Button>
          <Button
            component="a"
            href={SAMPLE_PDF}
            download="smeta-sample.pdf"
            variant="default"
          >
            Скачать PDF
          </Button>
          <Button component={Link} to="/demo" variant="light">
            Собрать свою смету
          </Button>
        </Group>
        <Text size="xs" c="dimmed" px="xs" pb="xs">
          Если браузер не показывает PDF внутри страницы, откройте файл по
          кнопке — он откроется в новой вкладке.
        </Text>
      </Stack>
    </Paper>
  );
}

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony/smeta-pdf") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaPdf }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaPdf,
      }),
    },
  ];
}

export default function SmetaPdfPage() {
  return <GuidePage guide={smetaPdf} intro={<PdfPreview />} />;
}
