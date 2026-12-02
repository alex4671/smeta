import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type ChargeFailedEmailProps = {
  name?: string;
  planName: string;
  /** Pre-formatted amount, e.g. "490 ₽". */
  amountLabel: string;
  /** A sentence from `describeDecline`, never a raw provider code. */
  reason: string;
  /** The scheduled retry, while the decline is retryable. */
  nextAttemptDate: string | null;
  /** True when a retry cannot fix it and a new card or consent is needed. */
  actionRequired: boolean;
  billingUrl: string;
};

export default function ChargeFailedEmail({
  name,
  planName,
  amountLabel,
  reason,
  nextAttemptDate,
  actionRequired,
  billingUrl,
}: ChargeFailedEmailProps) {
  return (
    <EmailLayout preview={`Не удалось списать ${amountLabel}`}>
      <Heading style={textStyles.heading}>
        Не удалось списать {amountLabel}
      </Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}автоматическое продление подписки{" "}
        {planName} на {amountLabel} не прошло. {reason}
      </Text>
      {nextAttemptDate ? (
        <Text style={textStyles.paragraph}>
          Мы попробуем снова {nextAttemptDate}. Доступ будет действовать до
          этого момента; пополните счёт или обновите карту, чтобы избежать
          повторного отказа.
        </Text>
      ) : (
        <Text style={textStyles.paragraph}>
          Мы прекратили автоматические попытки. Добавьте новую карту и снова
          примите условия автоматических платежей, чтобы сохранить {planName}.
          До этого доступ закончится вместе с текущим периодом.
        </Text>
      )}
      <Section style={buttonSection}>
        <Button href={billingUrl} style={textStyles.button}>
          {actionRequired || !nextAttemptDate
            ? "Добавить новую карту"
            : "Обновить способ оплаты"}
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если вы уже всё исправили, ничего делать не нужно. Если кнопка не
        работает, скопируйте эту ссылку в браузер:
        <br />
        {billingUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

ChargeFailedEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  amountLabel: "490 ₽",
  reason: "Платёж отклонён из-за недостатка средств.",
  nextAttemptDate: "01.12.2026",
  actionRequired: false,
  billingUrl: "http://localhost:5173/billing",
} satisfies ChargeFailedEmailProps;
