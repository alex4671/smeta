import {
  Badge,
  Button,
  Group,
  Modal,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconBrandTelegram from "@tabler/icons-react/icons/IconBrandTelegram";
import IconBrandWhatsapp from "@tabler/icons-react/icons/IconBrandWhatsapp";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconRefresh from "@tabler/icons-react/icons/IconRefresh";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useRef, useState } from "react";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import {
  buildShareMessage,
  telegramShareHref,
  whatsappShareHref,
} from "../../lib/estimates/share-message";
import {
  DEFAULT_SHARE_LINK_EXPIRY,
  formatShareViewCount,
  SHARE_LINK_EXPIRY_CHOICES,
} from "../../lib/estimates/share-view";
import { notify } from "../../lib/utils/notifications";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type ShareLinkPanelProps = {
  action: string;
  /** Whether the plan includes approval; the link itself always works. */
  approvalEnabled: boolean;
  active: boolean;
  /** The signed link, reproducible by the loader after a reload. */
  url: string | null;
  /** "Действует до 03.01.2027" or "Бессрочная"; null when inactive. */
  expiresAtLabel: string | null;
  /** Derived from the view events, never a stored counter. */
  views: {
    count: number;
    firstViewedAtLabel: string | null;
    lastViewedAtLabel: string | null;
  };
  /** The document's own title and formatted total for the message text. */
  title: string;
  totalLabel: string;
  /** The route action result, so a no-JS POST still shows the new URL. */
  actionData?: EditorActionData;
};

/**
 * The editor's share-link block. A signed v2 link carries its row id and HMAC,
 * so the loader can rebuild the same URL on every request; a legacy hash-only
 * link has no URL to show until it is reissued. The action result still takes
 * precedence immediately after a POST.
 *
 * Sharing is three plain links — copy, WhatsApp, Telegram — and the expiry is
 * a native select inside an ordinary form. Everything works without
 * JavaScript and on a phone; the messenger app handles the deep link.
 */
