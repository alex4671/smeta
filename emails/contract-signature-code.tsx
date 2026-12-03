import { Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type ContractSignatureCodeEmailProps = {
  /** The one-time code; six digits. */
  code: string;
  contractNumber: string;
  amountLabel: string;
  /** Date and time in DD.MM.YYYY, HH:MM UTC form. */
  expiresAtLabel: string;
};

/**
 * The one-time code that confirms a contract signature by email. The message
 * is deliberately plain: the code is the only secret, and the text says how
 * long it lives and what to do if it was not requested.
 */
export default function ContractSignatureCodeEmail({
  code,
  contractNumber,
  amountLabel,
  expiresAtLabel,
}: ContractSignatureCodeEmailProps) {
  return (
    <EmailLayout preview={`Код подписи договора № ${contractNumber}`}>
      <Heading style={textStyles.heading}>Подпись договора</Heading>
      <Text style={textStyles.paragraph}>
        Код для подписания договора № {contractNumber} на сумму {amountLabel}:
      </Text>
      <Section style={codeSection}>
        <Text style={codeStyle}>{code}</Text>
      </Section>
      <Text style={textStyles.paragraph}>
        Код действует до {expiresAtLabel} и подходит для одной подписи.
      </Text>
      <Text style={textStyles.muted}>
        Если вы не запрашивали код, просто проигнорируйте письмо: договор без
        кода не подписывается.
      </Text>
    </EmailLayout>
  );
}

const codeSection = {
  margin: "24px 0",
  padding: "16px",
  backgroundColor: "#eef0f2",
  textAlign: "center" as const,
};

const codeStyle = {
  fontSize: "28px",
  fontWeight: 700,
  letterSpacing: "8px",
  margin: 0,
};

ContractSignatureCodeEmail.PreviewProps = {
  code: "482913",
  contractNumber: "ДГ-2026-0001",
  amountLabel: "120 000 ₽",
  expiresAtLabel: "03.12.2026, 14:05 UTC",
} satisfies ContractSignatureCodeEmailProps;
