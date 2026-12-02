import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type VerifyEmailEmailProps = {
  name: string;
  verifyUrl: string;
  expiresInMinutes?: number;
};

export default function VerifyEmailEmail({
  name,
  verifyUrl,
  expiresInMinutes = 60,
}: VerifyEmailEmailProps) {
  return (
    <EmailLayout preview="Подтверждение адреса электронной почты">
      <Heading style={textStyles.heading}>Подтвердите почту</Heading>
      <Text style={textStyles.paragraph}>Здравствуйте, {name}!</Text>
      <Text style={textStyles.paragraph}>
        Подтвердите этот адрес, чтобы завершить настройку аккаунта. Ссылка
        действует {expiresInMinutes} минут.
      </Text>
      <Section style={buttonSection}>
        <Button href={verifyUrl} style={textStyles.button}>
          Подтвердить почту
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {verifyUrl}
      </Text>
      <Text style={textStyles.muted}>
        Если вы не создавали аккаунт, просто проигнорируйте это письмо.
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

VerifyEmailEmail.PreviewProps = {
  name: "Alex",
  verifyUrl: "http://localhost:5173/verify-email?token=preview-token",
} satisfies VerifyEmailEmailProps;
