import { Text } from "@mantine/core";

/**
 * The honest autosave indicator. It says "Сохранено" only when the server has
 * the current values, never while a debounce timer or a request is pending.
 */
export function SaveStatus({
  saving,
  error,
}: {
  saving: boolean;
  error?: string | null;
}) {
  return (
    <Text
      component="span"
      size="xs"
      c={error ? "red" : "dimmed"}
      aria-live="polite"
    >
      {error ? "Не сохранено" : saving ? "Сохранение…" : "Сохранено"}
    </Text>
  );
}
