import { render } from "react-email";
import { createElement, type ReactElement } from "react";

import ChargeFailedEmail, {
  type ChargeFailedEmailProps,
} from "@emails/charge-failed";
import ContractSignatureCodeEmail, {
  type ContractSignatureCodeEmailProps,
} from "@emails/contract-signature-code";
import ChargeSucceededEmail, {
  type ChargeSucceededEmailProps,
} from "@emails/charge-succeeded";
import ConfirmEmailChangeEmail, {
  type ConfirmEmailChangeEmailProps,
} from "@emails/confirm-email-change";
import EmailChangedEmail, {
  type EmailChangedEmailProps,
} from "@emails/email-changed";
import EstimateApprovedEmail, {
  type EstimateApprovedEmailProps,
} from "@emails/estimate-approved";
import EstimateApprovedCustomerEmail, {
  type EstimateApprovedCustomerEmailProps,
} from "@emails/estimate-approved-customer";
import EstimateMessageEmail, {
  type EstimateMessageEmailProps,
} from "@emails/estimate-message";
import EstimateQuestionEmail, {
  type EstimateQuestionEmailProps,
} from "@emails/estimate-question";
import EstimateRejectedEmail, {
  type EstimateRejectedEmailProps,
} from "@emails/estimate-rejected";
import EstimateViewedEmail, {
  type EstimateViewedEmailProps,
} from "@emails/estimate-viewed";
import NotificationDigestEmail, {
  type NotificationDigestEmailProps,
} from "@emails/notification-digest";
import PaymentReceivedEmail, {
  type PaymentReceivedEmailProps,
} from "@emails/payment-received";
import ScheduleDueEmail, {
  type ScheduleDueEmailProps,
} from "@emails/schedule-due";
import PasswordChangedEmail, {
  type PasswordChangedEmailProps,
} from "@emails/password-changed";
import PasswordResetEmail, {
  type PasswordResetEmailProps,
} from "@emails/password-reset";
import SubscriptionCancelledEmail, {
  type SubscriptionCancelledEmailProps,
} from "@emails/subscription-cancelled";
import SubscriptionStartedEmail, {
  type SubscriptionStartedEmailProps,
} from "@emails/subscription-started";
import SubscriptionSuspendedEmail, {
  type SubscriptionSuspendedEmailProps,
} from "@emails/subscription-suspended";
import TeamInviteEmail, {
  type TeamInviteEmailProps,
} from "@emails/team-invite";
import UpcomingChargeEmail, {
  type UpcomingChargeEmailProps,
} from "@emails/upcoming-charge";
import VerifyEmailEmail, {
  type VerifyEmailEmailProps,
} from "@emails/verify-email";
import WelcomeEmail, { type WelcomeEmailProps } from "@emails/welcome";

type TemplateDefinition<Props> = {
  component: (props: Props) => ReactElement;
  subject: (props: Props) => string;
};

type TemplatePropsMap = {
  welcome: WelcomeEmailProps;
  "password-reset": PasswordResetEmailProps;
  "verify-email": VerifyEmailEmailProps;
  "contract-signature-code": ContractSignatureCodeEmailProps;
  "confirm-email-change": ConfirmEmailChangeEmailProps;
  "email-changed": EmailChangedEmailProps;
  "password-changed": PasswordChangedEmailProps;
  "estimate-viewed": EstimateViewedEmailProps;
  "estimate-approved": EstimateApprovedEmailProps;
  "estimate-approved-customer": EstimateApprovedCustomerEmailProps;
  "estimate-rejected": EstimateRejectedEmailProps;
  "estimate-question": EstimateQuestionEmailProps;
  "estimate-message": EstimateMessageEmailProps;
  "payment-received": PaymentReceivedEmailProps;
  "schedule-due": ScheduleDueEmailProps;
  "notification-digest": NotificationDigestEmailProps;
  "subscription-started": SubscriptionStartedEmailProps;
  "charge-succeeded": ChargeSucceededEmailProps;
  "charge-failed": ChargeFailedEmailProps;
  "upcoming-charge": UpcomingChargeEmailProps;
  "subscription-cancelled": SubscriptionCancelledEmailProps;
  "subscription-suspended": SubscriptionSuspendedEmailProps;
  "team-invite": TeamInviteEmailProps;
};

export type TemplateName = keyof TemplatePropsMap;
export type TemplateProps<T extends TemplateName> = TemplatePropsMap[T];

