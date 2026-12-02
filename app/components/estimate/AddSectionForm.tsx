import { Button, Group, Paper, Stack, Text, TextInput } from "@mantine/core";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

/** Create a section by name; an empty name still creates a titled section. */
export function AddSectionForm({ action }: { action: string }) {
  const fetcher = useFetcher<EditorActionData>();
  const formRef = useRef<HTMLFormElement>(null);
  const error = fetcher.data?.error;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      formRef.current?.reset();
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Разделы задают порядок работ: например, «Демонтаж», «Черновые»,
          «Чистовые».
        </Text>

        {error ? (
          <Notification
            type="error"
            title="Раздел не добавлен"
            message={error}
            resetKey={fetcher.data}
          />
        ) : null}

        <form
          ref={formRef}
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            if (formRef.current)
              fetcher.submit(formRef.current, { method: "post" });
          }}
        >
          <input type="hidden" name="intent" value="add-section" />
          <Group align="flex-end" gap="sm" wrap="wrap">
            <TextInput
              label="Название нового раздела"
              name="title"
              placeholder="Например, Работы"
              styles={TOUCH_INPUT}
              style={{ flex: 1, minWidth: 200 }}
            />
            <Button
              type="submit"
              leftSection={<IconPlus size={18} stroke={2} />}
              loading={fetcher.state !== "idle"}
              style={{ minHeight: 44 }}
            >
              Добавить раздел
            </Button>
          </Group>
        </form>
      </Stack>
    </Paper>
  );
}
