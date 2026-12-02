import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EstimateApprovedEmailProps = {
  name?: string;
  estimateTitle: string;
  estimateUrl: string;
  /** Pre-formatted amount, e.g. "120 000 ₽". */
  amountLabel: string;
  clientName?: string;
  /** Date in DD.MM.YYYY form. */
  approvedAt: string;
};

export default function EstimateApprovedEmail({
  name,
  estimateTitle,
  estimateUrl,
  amountLabel,
  clientName,
  approvedAt,
}: EstimateApprovedEmailProps) {
  return (
    <EmailLayout preview={`Смета «${estimateTitle}» согласована`}>
      <Heading style={textStyles.heading}>Смета согласована</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}смета «{estimateTitle}»
        согласована {approvedAt}. Сумма: {amountLabel}.
      </Text>
      {clientName ? (
        <Text style={textStyles.paragraph}>Заказчик: {clientName}.</Text>
      ) : null}
      <Text style={textStyles.paragraph}>
        Следующий шаг — согласовать сроки и выставить счёт или аванс.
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

EstimateApprovedEmail.PreviewProps = {
  name: "Alex",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  amountLabel: "120 000 ₽",
  clientName: "Мария",
  approvedAt: "02.12.2026",
} satisfies EstimateApprovedEmailProps;
