import { notifications, type NotificationData } from "@mantine/notifications";

export type NotificationType = "info" | "success" | "warning" | "error";

const TYPE_CONFIG = {
  info: { color: "blue", role: "status", autoClose: 5000 },
  success: { color: "green", role: "status", autoClose: 5000 },
  warning: { color: "yellow", role: "status", autoClose: 6000 },
  error: { color: "red", role: "alert", autoClose: false },
} satisfies Record<
  NotificationType,
  Partial<Pick<NotificationData, "autoClose" | "color" | "role">>
>;

export type NotifyOptions = Omit<NotificationData, "color" | "role"> & {
  type: NotificationType;
  /** Replace the visible toast instead of stacking another one. Default: true. */
  exclusive?: boolean;
};

/**
 * The id of the toast currently on screen. The app shows one message at a
 * time, so a new toast can dismiss the previous one without knowing which
 * route raised it.
 */
let visibleId: string | null = null;

/**
 * The one way the app raises a toast. The type owns the colour, the ARIA role
 * and the lifetime, so a caller cannot show a failure as a polite status.
 * Errors stay until dismissed; everything else clears on its own.
 *
 * By default a toast replaces the visible one. Stacking two messages is how
 * toasts become a corner of the screen nobody reads, and the layout only makes
 * room for one.
 *
 * Returns the notification id so the caller can hide it when the state that
 * produced it goes away.
 */
export function notify({ type, exclusive = true, ...options }: NotifyOptions) {
  if (exclusive && visibleId) dismiss(visibleId);

  const id = notifications.show({
    ...TYPE_CONFIG[type],
    ...options,
  });

  visibleId = id;
  return id;
}

export function dismiss(id: string) {
  notifications.hide(id);

  if (visibleId === id) visibleId = null;
}
