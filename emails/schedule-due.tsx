import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type ScheduleDueEmailProps = {
  name?: string;
  estimateTitle: string;
  /** A server-built link to the estimate. */
  estimateUrl: string;
  taskTitle: string;
  /** Deadline in DD.MM.YYYY form. */
  dueDate: string;
  /** 0 means the deadline is today. */
  daysBefore: number;
};

function whenLabel(daysBefore: number): string {
  if (daysBefore <= 0) return "сегодня";
  if (daysBefore === 1) return "завтра";
  if (daysBefore < 5) return "через " + daysBefore + " дня";
  return "через " + daysBefore + " дней";
}

export default function ScheduleDueEmail({
  name,
  estimateTitle,
  estimateUrl,
  taskTitle,
  dueDate,
  daysBefore,
}: ScheduleDueEmailProps) {
  return (
    <EmailLayout preview={`Срок этапа «${taskTitle}» — ${dueDate}`}>
      <Heading style={textStyles.heading}>Срок этапа</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}
        Этап «{taskTitle}» по смете «{estimateTitle}» должен быть готов{" "}
        {whenLabel(daysBefore)} — {dueDate}.
      </Text>
      <Text style={textStyles.paragraph}>
        Откройте график работ, чтобы отметить готовность, связать её с актом или
        перенести срок. Просроченные этапы видны в редакторе сметы.
      </Text>
      <Section style={buttonSection}>
        <Button href={estimateUrl} style={textStyles.button}>
          Открыть смету
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Напоминание приходит один раз на каждый срок. Настроить каналы можно в
        разделе «Аккаунт → Уведомления».
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

ScheduleDueEmail.PreviewProps = {
  name: "Alex",
  estimateTitle: "Ремонт кухни",
  estimateUrl: "http://localhost:5173/estimates/estimate-1",
  taskTitle: "Штукатурка стен",
  dueDate: "05.12.2026",
  daysBefore: 1,
} satisfies ScheduleDueEmailProps;
