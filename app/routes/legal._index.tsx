import {
  Anchor,
  Card,
  Container,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/legal._index";
import { LegalDocumentPage } from "../components/legal/LegalDocumentPage";
import { LEGAL_FOOTER_LINKS } from "../components/SiteFooter";
import { currentLegalVersion } from "../lib/legal/version.server";

export function loader() {
  return { version: currentLegalVersion() };
}

export function meta() {
  return [
    { title: "Юридические документы – Смета" },
    {
      name: "description",
      content:
        "Оферта, политика конфиденциальности, правила возврата и согласия сервиса Смета.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const DESCRIPTIONS: Record<string, string> = {
  "/legal/offer":
    "Условия подписки, оплаты, автоплатежей и ответственности сторон.",
  "/legal/privacy":
    "Какие данные обрабатываются, зачем, сколько хранятся и как их удалить.",
  "/legal/refunds":
    "Когда и как возвращаются деньги за неиспользованный оплаченный период.",
  "/legal/consents/personal-data":
    "Отдельное согласие на обработку персональных данных.",
  "/legal/consents/autopayment":
    "Отдельное согласие на регулярные автоматические списания.",
  "/account": "Профиль, выгрузка данных и удаление аккаунта.",
};

export default function LegalIndex({ loaderData }: Route.ComponentProps) {
  return (
    <LegalDocumentPage
      title="Юридические документы"
      summary="Документы, которые действуют при регистрации и оплате подписки."
      version={loaderData.version}
    >
      <Container px={0}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          {LEGAL_FOOTER_LINKS.map((link) => (
            <Card key={link.href} withBorder radius="md" p="lg">
              <Stack gap={6}>
                <Anchor component={Link} to={link.href} fw={600}>
                  {link.label}
                </Anchor>
                <Text size="sm" c="dimmed">
                  {DESCRIPTIONS[link.href] ?? "Документ сервиса Смета."}
                </Text>
              </Stack>
            </Card>
          ))}
        </SimpleGrid>
      </Container>
    </LegalDocumentPage>
  );
}
