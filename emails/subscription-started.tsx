import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type SubscriptionStartedEmailProps = {
  name?: string;
  planName: string;
  /** Pre-formatted price, e.g. "490 ₽". */
  priceLabel: string;
  /** The billing period the payer agreed to, e.g. "1 месяц". */
  intervalLabel: string;
  /** Dates in DD.MM.YYYY form. */
  periodStart: string;
  periodEnd: string;
  nextChargeDate: string;
  cancellationUrl: string;
  consentVersion: string;
};

export default function SubscriptionStartedEmail({
  name,
  planName,
  priceLabel,
  intervalLabel,
  periodStart,
  periodEnd,
  nextChargeDate,
  cancellationUrl,
  consentVersion,
}: SubscriptionStartedEmailProps) {
  return (
    <EmailLayout preview={`Подписка ${planName} активна`}>
      <Heading style={textStyles.heading}>Подписка {planName} активна</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}ваш первый платёж на {priceLabel}{" "}
        прошёл. Подписка {planName} продлевается автоматически с периодом{" "}
        {intervalLabel}, пока вы её не отмените.
      </Text>
      <Text style={textStyles.paragraph}>
        Этот период — с {periodStart} по {periodEnd}. Следующее списание
        запланировано на {nextChargeDate}.
      </Text>
      <Text style={textStyles.paragraph}>
        Отменить подписку можно в любое время в аккаунте. Отмена останавливает
        следующее списание, а доступ сохраняется до конца уже оплаченного
        периода.
      </Text>
      <Section style={buttonSection}>
        <Button href={cancellationUrl} style={textStyles.button}>
          Управлять подпиской или отменить
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        При оплате вы приняли условия автоматических платежей (версия{" "}
        {consentVersion}). Если кнопка не работает, скопируйте эту ссылку в
        браузер:
        <br />
        {cancellationUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

SubscriptionStartedEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  priceLabel: "490 ₽",
  intervalLabel: "1 месяц",
  periodStart: "30.11.2026",
  periodEnd: "30.12.2026",
  nextChargeDate: "30.12.2026",
  cancellationUrl: "http://localhost:5173/billing",
  consentVersion: "2026-11-30",
} satisfies SubscriptionStartedEmailProps;
