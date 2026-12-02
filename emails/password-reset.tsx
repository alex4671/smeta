import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type PasswordResetEmailProps = {
  name: string;
  resetUrl: string;
  expiresInMinutes?: number;
};

export default function PasswordResetEmail({
  name,
  resetUrl,
  expiresInMinutes = 30,
}: PasswordResetEmailProps) {
  return (
    <EmailLayout preview="Сброс пароля">
      <Heading style={textStyles.heading}>Сброс пароля</Heading>
      <Text style={textStyles.paragraph}>Здравствуйте, {name}!</Text>
      <Text style={textStyles.paragraph}>
        Мы получили запрос на сброс пароля для вашего аккаунта. Выберите новый
        пароль с помощью кнопки ниже. Ссылка действует {expiresInMinutes} минут.
      </Text>
      <Section style={buttonSection}>
        <Button href={resetUrl} style={textStyles.button}>
          Выбрать новый пароль
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {resetUrl}
      </Text>
      <Text style={textStyles.muted}>
        Если вы не запрашивали сброс пароля, проигнорируйте это письмо; ваш
        пароль останется прежним.
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

PasswordResetEmail.PreviewProps = {
  name: "Alex",
  resetUrl: "http://localhost:5173/reset-password?token=preview-token",
} satisfies PasswordResetEmailProps;
