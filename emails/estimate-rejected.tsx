import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EstimateRejectedEmailProps = {
  name?: string;
  estimateTitle: string;
  estimateUrl: string;
  /** The customer's reason, plain text. */
  reason: string;
  clientName?: string;
  /** Date in DD.MM.YYYY form. */
  rejectedAt: string;
};

export default function EstimateRejectedEmail({
  name,
  estimateTitle,
  estimateUrl,
  reason,
  clientName,
  rejectedAt,
}: EstimateRejectedEmailProps) {
  return (
    <EmailLayout preview={`Смета «${estimateTitle}» отклонена`}>
      <Heading style={textStyles.heading}>Смета отклонена</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}смету «{estimateTitle}» отклонили{" "}
        {rejectedAt}.
      </Text>
      {clientName ? (
        <Text style={textStyles.paragraph}>Заказчик: {clientName}.</Text>
      ) : null}
      <Text style={textStyles.paragraph}>Причина: {reason}</Text>
      <Text style={textStyles.paragraph}>
        Смета вернулась в работу: её можно поправить и отправить снова.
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

EstimateRejectedEmail.PreviewProps = {
  name: "Alex",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  reason: "Не подходит срок начала работ.",
  clientName: "Мария",
  rejectedAt: "02.12.2026",
} satisfies EstimateRejectedEmailProps;
