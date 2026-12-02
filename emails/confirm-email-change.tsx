import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type ConfirmEmailChangeEmailProps = {
  name: string;
  newEmail: string;
  verifyUrl: string;
  expiresInMinutes?: number;
};

export default function ConfirmEmailChangeEmail({
  name,
  newEmail,
  verifyUrl,
  expiresInMinutes = 60,
}: ConfirmEmailChangeEmailProps) {
  return (
    <EmailLayout preview="Подтверждение нового адреса электронной почты">
      <Heading style={textStyles.heading}>
        Подтвердите новый адрес почты
      </Heading>
      <Text style={textStyles.paragraph}>Здравствуйте, {name}!</Text>
      <Text style={textStyles.paragraph}>
        Подтвердите этот адрес, чтобы сделать его адресом входа в аккаунт.
        Текущий адрес продолжит работать до подтверждения. Ссылка действует{" "}
        {expiresInMinutes} минут.
      </Text>
      <Section style={buttonSection}>
        <Button href={verifyUrl} style={textStyles.button}>
          Подтвердить {newEmail}
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {verifyUrl}
      </Text>
      <Text style={textStyles.muted}>
        Если вы не просили сменить адрес, проигнорируйте это письмо — ничего не
        изменится.
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

ConfirmEmailChangeEmail.PreviewProps = {
  name: "Alex",
  newEmail: "alex@new.example",
  verifyUrl: "http://localhost:5173/verify-email?token=preview-token",
} satisfies ConfirmEmailChangeEmailProps;
