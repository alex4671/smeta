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

import type { Route } from "./+types/shablony._index";
import { GuidePage } from "../components/content/GuidePage";
import { shablony } from "../content/guides/shablony";
import { contentJsonLd, contentMeta } from "../lib/seo/content";
import { canonicalUrl } from "../lib/seo/origin.server";

const READY = [
  {
    title: "Смета в Excel",
    text: "Три раздела, формулы, скидка и наценка, инструкция на втором листе.",
    href: "/shablony/smeta-v-excel",
    label: "Открыть шаблон",
  },
  {
    title: "Смета в PDF",
    text: "Готовый образец: шапка, работы, итог, условия и QR для заказчика.",
    href: "/shablony/smeta-pdf",
    label: "Посмотреть образец",
  },
] as const;

const SOON = [
  {
    title: "КП на ремонт",
    text: "Предложение заказчику: объём, срок, цена и условия.",
  },
  {
    title: "Акт выполненных работ",
    text: "Закрытие этапа из выбранных позиций сметы.",
  },
  {
    title: "Договор подряда",
    text: "Простой договор для бригады с этапами и оплатой.",
  },
] as const;

function TemplateCards() {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
      {READY.map((card) => (
        <Card key={card.href} withBorder radius="md" p="lg">
          <Stack gap="sm" h="100%">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Title order={2} size="h4">
                {card.title}
              </Title>
              <Badge variant="light" color="green" style={{ flex: "0 0 auto" }}>
                Готово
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

function HubCards() {
  return (
    <Stack gap="lg">
      <TemplateCards />
      <Stack gap="md">
        <Title order={2} size="h4">
          Скоро
        </Title>
        <SoonCards />
      </Stack>
    </Stack>
  );
}

function SoonCards() {
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
      {SOON.map((card) => (
        <Card key={card.title} withBorder radius="md" p="lg">
          <Stack gap="sm" h="100%">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Title order={3} size="h5">
                {card.title}
              </Title>
              <Badge variant="light" color="gray" style={{ flex: "0 0 auto" }}>
                Скоро
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {card.text}
            </Text>
            <Text size="xs" c="dimmed" mt="auto">
              Без ссылки, пока файла нет.
            </Text>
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
  return <GuidePage guide={shablony} intro={<HubCards />} />;
}
