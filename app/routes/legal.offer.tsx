import { Anchor, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";

import type { Route } from "./+types/legal.offer";
import {
  LegalDocumentPage,
  LegalParagraph,
  LegalSection,
} from "../components/legal/LegalDocumentPage";
import { billingConfig } from "../lib/billing/config.server";
import { planOffers } from "../lib/billing/plans.server";
import { LEGAL_OPERATOR } from "../lib/legal/operator";
import { currentLegalVersion } from "../lib/legal/version.server";

export function loader() {
  const config = billingConfig();

  return {
    version: currentLegalVersion(),
    offers: planOffers({ annualEnabled: config.annualEnabled }),
  };
}

export function meta() {
  return [
    { title: "Публичная оферта – Смета" },
    {
      name: "description",
      content:
        "Условия подписки на сервис Смета: оплата, автоплатежи, отмена и возвраты.",
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export default function OfferPage({ loaderData }: Route.ComponentProps) {
  const { version, offers } = loaderData;

  return (
    <LegalDocumentPage
      title="Публичная оферта"
      summary="Договор на использование сервиса Смета и оплату подписки."
      version={version}
    >
      <LegalSection title="1. Общие положения">
        <Stack gap="sm">
          <LegalParagraph>
            Настоящий документ является публичной офертой {LEGAL_OPERATOR.name}{" "}
            (далее — Исполнитель) и адресован любому дееспособному лицу, которое
            использует сервис Смета (далее — Сервис). Акцептом оферты является
            регистрация аккаунта и (или) оплата подписки.
          </LegalParagraph>
          <LegalParagraph>
            Исполнитель: {LEGAL_OPERATOR.name}, ИНН {LEGAL_OPERATOR.inn}, ОГРНИП{" "}
            {LEGAL_OPERATOR.ogrnip}, адрес: {LEGAL_OPERATOR.address}. Банк:{" "}
            {LEGAL_OPERATOR.bank}, расчётный счёт: {LEGAL_OPERATOR.account}.
            Поддержка: {LEGAL_OPERATOR.supportEmail}.
          </LegalParagraph>
          <LegalParagraph>
            Отношения сторон регулируются законодательством Российской
            Федерации, включая Гражданский кодекс и Закон «О защите прав
            потребителей» в части, применимой к пользователю.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="2. Предмет">
        <Stack gap="sm">
          <LegalParagraph>
            Исполнитель предоставляет доступ к функциональности Сервиса:
            создание смет и коммерческих предложений, расчёт итогов,
            формирование PDF, публичные ссылки для заказчика и иные возможности,
            доступные на выбранном тарифе. Пользователь самостоятельно создаёт
            содержание смет и отвечает за его достоверность.
          </LegalParagraph>
          <LegalParagraph>
            Бесплатный тариф не требует оплаты и действует в пределах лимитов,
            указанных на странице оплаты. Платный тариф — это подписка на период
            (месяц или год), которая продлевается автоматически до отмены.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="3. Тарифы и оплата">
        <Stack gap="sm">
          <Text size="sm">
            Актуальные тарифы на дату публикации этой редакции:
          </Text>
          <Table.ScrollContainer minWidth={320}>
            <Table striped withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Тариф</Table.Th>
                  <Table.Th>Период</Table.Th>
                  <Table.Th>Стоимость</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {offers.map((plan) => (
                  <Table.Tr key={plan.planId}>
                    <Table.Td>{plan.name}</Table.Td>
                    <Table.Td>{plan.intervalLabel}</Table.Td>
                    <Table.Td>{plan.priceLabel}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <LegalParagraph>
            Оплата проходит через платёжного провайдера ЮKassa. Исполнитель не
            получает и не хранит полный номер банковской карты. Первое списание
            происходит при оформлении подписки, последующие — автоматически в
            начале каждого оплаченного периода.
          </LegalParagraph>
          <LegalParagraph>
            Цена уже оплаченного периода не меняется. Новая цена может
            применяться только к следующему периоду после её публикации и
            уведомления пользователя; отсутствие уведомления означает, что
            продление идёт по прежней цене.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="4. Автоплатежи и отмена">
        <Stack gap="sm">
          <LegalParagraph>
            Оформляя подписку, пользователь отдельно разрешает регулярные
            автоматические списания (согласие на автоплатёж). Подписку можно
            отменить в любой момент на странице «Аккаунт». После отмены будущие
            списания прекращаются.
          </LegalParagraph>
          <LegalParagraph>
            Отмена без немедленного прекращения доступа сохраняет доступ до
            конца оплаченного периода. Отмена с немедленным прекращением доступа
            запускает возврат неиспользованной части периода по правилам
            возврата.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="5. Возвраты">
        <LegalParagraph>
          Порядок возврата денег описан в{" "}
          <Anchor component={Link} to="/legal/refunds">
            Правилах возврата
          </Anchor>
          . Они являются частью настоящей оферты.
        </LegalParagraph>
      </LegalSection>

      <LegalSection title="6. Персональные данные">
        <LegalParagraph>
          Обработка персональных данных описана в{" "}
          <Anchor component={Link} to="/legal/privacy">
            Политике конфиденциальности
          </Anchor>{" "}
          и в отдельных{" "}
          <Anchor component={Link} to="/legal/consents/personal-data">
            согласиях
          </Anchor>
          . Согласие на автоплатёж не заменяет согласие на обработку данных.
        </LegalParagraph>
      </LegalSection>

      <LegalSection title="7. Ответственность">
        <Stack gap="sm">
          <LegalParagraph>
            Сервис предоставляется «как есть»: Исполнитель не гарантирует
            непрерывную работу, отсутствие ошибок и пригодность для конкретной
            коммерческой цели. Исполнитель не проверяет правильность расчётов,
            цен и текстов, которые пользователь создаёт в Сервисе.
          </LegalParagraph>
          <LegalParagraph>
            В пределах, допускаемых законом, ответственность Исполнителя
            ограничена суммой, фактически уплаченной пользователем за текущий
            оплаченный период. Это ограничение не лишает потребителя прав,
            которые нельзя ограничить договором.
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="8. Изменение оферты">
        <Stack gap="sm">
          <LegalParagraph>
            Исполнитель может опубликовать новую редакцию оферты. Новая редакция
            действует с даты публикации; для уже оплаченного периода применяются
            условия, действовавшие на момент оплаты.
          </LegalParagraph>
          <LegalParagraph>
            Актуальная редакция всегда доступна по адресу{" "}
            <Anchor component={Link} to="/legal/offer">
              /legal/offer
            </Anchor>
            .
          </LegalParagraph>
        </Stack>
      </LegalSection>

      <LegalSection title="9. Реквизиты">
        <Stack gap={4}>
          <Text size="sm">{LEGAL_OPERATOR.name}</Text>
          <Text size="sm">ИНН: {LEGAL_OPERATOR.inn}</Text>
          <Text size="sm">ОГРНИП: {LEGAL_OPERATOR.ogrnip}</Text>
          <Text size="sm">Адрес: {LEGAL_OPERATOR.address}</Text>
          <Text size="sm">Банк: {LEGAL_OPERATOR.bank}</Text>
          <Text size="sm">Расчётный счёт: {LEGAL_OPERATOR.account}</Text>
          <Text size="sm">Поддержка: {LEGAL_OPERATOR.supportEmail}</Text>
        </Stack>
      </LegalSection>
    </LegalDocumentPage>
  );
}
