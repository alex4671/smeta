import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type SubscriptionCancelledEmailProps = {
  name?: string;
  planName: string;
  /** Date in DD.MM.YYYY form when access ends. */
  endsAt: string;
  manageUrl: string;
};

export default function SubscriptionCancelledEmail({
  name,
  planName,
  endsAt,
  manageUrl,
}: SubscriptionCancelledEmailProps) {
  return (
    <EmailLayout preview={`Доступ ${planName} закончится ${endsAt}`}>
      <Heading style={textStyles.heading}>Подписка {planName} отменена</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}подписка не будет продлена.
        Доступ {planName} закончится {endsAt}, дальнейших списаний не будет.
      </Text>
      <Text style={textStyles.paragraph}>
        Всё оплаченное можно использовать до этого момента. Если передумаете,
        оформите новую подписку на странице оплаты.
      </Text>
      <Section style={buttonSection}>
        <Button href={manageUrl} style={textStyles.button}>
          Открыть оплату
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {manageUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

SubscriptionCancelledEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  endsAt: "30.12.2026",
  manageUrl: "http://localhost:5173/billing",
} satisfies SubscriptionCancelledEmailProps;
