import { Anchor, Paper, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/legal.consents.personal-data";
import {
  LegalDocumentPage,
  LegalList,
  LegalParagraph,
  LegalSection,
} from "../components/legal/LegalDocumentPage";
import { PERSONAL_DATA_CONSENT_TEXT } from "../lib/legal/consent-text";
import { LEGAL_OPERATOR } from "../lib/legal/operator";
import { currentLegalVersion } from "../lib/legal/version.server";

export function loader() {
  return { version: currentLegalVersion() };
}

export function meta() {
  return [
    { title: "Согласие на обработку персональных данных – Смета" },
    {
      name: "description",
      content:
        "Отдельное согласие на обработку персональных данных в сервисе Смета.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export default function PersonalDataConsentPage({
  loaderData,
}: Route.ComponentProps) {
  return (
    <LegalDocumentPage
      title="Согласие на обработку персональных данных"
      summary="Отдельное согласие, которое запрашивается при регистрации и оплате."
      version={loaderData.version}
    >
      <LegalSection title="Текст согласия">
        <Paper withBorder p="md" radius="md">
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            {PERSONAL_DATA_CONSENT_TEXT}
          </Text>
        </Paper>
      </LegalSection>

      <LegalSection title="Что это значит">
        <Stack gap="sm">
          <LegalParagraph>
            Согласие даётся оператору {LEGAL_OPERATOR.name} (ИНН{" "}
            {LEGAL_OPERATOR.inn}) на обработку данных, перечисленных в{" "}
            <Anchor component={Link} to="/legal/privacy">
              Политике конфиденциальности
            </Anchor>
            : данных аккаунта, технических данных, содержания смет, платёжных
            сведений и обращений в поддержку. Цели — работа Сервиса, оплата
            подписки, чеки, поддержка и безопасность.
          </LegalParagraph>
          <LegalParagraph>
            Согласие добровольное и отдельное: галочка не установлена заранее, а
            согласие на автоплатёж оформляется отдельно и не заменяет это
            согласие.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="Срок и отзыв">
        <Stack gap="sm">
          <LegalParagraph>
            Согласие действует, пока существует аккаунт, и может быть отозвано
            письмом на {LEGAL_OPERATOR.supportEmail}. Отзыв не влияет на
            обработку, которая законно велась до него, и не прекращает договор
            автоматически. Удалить аккаунт можно в разделе{" "}
            <Anchor component={Link} to="/account">
              «Аккаунт»
            </Anchor>
            .
          </LegalParagraph>
          <LegalList
            items={[
              "Вы можете запросить сведения об обработке, уточнение или удаление данных.",
              "Копию данных можно скачать в разделе «Аккаунт».",
              "Жалобу можно направить в Роскомнадзор или в суд.",
            ]}
          />
        </Stack>
      </LegalSection>
    </LegalDocumentPage>
  );
}
