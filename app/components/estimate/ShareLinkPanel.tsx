import {
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconLink from "@tabler/icons-react/icons/IconLink";
import IconRefresh from "@tabler/icons-react/icons/IconRefresh";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useRef } from "react";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { notify } from "../../lib/utils/notifications";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type ShareLinkPanelProps = {
  action: string;
  active: boolean;
  /** The signed link, reproducible by the loader after a reload. */
  url: string | null;
  /** The route action result, so a no-JS POST still shows the new URL. */
  actionData?: EditorActionData;
};

/**
 * The editor's share-link block. A signed v2 link carries its row id and HMAC,
 * so the loader can rebuild the same URL on every request; a legacy hash-only
 * link has no URL to show until it is reissued. The action result still takes
 * precedence immediately after a POST.
 */
export function ShareLinkPanel({
  action,
  active,
  url,
  actionData,
}: ShareLinkPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const inputRef = useRef<HTMLInputElement>(null);
  const result = fetcher.data ?? actionData;
  const shareUrl = result?.shareUrl ?? url;
  const error = result?.error;
  const submittingIntent = fetcher.formData?.get("intent");
  const busy = fetcher.state !== "idle";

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
            Заказчик откроет смету без регистрации и сможет скачать PDF или
            позвонить. Отозванная ссылка перестаёт открываться сразу.
          </Text>
        </Stack>

        <Group gap="xs">
          <Badge color={active ? "green" : "gray"} variant="light">
            {active ? "Ссылка активна" : "Ссылка не создана"}
          </Badge>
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
            </Group>
            <Text size="xs" c="dimmed">
              Ссылку можно открыть снова после перезагрузки — QR в PDF ведёт на
              тот же адрес. Отзыв ссылки закрывает и страницу, и QR.
            </Text>
          </Stack>
        ) : null}

        <Group gap="sm" wrap="wrap">
          <form
            method="post"
            action={action}
            onSubmit={(event) => {
              event.preventDefault();
              fetcher.submit(event.currentTarget, { method: "post" });
            }}
          >
            <input type="hidden" name="intent" value="create-share-link" />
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
          </form>

          {active ? (
            <form
              method="post"
              action={action}
              onSubmit={(event) => {
                event.preventDefault();
                fetcher.submit(event.currentTarget, { method: "post" });
              }}
            >
              <input type="hidden" name="intent" value="revoke-share-link" />
              <Button
                type="submit"
                variant="default"
                color="red"
                loading={busy && submittingIntent === "revoke-share-link"}
                leftSection={<IconTrash size={18} stroke={2} />}
                style={{ minHeight: 44 }}
              >
                Отозвать
              </Button>
            </form>
          ) : null}
        </Group>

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
