import { Button, Group, Paper, Stack, Text } from "@mantine/core";

import { useEditorOfflineDraft } from "./EditorOfflineDraft";

/**
 * The honest state of the offline copy: offline, syncing, or a conflict that
 * needs a human decision. A conflicting block is never dropped automatically.
 */
export function OfflineDraftBanner() {
  const { conflicts, online, syncing, applyConflicts, discardConflicts } =
    useEditorOfflineDraft();

  if (conflicts.length > 0) {
    return (
      <Paper withBorder p="md" radius="md" role="alert">
        <Stack gap="sm">
          <Stack gap={2}>
            <Text fw={600}>Черновик и сервер разошлись</Text>
            <Text size="sm" c="dimmed">
              Пока вы были офлайн, смета изменилась на другом устройстве.
              Выберите, что сохранить: ваш черновик не удалён.
            </Text>
          </Stack>
          <Group gap="sm" wrap="wrap">
            <Button
              type="button"
              onClick={applyConflicts}
              style={{ minHeight: 44 }}
            >
              Применить мой черновик
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={discardConflicts}
              style={{ minHeight: 44 }}
            >
              Оставить версию с сервера
            </Button>
          </Group>
        </Stack>
      </Paper>
    );
  }

  if (syncing) {
    return (
      <Text size="sm" c="dimmed" component="output" aria-live="polite">
        Синхронизируем офлайн-черновик…
      </Text>
    );
  }

  if (!online) {
    return (
      <Text size="sm" c="dimmed" component="output" aria-live="polite">
        Нет сети. Правки сохраняются на устройстве и отправятся, когда связь
        вернётся.
      </Text>
    );
  }

  return null;
}
