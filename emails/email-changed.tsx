import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { textStyles } from "./components/email-styles";

export type EmailChangedEmailProps = {
  name?: string;
  newEmail: string;
  resetUrl: string;
};

export default function EmailChangedEmail({
  name,
  newEmail,
  resetUrl,
}: EmailChangedEmailProps) {
  return (
    <EmailLayout preview="Адрес электронной почты изменён">
      <Heading style={textStyles.heading}>
        Адрес электронной почты изменён
      </Heading>
      {name ? (
        <Text style={textStyles.paragraph}>Здравствуйте, {name}!</Text>
      ) : (
        <Text style={textStyles.paragraph}>Здравствуйте!</Text>
      )}
      <Text style={textStyles.paragraph}>
        Адрес для входа в аккаунт изменён на {newEmail}. С этого адреса больше
        нельзя войти в аккаунт, и на него не будут приходить письма об аккаунте.
      </Text>
      <Text style={textStyles.paragraph}>
        Если вы не делали это изменение, сбросьте пароль сейчас и ответьте на
        это письмо, чтобы мы помогли.
      </Text>
      <Section style={buttonSection}>
        <Button href={resetUrl} style={textStyles.button}>
          Сбросить пароль
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {resetUrl}
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

EmailChangedEmail.PreviewProps = {
  name: "Alex",
  newEmail: "alex@new.example",
  resetUrl: "http://localhost:5173/forgot-password",
} satisfies EmailChangedEmailProps;
