import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EstimateApprovedCustomerEmailProps = {
  name?: string;
  estimateTitle: string;
  amountLabel: string;
  contractorName?: string;
  /** Date in DD.MM.YYYY form. */
  approvedAt: string;
  revisionNumber: number;
  /** Public revision PDF, always present as a fallback for the attachment. */
  pdfUrl: string;
  /** True when the PDF is attached to this very message. */
  pdfAttached: boolean;
};

export default function EstimateApprovedCustomerEmail({
  name,
  estimateTitle,
  amountLabel,
  contractorName,
  approvedAt,
  revisionNumber,
  pdfUrl,
  pdfAttached,
}: EstimateApprovedCustomerEmailProps) {
  return (
    <EmailLayout preview={`Смета «${estimateTitle}» согласована`}>
      <Heading style={textStyles.heading}>Смета согласована</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}вы согласовали смету «
        {estimateTitle}» на сумму {amountLabel}. Версия {revisionNumber} от{" "}
        {approvedAt}.
      </Text>
      <Text style={textStyles.paragraph}>
        {pdfAttached
          ? "PDF-копия с отметкой о согласовании приложена к письму."
          : "PDF-копию с отметкой о согласовании можно скачать по ссылке."}
      </Text>
      <Section style={buttonSection}>
        <Button href={pdfUrl} style={textStyles.button}>
          Скачать PDF
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {pdfUrl}
      </Text>
      {contractorName ? (
        <Text style={textStyles.muted}>Исполнитель: {contractorName}.</Text>
      ) : null}
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

EstimateApprovedCustomerEmail.PreviewProps = {
  name: "Мария",
  estimateTitle: "Ремонт кухни",
  amountLabel: "120 000 ₽",
  contractorName: "Бригада Ивана",
  approvedAt: "03.12.2026",
  revisionNumber: 2,
  pdfUrl: "http://localhost:5173/s/token/pdf?revision=revision-1",
  pdfAttached: true,
} satisfies EstimateApprovedCustomerEmailProps;
