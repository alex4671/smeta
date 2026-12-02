import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type NotificationDigestItem = {
  heading: string;
  body: string;
};

export type NotificationDigestEmailProps = {
  name?: string;
  items: NotificationDigestItem[];
  settingsUrl: string;
};

export default function NotificationDigestEmail({
  name,
  items,
  settingsUrl,
}: NotificationDigestEmailProps) {
  return (
    <EmailLayout preview="Сводка уведомлений за период">
      <Heading style={textStyles.heading}>Сводка уведомлений</Heading>
      <Text style={textStyles.paragraph}>
        {name ? `Здравствуйте, ${name}. ` : ""}собрали события за период в одно
        письмо, чтобы не отправлять отдельное сообщение на каждое.
      </Text>
      {items.map((item, index) => (
        <Section key={item.heading + index} style={itemSection}>
          <Text style={itemHeading}>{item.heading}</Text>
          <Text style={textStyles.paragraph}>{item.body}</Text>
        </Section>
      ))}
      <Section style={buttonSection}>
        <Button href={settingsUrl} style={textStyles.button}>
          Настроить уведомления
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Дайджест приходит не чаще одного раза за период. Отдельные уведомления
        можно включить в настройках аккаунта.
      </Text>
    </EmailLayout>
  );
}

const itemSection = {
  borderTop: "1px solid #e2e8f0",
  paddingTop: "16px",
};

const itemHeading = {
  color: "#0f172a",
  fontSize: "15px",
  fontWeight: 600,
  lineHeight: "24px",
  margin: "0 0 4px",
};

const buttonSection = {
  margin: "24px 0",
};

NotificationDigestEmail.PreviewProps = {
  name: "Alex",
  items: [
    {
      heading: "Смету открыли",
      body: "Заказчик открыл смету «Ремонт кухни» 02.12.2026.",
    },
    {
      heading: "Платёж 40 000 ₽ получен",
      body: "Мы получили 40 000 ₽ 02.12.2026 по смете «Ремонт кухни».",
    },
  ],
  settingsUrl: "http://localhost:5173/account",
} satisfies NotificationDigestEmailProps;
