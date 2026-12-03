import {
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import {
  REQUISITE_FIELDS,
  TERM_FIELDS,
  type DocumentTermsInput,
} from "../../lib/estimates/terms";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type DocumentTermsPanelProps = {
  action: string;
  values: Partial<DocumentTermsInput>;
  /** Profile wording shown as the placeholder, so an empty field explains itself. */
  hints: Record<string, string>;
};

/**
 * The estimate-level override panel. Every field is optional: empty inherits
 * the profile value, which the placeholder previews. The page-2 PDF uses the
 * same resolver, so what the owner sees here is what the customer receives.
 */
export function DocumentTermsPanel({
  action,
  values,
  hints,
}: DocumentTermsPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const result = fetcher.data;
  const busy = fetcher.state !== "idle";

  return (
    <Paper withBorder p="md" radius="md" id="document-terms">
      <fetcher.Form method="post" action={action}>
        <Stack gap="md">
          <input type="hidden" name="intent" value="save-terms" />
          <Stack gap={2}>
            <Title order={2} size="h5">
              Условия и реквизиты
            </Title>
            <Text size="sm" c="dimmed">
              Переопределяют профиль только в этой смете. Пустое поле берёт
              значение из профиля; заполненное — печатается в PDF на второй
              странице.
            </Text>
          </Stack>

          <Title order={3} size="h6">
            Реквизиты
          </Title>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {REQUISITE_FIELDS.map((field) => (
              <TextInput
                key={field.field}
                name={field.field}
                label={field.label}
                placeholder={hints[field.field]}
                defaultValue={values[field.field] ?? ""}
                maxLength={field.max}
                styles={TOUCH_INPUT}
              />
            ))}
          </SimpleGrid>

          <Title order={3} size="h6">
            Условия
          </Title>
          {TERM_FIELDS.map((field) => (
            <Textarea
              key={field.field}
              name={field.field}
              label={field.label}
              placeholder={hints[field.field] ?? field.placeholder}
              defaultValue={values[field.field] ?? ""}
              maxLength={field.max}
              autosize
              minRows={2}
            />
          ))}

          <Group justify="flex-end">
            <Button type="submit" loading={busy} style={{ minHeight: 44 }}>
              Сохранить условия
            </Button>
          </Group>

          {result?.ok ? (
            <Notification
              type="success"
              message={result.ok}
              resetKey={result}
            />
          ) : null}
          {result?.error ? (
            <Notification
              type="error"
              message={result.error}
              resetKey={result}
            />
          ) : null}
        </Stack>
      </fetcher.Form>
    </Paper>
  );
}
