import { Button, Heading, Section, Text } from "react-email";

import { EmailLayout } from "./components/email-layout";
import { brand, textStyles } from "./components/email-styles";

export type TeamInviteEmailProps = {
  ownerName: string;
  roleLabel: string;
  inviteUrl: string;
  expiresAt: string;
};

/**
 * One invitation to work in somebody else's workspace. The link is the whole
 * credential, so the mail says who sent it and what the role may do, and never
 * repeats an address or a token in the subject.
 */
export default function TeamInviteEmail({
  ownerName,
  roleLabel,
  inviteUrl,
  expiresAt,
}: TeamInviteEmailProps) {
  return (
    <EmailLayout preview={`${ownerName} приглашает вас в команду`}>
      <Heading style={textStyles.heading}>Приглашение в команду</Heading>
      <Text style={textStyles.paragraph}>
        {ownerName} приглашает вас в рабочее пространство {brand.name} с ролью «
        {roleLabel}».
      </Text>
      <Text style={textStyles.paragraph}>
        Войдите или создайте аккаунт с этим адресом электронной почты и примите
        приглашение. Ссылка действует до {expiresAt}.
      </Text>
      <Section style={buttonSection}>
        <Button href={inviteUrl} style={textStyles.button}>
          Принять приглашение
        </Button>
      </Section>
      <Text style={textStyles.muted}>
        Если кнопка не работает, скопируйте эту ссылку в браузер:
        <br />
        {inviteUrl}
      </Text>
      <Text style={textStyles.muted}>
        Если вы не ждали приглашения, просто проигнорируйте письмо.
      </Text>
    </EmailLayout>
  );
}

const buttonSection = {
  margin: "24px 0",
};

TeamInviteEmail.PreviewProps = {
  ownerName: "Иван Петров",
  roleLabel: "Сметчик",
  inviteUrl: "http://localhost:5173/team/join/v1.example.signature",
  expiresAt: "12 декабря 2026",
} satisfies TeamInviteEmailProps;
