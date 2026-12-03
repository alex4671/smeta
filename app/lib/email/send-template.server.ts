import { sendEmail, type SendEmailInput } from "./nightmail.server";
import {
  renderTemplate,
  type TemplateName,
  type TemplateProps,
} from "./templates.server";

type SendTemplateEmailOptions<T extends TemplateName> = {
  template: T;
  props: TemplateProps<T>;
  to: SendEmailInput["to"];
  from?: string;
  subject?: string;
  cc?: SendEmailInput["cc"];
  bcc?: SendEmailInput["bcc"];
  replyTo?: SendEmailInput["replyTo"];
  idempotencyKey?: string;
  /** Uploaded Nightmail attachment ids; the PDF copy is the first caller. */
  attachments?: SendEmailInput["attachments"];
};

function getFromAddress(from?: string): string {
  const address = from ?? process.env.NIGHTMAIL_FROM_EMAIL;

  if (!address) {
    throw new Error(
      "NIGHTMAIL_FROM_EMAIL is not set. Add it to .env (see .env.example).",
    );
  }

  return address;
}

/**
 * Render a React Email template and queue it through Nightmail with the HTML,
 * plain-text fallback and subject filled in. Pass a stable idempotencyKey when
 * a retry must not send twice.
 */
export async function sendTemplateEmail<T extends TemplateName>(
  options: SendTemplateEmailOptions<T>,
) {
  const {
    template,
    props,
    to,
    from,
    subject,
    cc,
    bcc,
    replyTo,
    idempotencyKey,
    attachments,
  } = options;
  const rendered = await renderTemplate(template, props);

  return sendEmail(
    {
      from: getFromAddress(from),
      to,
      cc,
      bcc,
      replyTo,
      subject: subject ?? rendered.subject,
      html: rendered.html,
      text: rendered.text,
      attachments,
    },
    { idempotencyKey },
  );
}
