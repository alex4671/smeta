import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type UpcomingChargeEmailProps = {
  name?: string;
  planName: string;
  /** Pre-formatted amount, e.g. "490 ₽". */
  amountLabel: string;
  /** Date in DD.MM.YYYY form of the automatic charge. */
  chargeDate: string;
  cardLast4: string | null;
  manageUrl: string;
};

export default function UpcomingChargeEmail({
  name,
  planName,
  amountLabel,
  chargeDate,
  cardLast4,
  manageUrl,
}: UpcomingChargeEmailProps) {
  return (
    <EmailLayout preview={`${amountLabel} будет списано ${chargeDate}`}>
      <Heading style={textStyles.heading}>
        Скоро следующее списание за {planName}
      </Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}! ` : ""}мы спишем {amountLabel}{" "}
        {chargeDate}
        {cardLast4
          ? ` с карты, оканчивающейся на ${cardLast4}`
          : " с сохранённой карты"}
        .
      </Text>
      <Text style={textStyles.paragraph}>
        Если карта изменилась или вы не хотите продлевать подписку, обновите
        способ оплаты или отмените её до {chargeDate}. Отмена остановит
        списание, а доступ сохранится до конца текущего периода.
      </Text>
      <Section style={buttonSection}>
        <Button href={manageUrl} style={textStyles.button}>
          Управлять подпиской
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Вы получили это письмо, потому что у вас активна подписка {planName}.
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

UpcomingChargeEmail.PreviewProps = {
  name: "Alex",
  planName: "Про",
  amountLabel: "490 ₽",
  chargeDate: "30.12.2026",
  cardLast4: "4242",
  manageUrl: "http://localhost:5173/billing",
} satisfies UpcomingChargeEmailProps;
