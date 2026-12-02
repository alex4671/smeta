import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type PasswordChangedEmailProps = {
  name: string;
  signInUrl: string;
  resetUrl: string;
};

export default function PasswordChangedEmail({
  name,
  signInUrl,
  resetUrl,
}: PasswordChangedEmailProps) {
  return (
    <EmailLayout preview="Пароль изменён">
      <Heading style={textStyles.heading}>Пароль изменён</Heading>
      <Text style={textStyles.paragraph}>Здравствуйте, {name}!</Text>
      <Text style={textStyles.paragraph}>
        Подтверждаем, что пароль от вашего аккаунта был изменён. Все остальные
        сессии завершены.
      </Text>
      <Section style={buttonSection}>
        <Button href={signInUrl} style={textStyles.button}>
          Войти
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если вы не меняли пароль, сбросьте его сейчас:
        <br />
        {resetUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

PasswordChangedEmail.PreviewProps = {
  name: "Alex",
  signInUrl: "http://localhost:5173/login",
  resetUrl: "http://localhost:5173/forgot-password",
} satisfies PasswordChangedEmailProps;
