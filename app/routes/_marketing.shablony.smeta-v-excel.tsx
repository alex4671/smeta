import { Badge, Button, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.shablony.smeta-v-excel";
import { GuidePage } from "../components/content/GuidePage";
import { smetaVExcel } from "../content/guides/smeta-v-excel";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

const DOWNLOAD_PATH = "/templates/smeta-v-excel.xlsx";

function DownloadCard() {
  return (
    <Paper withBorder radius="md" p="lg">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Title order={2} size="h4">
            Скачать шаблон
          </Title>
          <Badge variant="light" color="green" style={{ flex: "0 0 auto" }}>
            .xlsx
          </Badge>
        </Group>
        <Text size="sm" c="dimmed">
          Два листа: «Смета» с формулами и «Инструкция» с пятью шагами. Файл
          открывается в Excel, Google Таблицах и LibreOffice.
        </Text>
        <Group gap="sm">
          <Button
            component="a"
            href={DOWNLOAD_PATH}
            download="smeta-v-excel.xlsx"
          >
            Скачать Excel
          </Button>
          <Button component={Link} to="/demo" variant="default">
            Открыть в редакторе
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          Без регистрации. В файле — только пример структуры, цены нужно
          подставить свои.
        </Text>
      </Stack>
    </Paper>
  );
}

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony/smeta-v-excel") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: smetaVExcel }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: smetaVExcel,
      }),
    },
  ];
}

export default function SmetaVExcelPage() {
  return <GuidePage guide={smetaVExcel} intro={<DownloadCard />} />;
}
