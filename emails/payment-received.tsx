import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type PaymentReceivedEmailProps = {
  name?: string;
  /** Pre-formatted amount, e.g. "40 000 ₽". */
  amountLabel: string;
  /** Date in DD.MM.YYYY form. */
  receivedOn: string;
  estimateTitle?: string;
  estimateUrl?: string;
  /** e.g. "Перевод" or "Карта, оканчивающаяся на 4242". */
  methodLabel?: string;
};

export default function PaymentReceivedEmail({
  name,
  amountLabel,
  receivedOn,
  estimateTitle,
  estimateUrl,
  methodLabel,
}: PaymentReceivedEmailProps) {
  return (
    <EmailLayout preview={`Платёж ${amountLabel} получен`}>
      <Heading style={textStyles.heading}>Платёж {amountLabel} получен</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}мы получили {amountLabel}{" "}
        {receivedOn}.
      </Text>
      {estimateTitle ? (
        <Text style={textStyles.paragraph}>
          Платёж относится к смете «{estimateTitle}».
        </Text>
      ) : null}
      {methodLabel ? (
        <Text style={textStyles.paragraph}>Способ оплаты: {methodLabel}.</Text>
      ) : null}
      {estimateUrl ? (
        <Section style={buttonSection}>
          <Button href={estimateUrl} style={textStyles.button}>
            Открыть смету
          </Button>
        </Section>
      ) : null}
      <Text style={textStyles.muted}>
        Сохраните это письмо как подтверждение поступления денег.
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

PaymentReceivedEmail.PreviewProps = {
  name: "Alex",
  amountLabel: "40 000 ₽",
  receivedOn: "02.12.2026",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  methodLabel: "Перевод",
} satisfies PaymentReceivedEmailProps;
