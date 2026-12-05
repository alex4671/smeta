import {
  Badge,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/_marketing.shablony._index";
import { GuidePage } from "../components/content/GuidePage";
import { shablony } from "../content/guides/shablony";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

const TEMPLATES = [
  {
    title: "Смета в Excel",
    text: "Три раздела, формулы, скидка и наценка, инструкция на втором листе.",
    href: "/shablony/smeta-v-excel",
    label: "Открыть шаблон",
    extension: ".xlsx",
  },
  {
    title: "Смета в PDF",
    text: "Готовый образец: шапка, работы, итог, условия и QR для заказчика.",
    href: "/shablony/smeta-pdf",
    label: "Посмотреть образец",
    extension: ".pdf",
  },
  {
    title: "КП на ремонт",
    text: "Предложение заказчику: работы, цена, срок и условия оплаты.",
    href: "/shablony/kp-na-remont",
    label: "Открыть шаблон",
    extension: ".xlsx",
  },
  {
    title: "Акт выполненных работ",
    text: "Закрытие этапа: объёмы по смете, выполнено, аванс и остаток.",
    href: "/shablony/akt-vypolnennyh-rabot",
    label: "Открыть шаблон",
    extension: ".xlsx",
  },
  {
    title: "Договор подряда",
    text: "Простой договор для бригады: стороны, сроки, оплата и приёмка.",
    href: "/shablony/dogovor-podryada",
    label: "Посмотреть шаблон",
    extension: ".pdf",
  },
] as const;

function TemplateCards() {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
      {TEMPLATES.map((card) => (
        <Card key={card.href} withBorder radius="md" p="lg">
          <Stack gap="sm" h="100%">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Title order={2} size="h4">
                {card.title}
              </Title>
              <Badge variant="light" color="green" style={{ flex: "0 0 auto" }}>
                {card.extension}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {card.text}
            </Text>
            <Button component={Link} to={card.href} variant="light" mt="auto">
              {card.label}
            </Button>
          </Stack>
        </Card>
      ))}
    </SimpleGrid>
  );
}

export function loader({ request }: Route.LoaderArgs) {
  return { url: canonicalUrl(request, "/shablony") };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    ...contentMeta({ url: loaderData.url, guide: shablony }),
    {
      "script:ld+json": contentJsonLd({
        url: loaderData.url,
        guide: shablony,
      }),
    },
  ];
}

export default function ShablonyHub() {
  return <GuidePage guide={shablony} intro={<TemplateCards />} />;
}
