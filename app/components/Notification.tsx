import { ActionIcon, Anchor, Box, Group, Stack, Text } from "@mantine/core";
import IconAlertTriangle from "@tabler/icons-react/icons/IconAlertTriangle";
import IconCircleCheck from "@tabler/icons-react/icons/IconCircleCheck";
import IconCircleX from "@tabler/icons-react/icons/IconCircleX";
import IconInfoCircle from "@tabler/icons-react/icons/IconInfoCircle";
import IconX from "@tabler/icons-react/icons/IconX";
import {
  useEffect,
  useReducer,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router";

import { notificationReducer } from "../lib/utils/notification-phase";
import {
  dismiss,
  notify,
  type NotificationType,
} from "../lib/utils/notifications";

export type NotificationLink = {
  to: string;
  label: string;
  prefix?: string;
};

export type NotificationProps = {
  type: NotificationType;
  message: string;
  title?: string;
  autoClose?: number | false;
  link?: NotificationLink;
  /**
   * Changes whenever the same message should be shown again, for example the
   * route's `actionData`. A stable string message alone cannot tell a repeat
   * submission from a re-render.
   */
  resetKey?: unknown;
};

/**
 * The card is rendered in place of Mantine's default notification, so the
 * inverted surface, the type icon and the dismiss control live here rather
 * than leaking into every route. The wrapper Mantine renders around it keeps
 * the stack position, the swipe handling, the hover pause and the ARIA role.
 */
const TYPE_PRESENTATION = {
  info: {
    Icon: IconInfoCircle,
    color:
      "light-dark(var(--mantine-color-blue-5), var(--mantine-color-blue-7))",
  },
  success: {
    Icon: IconCircleCheck,
    color:
      "light-dark(var(--mantine-color-green-5), var(--mantine-color-green-7))",
  },
  warning: {
    Icon: IconAlertTriangle,
    color:
      "light-dark(var(--mantine-color-yellow-5), var(--mantine-color-yellow-8))",
  },
  error: {
    Icon: IconCircleX,
    color: "light-dark(var(--mantine-color-red-5), var(--mantine-color-red-7))",
  },
} satisfies Record<
  NotificationType,
  { Icon: typeof IconInfoCircle; color: string }
>;

const subscribe = () => () => {};

/**
 * The single place that turns a route outcome into a toast. Routes only pass
 * the message; this component owns the effect, the fresh id and the cleanup.
 * The first server render also carries a plain fallback because the forms
 * still submit without JavaScript; after hydration the toast takes over.
 */
export function Notification({
  type,
  message,
  title,
  autoClose,
  link,
  resetKey,
}: NotificationProps) {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const { pathname } = useLocation();
  const [state, dispatch] = useReducer(notificationReducer, {
    phase: "ssr_fallback",
    pathname,
  });
  const activeId = useRef<string | null>(null);
  const shownResetKey = useRef(resetKey);
  const linkTo = link?.to;
  const linkLabel = link?.label;
  const linkPrefix = link?.prefix;

  // Dismiss on navigation. Declared before the show effect so that when a
  // route change also delivers a new message, the hide runs first and the new
  // toast is not immediately cleared. The reducer owns the pathname it belongs
  // to, so a navigation is a transition and replaying it every render is a
  // no-op once the two agree.
  useEffect(() => {
    if (state.pathname === pathname) return;

    dispatch({ type: "navigate", pathname });

    const id = activeId.current;

    if (id) {
      dismiss(id);
      activeId.current = null;
    }
  }, [state.pathname, pathname]);

  useEffect(() => {
    // `resetKey` is a trigger, not an input: the same text can be a fresh
    // outcome that deserves a fresh toast. Comparing it against the last one
    // shown makes the reset an explicit event without changing when this
    // effect runs.
    if (shownResetKey.current !== resetKey) {
      shownResetKey.current = resetKey;
      dispatch({ type: "reset" });
    }

    const content = linkTo ? (
      <>
        {message} {linkPrefix ? `${linkPrefix} ` : null}
        <Anchor component={Link} to={linkTo} c="reverse" underline="always">
          {linkLabel}
        </Anchor>
      </>
    ) : (
      message
    );

    // A fresh id per message makes Mantine mount a new notification, which
    // starts a new auto-close timer. Reusing an id keeps the previous timer
    // running instead, so a repeat submission would vanish early.
    const id = notify({
      type,
      message: content,
      ...(autoClose === undefined ? {} : { autoClose }),
      renderNotification: (notification) => (
        <NotificationCard
          type={type}
          title={title}
          onDismiss={() => {
            dispatch({ type: "dismiss" });
            if (notification.id) dismiss(notification.id);
          }}
        >
          {content}
        </NotificationCard>
      ),
    });

    activeId.current = id;
    dispatch({ type: "show" });

    return () => dismiss(id);
  }, [
    type,
    title,
    message,
    autoClose,
    linkTo,
    linkLabel,
    linkPrefix,
    // `resetKey` is a trigger, not an input: the same text can be a fresh
    // outcome that deserves a fresh toast. The linter cannot tell a trigger
    // apart from a redundant dependency.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    resetKey,
  ]);

  // `ssr_fallback` is the server-rendered paragraph the no-JS forms read.
  // Hydration keeps it until the show effect runs, exactly like the fallback
  // branch did before the phase existed.
  if (hydrated && state.phase !== "ssr_fallback") return null;
  return (
    <p
      className="no-script-fallback"
      role={type === "error" ? "alert" : "status"}
    >
      {[title, message, linkPrefix, linkLabel].filter(Boolean).join(" ")}
    </p>
  );
}

type NotificationCardProps = {
  type: NotificationType;
  title?: string;
  onDismiss: () => void;
  children: ReactNode;
};

function NotificationCard({
  type,
  title,
  onDismiss,
  children,
}: NotificationCardProps) {
  const { Icon, color } = TYPE_PRESENTATION[type];

  return (
    <Box
      bg="adaptive"
      c="reverse"
      px="md"
      py="sm"
      bdrs="sm"
      bd="1px solid var(--mantine-color-dimmed)"
    >
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Box pt={2} aria-hidden style={{ display: "flex", flexShrink: 0 }}>
          <Icon size={20} color={color} />
        </Box>
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          {title ? (
            <Text fz="sm" fw={600} c="reverse">
              {title}
            </Text>
          ) : null}
          <Text fz="sm" c="reverse">
            {children}
          </Text>
        </Stack>
        <ActionIcon
          aria-label="Закрыть уведомление"
          color="reverse"
          onClick={onDismiss}
          size="sm"
          variant="transparent"
          style={{ flexShrink: 0 }}
        >
          <IconX size={18} />
        </ActionIcon>
      </Group>
    </Box>
  );
}
