import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EstimateViewedEmailProps = {
  name?: string;
  estimateTitle: string;
  /** A server-built link to the estimate. */
  estimateUrl: string;
  /** Date in DD.MM.YYYY form. */
  viewedAt: string;
};

export default function EstimateViewedEmail({
  name,
  estimateTitle,
  estimateUrl,
  viewedAt,
}: EstimateViewedEmailProps) {
  return (
    <EmailLayout preview={`Смету «${estimateTitle}» открыли`}>
      <Heading style={textStyles.heading}>Смету открыли</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}заказчик открыл смету «
        {estimateTitle}» {viewedAt}.
      </Text>
      <Text style={textStyles.paragraph}>
        Пока заказчик знакомится со сметой, можно позвонить или написать ему и
        ответить на вопросы.
      </Text>
      <Section style={buttonSection}>
        <Button href={estimateUrl} style={textStyles.button}>
          Открыть смету
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {estimateUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

EstimateViewedEmail.PreviewProps = {
  name: "Alex",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  viewedAt: "02.12.2026",
} satisfies EstimateViewedEmailProps;
