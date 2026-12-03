import { appLink } from "../auth/urls";
import { idempotencyKey } from "../email/idempotency.server";
import { sendTemplateEmail } from "../email/send-template.server";
import type { NotificationDigestItem } from "@emails/notification-digest";
import { formatRuDate } from "../utils/dates";
import type { NotificationEventType, NotificationPayloads } from "./types";

/**
 * Email delivery for the product outbox. It reuses the existing Nightmail
 * pipeline and the template registry; it never renders HTML itself and never
 * touches the billing claim marker.
 *
 * Every send carries the delivery id as its Nightmail idempotency key. That is
 * the second half of "never send twice": the outbox claim stops a second
 * tick, and the provider key stops a retry after a crash between send and
 * bookkeeping.
 */

export type NotificationRecipient = {
  email: string;
  name?: string;
};

function dateLabel(value: string | undefined): string {
  return value ? formatRuDate(value) : "сегодня";
}

function emailIdempotencyKey(deliveryId: string): string {
  return idempotencyKey("notification", deliveryId);
}

/**
 * Send one event as its own email. The function throws on a failed send; the
 * tick owns the retry decision, not the sender.
 */
export async function sendNotificationEventEmail(input: {
  eventType: NotificationEventType;
  payload: NotificationPayloads[NotificationEventType];
  deliveryId: string;
  recipient: NotificationRecipient;
}): Promise<void> {
  const { eventType, deliveryId, recipient } = input;
  const to = recipient.email;
  const name = recipient.name;
  const key = emailIdempotencyKey(deliveryId);

  switch (eventType) {
    case "estimate.viewed": {
      const payload = input.payload as NotificationPayloads["estimate.viewed"];

      await sendTemplateEmail({
        template: "estimate-viewed",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          viewedAt: dateLabel(payload.occurredAt),
        },
      });
      return;
    }

    case "estimate.approved": {
      const payload =
        input.payload as NotificationPayloads["estimate.approved"];

      await sendTemplateEmail({
        template: "estimate-approved",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          amountLabel: payload.amountLabel,
          clientName: payload.clientName,
          approvedAt: dateLabel(payload.occurredAt),
        },
      });
      return;
    }

    case "estimate.rejected": {
      const payload =
        input.payload as NotificationPayloads["estimate.rejected"];

      await sendTemplateEmail({
        template: "estimate-rejected",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          reason: payload.reason,
          clientName: payload.clientName,
          rejectedAt: dateLabel(payload.occurredAt),
        },
      });
      return;
    }

    case "estimate.question": {
      const payload =
        input.payload as NotificationPayloads["estimate.question"];

      await sendTemplateEmail({
        template: "estimate-question",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          comment: payload.comment,
          clientName: payload.clientName,
          askedAt: dateLabel(payload.occurredAt),
        },
      });
      return;
    }

    case "estimate.message": {
      const payload = input.payload as NotificationPayloads["estimate.message"];

      await sendTemplateEmail({
        template: "estimate-message",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          comment: payload.comment,
          clientName: payload.clientName,
          sentAt: dateLabel(payload.occurredAt),
        },
      });
      return;
    }

    case "payment.received": {
      const payload = input.payload as NotificationPayloads["payment.received"];

      await sendTemplateEmail({
        template: "payment-received",
        to,
        idempotencyKey: key,
        props: {
          name,
          amountLabel: payload.amountLabel,
          receivedOn: dateLabel(payload.occurredAt),
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          methodLabel: payload.methodLabel,
        },
      });
      return;
    }

    case "schedule.due": {
      const payload = input.payload as NotificationPayloads["schedule.due"];

      await sendTemplateEmail({
        template: "schedule-due",
        to,
        idempotencyKey: key,
        props: {
          name,
          estimateTitle: payload.estimateTitle,
          estimateUrl: payload.estimateUrl,
          taskTitle: payload.taskTitle,
          dueDate: payload.dueDateLabel,
          daysBefore: payload.daysBefore,
        },
      });
      return;
    }
  }
}

/**
 * Send one digest email for a batch of events. The idempotency key is the
 * user plus the digest window, not the list of deliveries, so a retry of the
 * same window cannot send a second digest even if the bookkeeping failed.
 */
export async function sendNotificationDigestEmail(input: {
  userId: string;
  bucketStart: number;
  recipient: NotificationRecipient;
  items: NotificationDigestItem[];
}): Promise<void> {
  await sendTemplateEmail({
    template: "notification-digest",
    to: input.recipient.email,
    idempotencyKey: idempotencyKey(
      "notification-digest",
      input.userId + ":" + input.bucketStart,
    ),
    props: {
      name: input.recipient.name,
      items: input.items,
      settingsUrl: appLink("/account"),
    },
  });
}

/** The one line an event contributes to a digest email. */
export function digestItemForEvent(
  eventType: NotificationEventType,
  payload: NotificationPayloads[NotificationEventType],
): NotificationDigestItem {
  switch (eventType) {
    case "estimate.viewed": {
      const viewed = payload as NotificationPayloads["estimate.viewed"];

      return {
        heading: "Смету открыли",
        body:
          "Смету «" +
          viewed.estimateTitle +
          "» открыли " +
          dateLabel(viewed.occurredAt) +
          ".",
      };
    }

    case "estimate.approved": {
      const approved = payload as NotificationPayloads["estimate.approved"];

      return {
        heading: "Смета согласована",
        body:
          "Смету «" +
          approved.estimateTitle +
          "» согласовали " +
          dateLabel(approved.occurredAt) +
          ". Сумма: " +
          approved.amountLabel +
          ".",
      };
    }

    case "estimate.rejected": {
      const rejected = payload as NotificationPayloads["estimate.rejected"];

      return {
        heading: "Смета отклонена",
        body:
          "Смету «" +
          rejected.estimateTitle +
          "» отклонили " +
          dateLabel(rejected.occurredAt) +
          ". Причина: " +
          rejected.reason +
          ".",
      };
    }

    case "estimate.question": {
      const question = payload as NotificationPayloads["estimate.question"];

      return {
        heading: "Вопрос по смете",
        body:
          "По смете «" +
          question.estimateTitle +
          "» задали вопрос " +
          dateLabel(question.occurredAt) +
          ": " +
          question.comment,
      };
    }

    case "estimate.message": {
      const message = payload as NotificationPayloads["estimate.message"];

      return {
        heading: "Сообщение по смете",
        body:
          "По смете «" +
          message.estimateTitle +
          "» написали " +
          dateLabel(message.occurredAt) +
          ": " +
          message.comment,
      };
    }

    case "payment.received": {
      const payment = payload as NotificationPayloads["payment.received"];

      return {
        heading: "Платёж " + payment.amountLabel + " получен",
        body:
          "Мы получили " +
          payment.amountLabel +
          " " +
          dateLabel(payment.occurredAt) +
          (payment.estimateTitle
            ? " по смете «" + payment.estimateTitle + "»"
            : "") +
          ".",
      };
    }

    case "schedule.due": {
      const reminder = payload as NotificationPayloads["schedule.due"];

      return {
        heading: "Срок этапа: " + reminder.taskTitle,
        body:
          "Этап «" +
          reminder.taskTitle +
          "» по смете «" +
          reminder.estimateTitle +
          "» должен быть готов " +
          reminder.dueDateLabel +
          ".",
      };
    }
  }
}