const templates: {
  [T in TemplateName]: TemplateDefinition<TemplatePropsMap[T]>;
} = {
  welcome: {
    component: WelcomeEmail,
    subject: ({ appName = "Starter" }) => `Добро пожаловать в ${appName}`,
  },
  "password-reset": {
    component: PasswordResetEmail,
    subject: () => "Сброс пароля",
  },
  "verify-email": {
    component: VerifyEmailEmail,
    subject: () => "Подтверждение адреса электронной почты",
  },
  "contract-signature-code": {
    component: ContractSignatureCodeEmail,
    subject: ({ contractNumber }) => `Код подписи договора № ${contractNumber}`,
  },
  "confirm-email-change": {
    component: ConfirmEmailChangeEmail,
    subject: () => "Подтверждение нового адреса электронной почты",
  },
  "email-changed": {
    component: EmailChangedEmail,
    subject: () => "Адрес электронной почты изменён",
  },
  "password-changed": {
    component: PasswordChangedEmail,
    subject: () => "Пароль изменён",
  },
  "estimate-viewed": {
    component: EstimateViewedEmail,
    subject: ({ estimateTitle }) => `Смету открыли: ${estimateTitle}`,
  },
  "estimate-approved": {
    component: EstimateApprovedEmail,
    subject: ({ estimateTitle }) => `Смета согласована: ${estimateTitle}`,
  },
  "estimate-approved-customer": {
    component: EstimateApprovedCustomerEmail,
    subject: ({ estimateTitle }) => `Смета согласована: ${estimateTitle}`,
  },
  "estimate-rejected": {
    component: EstimateRejectedEmail,
    subject: ({ estimateTitle }) => `Смета отклонена: ${estimateTitle}`,
  },
  "estimate-question": {
    component: EstimateQuestionEmail,
    subject: ({ estimateTitle }) => `Вопрос по смете: ${estimateTitle}`,
  },
  "estimate-message": {
    component: EstimateMessageEmail,
    subject: ({ estimateTitle }) => `Сообщение по смете: ${estimateTitle}`,
  },
  "payment-received": {
    component: PaymentReceivedEmail,
    subject: ({ amountLabel }) => `Платёж ${amountLabel} получен`,
  },
  "schedule-due": {
    component: ScheduleDueEmail,
    subject: ({ taskTitle, dueDate }) =>
      `Срок этапа «${taskTitle}» — ${dueDate}`,
  },
  "notification-digest": {
    component: NotificationDigestEmail,
    subject: () => "Сводка уведомлений",
  },
  "subscription-started": {
    component: SubscriptionStartedEmail,
    subject: ({ planName }) => `Подписка ${planName} активна`,
  },
  "charge-succeeded": {
    component: ChargeSucceededEmail,
    subject: ({ amountLabel }) => `Платёж ${amountLabel} получен`,
  },
  "charge-failed": {
    component: ChargeFailedEmail,
    subject: ({ amountLabel }) => `Не удалось списать ${amountLabel}`,
  },
  "upcoming-charge": {
    component: UpcomingChargeEmail,
    subject: ({ amountLabel, chargeDate }) =>
      `${amountLabel} будет списано ${chargeDate}`,
  },
  "subscription-cancelled": {
    component: SubscriptionCancelledEmail,
    subject: ({ planName, endsAt }) =>
      `Доступ ${planName} закончится ${endsAt}`,
  },
  "team-invite": {
    component: TeamInviteEmail,
    subject: ({ ownerName }) => `Приглашение в команду от ${ownerName}`,
  },
  "subscription-suspended": {
    component: SubscriptionSuspendedEmail,
    subject: ({ planName }) => `Подписка ${planName} приостановлена`,
  },
};

/**
 * Render one of the React Email templates to HTML and plain text. Server only:
 * rendering pulls in react-dom/server.
 */
export async function renderTemplate<T extends TemplateName>(
  name: T,
  props: TemplateProps<T>,
) {
  const template = templates[name];
  const element = createElement(template.component, props);
  const [html, text] = await Promise.all([
    render(element),
    render(element, {
      plainText: true,
      htmlToTextOptions: {
        selectors: [
          { selector: "h1", options: { uppercase: false } },
          { selector: "h2", options: { uppercase: false } },
          { selector: "h3", options: { uppercase: false } },
        ],
      },
    }),
  ]);

  return { html, text, subject: template.subject(props) };
}
