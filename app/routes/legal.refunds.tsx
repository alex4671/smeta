import { Anchor, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/legal.refunds";
import {
  LegalDocumentPage,
  LegalList,
  LegalParagraph,
  LegalSection,
} from "../components/legal/LegalDocumentPage";
import { LEGAL_OPERATOR } from "../lib/legal/operator";
import { currentLegalVersion } from "../lib/legal/version.server";

export function loader() {
  return { version: currentLegalVersion() };
}

export function meta() {
  return [
    { title: "Правила возврата – Смета" },
    {
      name: "description",
      content:
        "Когда Смета возвращает деньги за подписку и как запросить возврат.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export default function RefundsPage({ loaderData }: Route.ComponentProps) {
  return (
    <LegalDocumentPage
      title="Правила возврата"
      summary="Когда возвращаются деньги за подписку и как это происходит."
      version={loaderData.version}
    >
      <LegalSection title="1. Отмена без возврата">
        <Stack gap="sm">
          <LegalParagraph>
            Если отменить подписку с сохранением доступа до конца оплаченного
            периода, доступ продолжает работать до этой даты, а следующие
            списания не происходят. Деньги за уже начавшийся оплаченный период
            не возвращаются: период был предоставлен и доступен.
          </LegalParagraph>
          <LegalParagraph>
            Отменить подписку можно в разделе{" "}
            <Anchor component={Link} to="/account">
              «Аккаунт»
            </Anchor>
            .
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="2. Отмена с немедленным прекращением доступа">
        <Stack gap="sm">
          <LegalParagraph>
            При отмене с немедленным прекращением доступа Сервис возвращает
            неиспользованную часть оплаченного периода. Сумма считается
            пропорционально оставшимся дням периода и округляется вниз до
            копейки, чтобы возврат не превысил уплаченную сумму.
          </LegalParagraph>
          <LegalParagraph>
            Если оплаченный период уже закончился или успел закончиться до
            обработки отмены, возвращать нечего. Если платёж был тестовым и
            реальные деньги не списывались, возврат не выполняется.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="3. Как приходит возврат">
        <Stack gap="sm">
          <LegalParagraph>
            Возврат выполняется через ЮKassa на ту же карту или тот же способ
            оплаты, с которого поступили деньги. Сервис не может вернуть деньги
            на другую карту. Срок зачисления зависит от банка и платёжной
            системы; как правило, это несколько рабочих дней, но не мгновенно.
          </LegalParagraph>
          <LegalParagraph>
            Статус возврата отображается в разделе «Аккаунт» и на странице
            оплаты. Если возврат в статусе «в ожидании», Сервис повторяет
            попытку автоматически; писать в поддержку для этого не нужно.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="4. Ошибочные и повторные списания">
        <Stack gap="sm">
          <LegalParagraph>
            Если списание произошло дважды, сумма не совпадает с тарифом или
            списание кажется ошибочным, напишите на{" "}
            {LEGAL_OPERATOR.supportEmail} и укажите адрес аккаунта, дату и
            сумму. Мы проверим платёж по журналу и вернём ошибочно полученное.
          </LegalParagraph>
          <LegalParagraph>
            Обращение не лишает пользователя права обратиться в банк или в суд.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="5. Права потребителя">
        <Stack gap="sm">
          <LegalParagraph>
            Правила не ограничивают права, которые предоставлены потребителю
            законом. Если закон требует возврата в ином порядке или в иной срок,
            применяется закон.
          </LegalParagraph>
          <LegalList
            items={[
              "Возврат инициируется в разделе «Аккаунт» или по обращению в поддержку.",
              "Реквизиты для обращения: " + LEGAL_OPERATOR.supportEmail + ".",
              "Оператор: " +
                LEGAL_OPERATOR.name +
                ", ИНН " +
                LEGAL_OPERATOR.inn +
                ".",
            ]}
          />
        </Stack>
      </LegalSection>

      <Text size="xs" c="dimmed">
        См. также{" "}
        <Anchor component={Link} to="/legal/offer">
          публичную оферту
        </Anchor>{" "}
        и{" "}
        <Anchor component={Link} to="/legal/consents/autopayment">
          согласие на автоплатежи
        </Anchor>
        .
      </Text>
    </LegalDocumentPage>
  );
}
