import {
  Button,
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
import { useAutosave } from "../../hooks/useAutosave";
import { Notification } from "../Notification";
import { SaveStatus } from "./SaveStatus";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

export type EstimateMetaValues = {
  title: string;
  number: string | null;
  documentDateInput: string;
  validUntilInput: string;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
};

/**
 * The document block. Every field is in one form, and the whole block is saved
 * on change (debounced) or blur, so the user never looks for a save button.
 * The form itself is a real POST, which is the no-JS fallback.
 */
export function EstimateMetaForm({
  estimate,
  action,
}: {
  estimate: EstimateMetaValues;
  action: string;
}) {
  const fetcher = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const error = fetcher.data?.error;

  const change = () => {
    autosave.markDirty();
    autosave.schedule();
  };
  const blur = () => {
    if (autosave.dirtyRef.current) autosave.submitNow();
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Реквизиты документа
          </Title>
          <Text size="sm" c="dimmed">
            Заполняйте в любом порядке — изменения сохраняются сами.
          </Text>
        </Stack>

        {error ? (
          <Notification
            type="error"
            title="Реквизиты не сохранены"
            message={
              error +
              " Изменения остались в форме — исправьте значение и попробуйте снова."
            }
            resetKey={fetcher.data}
          />
        ) : null}

        <form
          ref={autosave.formRef}
          method="post"
          action={action}
          data-draft-key="meta"
          onSubmit={(event) => {
            event.preventDefault();
            autosave.submitNow();
          }}
        >
          <Stack gap="md">
            <TextInput
              label="Название сметы"
              name="title"
              defaultValue={estimate.title}
              onChange={change}
              onBlur={blur}
              styles={TOUCH_INPUT}
              required
            />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              <TextInput
                label="Номер"
                name="number"
                defaultValue={estimate.number ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                placeholder="12/2026"
              />
              <TextInput
                label="Дата"
                name="documentDate"
                type="date"
                defaultValue={estimate.documentDateInput}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
              />
              <TextInput
                label="Действует до"
                name="validUntil"
                type="date"
                defaultValue={estimate.validUntilInput}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
              />
              <TextInput
                label="Заказчик"
                name="clientName"
                defaultValue={estimate.clientName ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                placeholder="Имя или организация"
              />
              <TextInput
                label="Телефон заказчика"
                name="clientPhone"
                type="tel"
                inputMode="tel"
                defaultValue={estimate.clientPhone ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                placeholder="+7 900 000-00-00"
              />
              <TextInput
                label="Объект"
                name="objectName"
                defaultValue={estimate.objectName ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                placeholder="Квартира, офис, дом"
              />
            </SimpleGrid>

            <TextInput
              label="Адрес"
              name="address"
              defaultValue={estimate.address ?? ""}
              onChange={change}
              onBlur={blur}
              styles={TOUCH_INPUT}
            />

            <Textarea
              label="Примечание"
              name="note"
              defaultValue={estimate.note ?? ""}
              onChange={change}
              onBlur={blur}
              autosize
              minRows={2}
              maxRows={6}
              styles={{ input: { minHeight: 44 } }}
              placeholder="Условия, сроки, что входит в цену"
            />

            <input type="hidden" name="intent" value="save-meta" />

            <Stack gap={4} align="flex-start">
              <Button type="submit" variant="default" className="no-js-only">
                Сохранить реквизиты
              </Button>
              <SaveStatus saving={autosave.saving} error={error} />
            </Stack>
          </Stack>
        </form>
      </Stack>
    </Paper>
  );
}
