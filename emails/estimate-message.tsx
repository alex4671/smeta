import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EstimateMessageEmailProps = {
  name?: string;
  estimateTitle: string;
  estimateUrl: string;
  /** The customer's portal message, plain text. */
  comment: string;
  clientName?: string;
  /** Date in DD.MM.YYYY form. */
  sentAt: string;
};

export default function EstimateMessageEmail({
  name,
  estimateTitle,
  estimateUrl,
  comment,
  clientName,
  sentAt,
}: EstimateMessageEmailProps) {
  return (
    <EmailLayout preview={`Сообщение по смете «${estimateTitle}»`}>
      <Heading style={textStyles.heading}>Сообщение по смете</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}по смете «{estimateTitle}»
        заказчик написал {sentAt}.
      </Text>
      {clientName ? (
        <Text style={textStyles.paragraph}>Заказчик: {clientName}.</Text>
      ) : null}
      <Text style={textStyles.paragraph}>{comment}</Text>
      <Section style={buttonSection}>
        <Button href={estimateUrl} style={textStyles.button}>
          Открыть смету
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Ответить заказчику можно в редакторе сметы, раздел «Сообщения
        заказчика».
      </Text>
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

EstimateMessageEmail.PreviewProps = {
  name: "Alex",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  comment: "Можно ли начать работы в понедельник?",
  clientName: "Мария",
  sentAt: "02.12.2026",
} satisfies EstimateMessageEmailProps;