export function ShareLinkPanel({
  action,
  approvalEnabled,
  active,
  url,
  expiresAtLabel,
  views,
  title,
  totalLabel,
  actionData,
}: ShareLinkPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const [revokeOpened, setRevokeOpened] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const result = fetcher.data ?? actionData;
  const shareUrl = result?.shareUrl ?? url;
  const error = result?.error;
  const submittingIntent = fetcher.formData?.get("intent");
  const busy = fetcher.state !== "idle";
  const message = buildShareMessage(title, totalLabel);

  const copy = async () => {
    if (!shareUrl) return;

    try {
      await navigator.clipboard.writeText(shareUrl);
      notify({ type: "success", message: "Ссылка скопирована." });
    } catch {
      inputRef.current?.select();
      notify({
        type: "error",
        message:
          "Не удалось скопировать. Выделите ссылку и скопируйте вручную.",
      });
    }
  };

  return (
    <Paper withBorder p="md" radius="md" id="share-link">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Ссылка для заказчика
          </Title>
          <Text size="sm" c="dimmed">
            {approvalEnabled
              ? "Заказчик откроет смету без регистрации и сможет скачать PDF, согласовать её или позвонить."
              : "Заказчик откроет смету без регистрации и сможет скачать PDF или позвонить."}{" "}
            Отозванная и истёкшая ссылка перестают открываться сразу.
          </Text>
        </Stack>

        <Group gap="xs" wrap="wrap">
          <Badge color={active ? "green" : "gray"} variant="light">
            {active ? "Ссылка активна" : "Ссылка не создана"}
          </Badge>
          {active ? (
            <Badge color="gray" variant="light">
              {expiresAtLabel ? "Действует до " + expiresAtLabel : "Бессрочная"}
            </Badge>
          ) : null}
        </Group>

        {shareUrl ? (
          <Stack gap="xs">
            <TextInput
              ref={inputRef}
              label="Ссылка для заказчика"
              value={shareUrl}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
              styles={TOUCH_INPUT}
            />
            <Group gap="sm" wrap="wrap">
              <Button
                type="button"
                variant="default"
                leftSection={<IconCopy size={18} stroke={2} />}
                onClick={copy}
                style={{ minHeight: 44 }}
              >
                Скопировать
              </Button>
              <Button
                component="a"
                href={whatsappShareHref(message, shareUrl)}
                target="_blank"
                rel="noopener noreferrer"
                variant="default"
                leftSection={<IconBrandWhatsapp size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Отправить в WhatsApp
              </Button>
              <Button
                component="a"
                href={telegramShareHref(message, shareUrl)}
                target="_blank"
                rel="noopener noreferrer"
                variant="default"
                leftSection={<IconBrandTelegram size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Отправить в Telegram
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              Ссылку можно открыть снова после перезагрузки — QR в PDF ведёт на
              тот же адрес. Отзыв ссылки закрывает и страницу, и QR.
            </Text>
          </Stack>
        ) : null}

        <Paper withBorder p="sm" radius="sm">
          <Stack gap={4}>
            <Group justify="space-between" gap="md" wrap="wrap">
              <Text size="sm" fw={500}>
                Открывали
              </Text>
              <Text size="sm" data-testid="share-view-count">
                {formatShareViewCount(views.count)}
              </Text>
            </Group>
            {views.lastViewedAtLabel ? (
              <Text size="xs" c="dimmed">
                Последний раз: {views.lastViewedAtLabel}
              </Text>
            ) : (
              <Text size="xs" c="dimmed">
                Пока не открывали.
              </Text>
            )}
            {views.firstViewedAtLabel ? (
              <Text size="xs" c="dimmed">
                Первый раз: {views.firstViewedAtLabel}
              </Text>
            ) : null}
          </Stack>
        </Paper>

        <fetcher.Form method="post" action={action}>
          <Stack gap="sm">
            <NativeSelect
              name="expiry"
              label={active ? "Срок новой ссылки" : "Срок ссылки"}
              data={SHARE_LINK_EXPIRY_CHOICES.map(({ value, label }) => ({
                value,
                label,
              }))}
              defaultValue={DEFAULT_SHARE_LINK_EXPIRY}
              styles={TOUCH_INPUT}
            />
            <input type="hidden" name="intent" value="create-share-link" />
            <Group gap="sm" wrap="wrap">
              <Button
                type="submit"
                loading={busy && submittingIntent === "create-share-link"}
                leftSection={
                  active ? (
                    <IconRefresh size={18} stroke={2} />
                  ) : (
                    <IconLink size={18} stroke={2} />
                  )
                }
                style={{ minHeight: 44 }}
              >
                {active ? "Перевыпустить" : "Создать ссылку"}
              </Button>
            </Group>
          </Stack>
        </fetcher.Form>

        {active ? (
          <>
            <Button
              type="button"
              variant="default"
              color="red"
              leftSection={<IconTrash size={18} stroke={2} />}
              onClick={() => setRevokeOpened(true)}
              style={{ minHeight: 44, alignSelf: "flex-start" }}
            >
              Отозвать
            </Button>

            <Modal
              opened={revokeOpened}
              onClose={() => setRevokeOpened(false)}
              title="Отозвать ссылку?"
              centered
            >
              <Stack gap="md">
                <Text size="sm">
                  Старая ссылка и QR в PDF перестанут работать. Это действие
                  необратимо: чтобы открыть заказчику доступ снова, выпустите
                  новую ссылку.
                </Text>
                {error ? (
                  <Text size="sm" c="red" style={{ overflowWrap: "anywhere" }}>
                    {error}
                  </Text>
                ) : null}
                <Group justify="flex-end" gap="sm" wrap="wrap">
                  <Button
                    type="button"
                    variant="default"
                    style={{ minHeight: 44 }}
                    onClick={() => setRevokeOpened(false)}
                  >
                    Отмена
                  </Button>
                  <fetcher.Form method="post" action={action}>
                    <input
                      type="hidden"
                      name="intent"
                      value="revoke-share-link"
                    />
                    <Button
                      type="submit"
                      color="red"
                      loading={busy && submittingIntent === "revoke-share-link"}
                      style={{ minHeight: 44 }}
                    >
                      Отозвать ссылку
                    </Button>
                  </fetcher.Form>
                </Group>
              </Stack>
            </Modal>
          </>
        ) : null}

        {error ? (
          <Notification
            type="error"
            title="Ссылка не изменена"
            message={error}
            resetKey={result}
          />
        ) : null}
      </Stack>
    </Paper>
  );
}
