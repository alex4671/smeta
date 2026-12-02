import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "react-email";
import type { ReactNode } from "react";

import { brand } from "./email-styles";

const fontFamily =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

const body = {
  backgroundColor: brand.canvas,
  fontFamily,
  margin: 0,
  padding: "32px 16px",
};

const container = {
  backgroundColor: "#ffffff",
  border: `1px solid ${brand.border}`,
  borderRadius: "12px",
  margin: "0 auto",
  maxWidth: "560px",
  overflow: "hidden",
};

const header = {
  borderBottom: `1px solid ${brand.border}`,
  padding: "20px 32px",
};

const logo = {
  color: brand.ink,
  fontSize: "16px",
  fontWeight: 700,
  letterSpacing: "-0.01em",
  margin: 0,
};

const content = {
  padding: "32px",
};

const divider = {
  borderColor: brand.border,
  margin: "0 32px",
};

const footer = {
  color: brand.muted,
  fontSize: "12px",
  lineHeight: "20px",
  margin: 0,
  padding: "20px 32px 24px",
};

type EmailLayoutProps = {
  preview: string;
  children: ReactNode;
};

export function EmailLayout({ preview, children }: EmailLayoutProps) {
  return (
    <Html lang="ru">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={body}>
        <Container style={container}>
          <Section style={header}>
            <Text style={logo}>{brand.name}</Text>
          </Section>
          <Section style={content}>{children}</Section>
          <Hr style={divider} />
          <Text style={footer}>
            Отправлено сервисом {brand.name}. Если вы не ожидали это письмо, его
            можно просто проигнорировать.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
