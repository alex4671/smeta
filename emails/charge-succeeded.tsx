import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type ChargeSucceededEmailProps = {
  name?: string;
  planName: string;
  /** Pre-formatted amount, e.g. "490 ₽". */
  amountLabel: string;
  /** Dates in DD.MM.YYYY form. */
  chargedOn: string;
  periodStart: string;
  periodEnd: string;
  /** The next automatic charge, unless the subscription was cancelled. */
  nextChargeDate: string | null;
  cardLast4: string | null;
  billingUrl: string;
};

function cardLine(cardLast4: string | null): string {
  return cardLast4
    ? `Списание прошло с карты, оканчивающейся на ${cardLast4}.`
    : "Списание прошло с сохранённой карты.";
}

export default function ChargeSucceededEmail({
  name,
  planName,
  amountLabel,
  chargedOn,
  periodStart,
  periodEnd,
  nextChargeDate,
  cardLast4,
  billingUrl,
}: ChargeSucceededEmailProps) {
  return (
    <EmailLayout preview={`Платёж ${amountLabel} получен`}>
      <Heading style={textStyles.heading}>Платёж {amountLabel} получен</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}мы получили {amountLabel}{" "}
        {chargedOn} по подписке {planName}. {cardLine(cardLast4)}
      </Text>
      <Text style={textStyles.paragraph}>
        Этот платёж покрывает период с {periodStart} по {periodEnd}.
      </Text>
      <Text style={textStyles.paragraph}>
        {nextChargeDate
          ? `Следующее автоматическое списание ${amountLabel} запланировано на ${nextChargeDate}.`
          : "Подписка не будет продлена автоматически. Доступ сохранится до конца этого периода."}
      </Text>
      <Section style={buttonSection}>
        <Button href={billingUrl} style={textStyles.button}>
          Открыть оплату
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Сохраните это письмо как подтверждение платежа. Если кнопка не работает,
        скопируйте эту ссылку в браузер:
        <br />
        {billingUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

ChargeSucceededEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  amountLabel: "490 ₽",
  chargedOn: "30.11.2026",
  periodStart: "30.11.2026",
  periodEnd: "30.12.2026",
  nextChargeDate: "30.12.2026",
  cardLast4: "4242",
  billingUrl: "http://localhost:5173/billing",
} satisfies ChargeSucceededEmailProps;
