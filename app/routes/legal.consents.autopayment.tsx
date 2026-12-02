import { Anchor, Paper, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/legal.consents.autopayment";
import {
  LegalDocumentPage,
  LegalParagraph,
  LegalSection,
} from "../components/legal/LegalDocumentPage";
import { AUTOPAYMENT_CONSENT_TEXT } from "../lib/legal/consent-text";
import { currentLegalVersion } from "../lib/legal/version.server";

export function loader() {
  return { version: currentLegalVersion() };
}

export function meta() {
  return [
    { title: "Согласие на автоматические платежи – Смета" },
    {
      name: "description",
      content:
        "Отдельное согласие на регулярные автоматические списания за подписку Смета.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export default function AutopaymentConsentPage({
  loaderData,
}: Route.ComponentProps) {
  return (
    <LegalDocumentPage
      title="Согласие на автоматические регулярные платежи"
      summary="Отдельное разрешение на повторные списания с сохранённой карты."
      version={loaderData.version}
    >
      <LegalSection title="Текст согласия">
        <Paper withBorder p="md" radius="md">
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            {AUTOPAYMENT_CONSENT_TEXT}
          </Text>
        </Paper>
      </LegalSection>

      <LegalSection title="Сумма и период">
        <Stack gap="sm">
          <LegalParagraph>
            Сумма первого списания равна стоимости выбранного тарифа, указанной
            на странице оплаты на момент оформления. Период — месяц или год,
            выбранный при оформлении. Каждое следующее списание происходит в
            начале следующего периода по той же цене, пока подписка не отменена.
          </LegalParagraph>
          <LegalParagraph>
            Тарифы и условия подписки описаны в{" "}
            <Anchor component={Link} to="/legal/offer">
              публичной оферте
            </Anchor>
            , порядок возврата — в{" "}
            <Anchor component={Link} to="/legal/refunds">
              правилах возврата
            </Anchor>
            .
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="Отмена">
        <LegalParagraph>
          Отменить автоплатежи можно в любой момент в разделе{" "}
          <Anchor component={Link} to="/account">
            «Аккаунт»
          </Anchor>
          . Отмена с сохранением доступа прекращает будущие списания и оставляет
          доступ до конца оплаченного периода. Отмена с немедленным прекращением
          доступа запускает возврат неиспользованной части периода.
        </LegalParagraph>
      </LegalSection>
    </LegalDocumentPage>
  );
}
