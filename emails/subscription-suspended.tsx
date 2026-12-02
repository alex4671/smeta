import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type SubscriptionSuspendedEmailProps = {
  name?: string;
  planName: string;
  /** A sentence explaining what stopped, never a raw provider code. */
  reason: string;
  /** Date in DD.MM.YYYY form when access ended. */
  endedAt: string;
  restartUrl: string;
};

export default function SubscriptionSuspendedEmail({
  name,
  planName,
  reason,
  endedAt,
  restartUrl,
}: SubscriptionSuspendedEmailProps) {
  return (
    <EmailLayout preview={`Подписка ${planName} приостановлена`}>
      <Heading style={textStyles.heading}>
        Подписка {planName} приостановлена
      </Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}мы не смогли продлить подписку{" "}
        {planName}, и автоматические попытки остановлены. {reason}
      </Text>
      <Text style={textStyles.paragraph}>
        Доступ закончился {endedAt}. Дальнейших списаний не будет, пока вы не
        оформите новую подписку.
      </Text>
      <Text style={textStyles.paragraph}>
        Чтобы возобновить {planName}, откройте страницу оплаты, добавьте карту и
        снова примите условия автоматических платежей. Новая подписка начнёт
        действовать сразу после успешного платежа.
      </Text>
      <Section style={buttonSection}>
        <Button href={restartUrl} style={textStyles.button}>
          Возобновить {planName}
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {restartUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

SubscriptionSuspendedEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  reason: "Срок действия сохранённой карты истёк.",
  endedAt: "30.12.2026",
  restartUrl: "http://localhost:5173/billing",
} satisfies SubscriptionSuspendedEmailProps;
