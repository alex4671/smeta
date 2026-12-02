import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { brand, textStyles } from "./components/email-styles";

export type WelcomeEmailProps = {
  name: string;
  appName?: string;
  dashboardUrl?: string;
};

export default function WelcomeEmail({
  name,
  appName = brand.name,
  dashboardUrl = "http://localhost:5173/dashboard",
}: WelcomeEmailProps) {
  return (
    <EmailLayout preview={`Добро пожаловать в ${appName}, ${name}`}>
      <Heading style={textStyles.heading}>Добро пожаловать, {name}!</Heading>
      <Text style={textStyles.paragraph}>
        Ваш аккаунт в {appName} готов. Мы рады видеть вас здесь.
      </Text>
      <Text style={textStyles.paragraph}>
        Откройте панель управления, чтобы начать, или ответьте на это письмо,
        если появятся вопросы. Каждый ответ читает живой человек.
      </Text>
      <Section style={buttonSection}>
        <Button href={dashboardUrl} style={textStyles.button}>
          Перейти в панель управления
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {dashboardUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

WelcomeEmail.PreviewProps = {
  name: "Alex",
} satisfies WelcomeEmailProps;
