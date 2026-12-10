import {
  Anchor,
  Button,
  Divider,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { Link, useFetcher } from "react-router";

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
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
};

export type MetaClientOption = {
  id: string;
  name: string;
  phone: string | null;
};
export type MetaObjectOption = {
  id: string;
  name: string;
  address: string | null;
  clientId: string | null;
};

/**
 * The document block. Every field is in one autosaved form, and the client and
 * object pickers sit at its top. The text fields stay editable and are the
 * snapshot the PDF and the public page render; picking a card copies its
 * current values into that snapshot, but renaming the card never rewrites a
 * document that was already issued.
 *
 * "New client" and "New object" are separate forms, because a form cannot nest
 * inside the autosaved one. Each creates the card and selects it for this
 * estimate in one server action.
 */
export function EstimateMetaForm({
  estimate,
  action,
  clients,
  objects,
}: {
  estimate: EstimateMetaValues;
  action: string;
  clients: MetaClientOption[];
  objects: MetaObjectOption[];
}) {
  const fetcher = useFetcher<EditorActionData>();
  const clientFetcher = useFetcher<EditorActionData>();
  const objectFetcher = useFetcher<EditorActionData>();
  const autosave = useAutosave(fetcher);
  const error = fetcher.data?.error;
  const linkKey =
    (estimate.clientId ?? "none") + "-" + (estimate.objectId ?? "none");
  const clientNameCounts = new Map<string, number>();

  for (const entry of clients) {
    clientNameCounts.set(
      entry.name,
      (clientNameCounts.get(entry.name) ?? 0) + 1,
    );
  }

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
          key={linkKey}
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
              <NativeSelect
                label="Клиент в справочнике"
                name="clientId"
                defaultValue={estimate.clientId ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                data={[
                  { value: "", label: "Не выбран" },
                  ...clients.map((entry) => ({
                    value: entry.id,
                    label:
                      entry.phone && (clientNameCounts.get(entry.name) ?? 0) > 1
                        ? entry.name + " · " + entry.phone
                        : entry.name,
                  })),
                ]}
              />
              <NativeSelect
                label="Объект в справочнике"
                name="objectId"
                defaultValue={estimate.objectId ?? ""}
                onChange={change}
                onBlur={blur}
                styles={TOUCH_INPUT}
                data={[
                  { value: "", label: "Не выбран" },
                  ...objects.map((entry) => ({
                    value: entry.id,
                    label: entry.name,
                  })),
                ]}
              />
            </SimpleGrid>

            {estimate.clientId || estimate.objectId ? (
              <Group gap="md" wrap="wrap">
                {estimate.clientId ? (
                  <Anchor
                    component={Link}
                    to={"/clients/" + estimate.clientId}
                    size="sm"
                  >
                    Карточка клиента
                  </Anchor>
                ) : null}
                {estimate.objectId ? (
                  <Anchor
                    component={Link}
                    to={"/objects/" + estimate.objectId}
                    size="sm"
                  >
                    Карточка объекта
                  </Anchor>
                ) : null}
              </Group>
            ) : null}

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

            <Text size="xs" c="dimmed">
              Заказчик, телефон, объект и адрес в документе — снимок на момент
              выбора. Переименование карточки не меняет уже созданные сметы.
            </Text>

            <input type="hidden" name="intent" value="save-meta" />

            <Stack gap={4} align="flex-start">
              <Button type="submit" variant="default" className="no-js-only">
                Сохранить реквизиты
              </Button>
              <SaveStatus saving={autosave.saving} error={error} />
            </Stack>
          </Stack>
        </form>

        <Divider />

        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
          <Stack gap="sm">
            <Text fw={600} size="sm">
              Новый клиент
            </Text>
            <clientFetcher.Form method="post" action={action}>
              <Stack gap="sm">
                <input type="hidden" name="intent" value="create-client" />
                <TextInput
                  label="Имя нового клиента"
                  name="name"
                  required
                  styles={TOUCH_INPUT}
                  placeholder="Имя или организация"
                />
                <TextInput
                  label="Телефон нового клиента"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  styles={TOUCH_INPUT}
                  placeholder="+7 900 000-00-00"
                />
                <Button
                  type="submit"
                  variant="default"
                  loading={clientFetcher.state !== "idle"}
                  style={{ minHeight: 44, alignSelf: "flex-start" }}
                >
                  Создать клиента
                </Button>
              </Stack>
            </clientFetcher.Form>
            {clientFetcher.data?.error ? (
              <Notification
                type="error"
                message={clientFetcher.data.error}
                resetKey={clientFetcher.data}
              />
            ) : null}
            {clientFetcher.data?.ok ? (
              <Notification
                type="success"
                message={clientFetcher.data.ok}
                resetKey={clientFetcher.data}
              />
            ) : null}
            {clientFetcher.data?.warning ? (
              <Notification
                type="warning"
                message={clientFetcher.data.warning}
                resetKey={clientFetcher.data}
              />
            ) : null}
          </Stack>

          <Stack gap="sm">
            <Text fw={600} size="sm">
              Новый объект
            </Text>
            <objectFetcher.Form method="post" action={action}>
              <Stack gap="sm">
                <input type="hidden" name="intent" value="create-object" />
                <TextInput
                  label="Название нового объекта"
                  name="name"
                  required
                  styles={TOUCH_INPUT}
                  placeholder="Квартира, офис, дом"
                />
                <TextInput
                  label="Адрес нового объекта"
                  name="address"
                  styles={TOUCH_INPUT}
                  placeholder="Улица, дом, квартира"
                />
                <Button
                  type="submit"
                  variant="default"
                  loading={objectFetcher.state !== "idle"}
                  style={{ minHeight: 44, alignSelf: "flex-start" }}
                >
                  Создать объект
                </Button>
              </Stack>
            </objectFetcher.Form>
            {objectFetcher.data?.error ? (
              <Notification
                type="error"
                message={objectFetcher.data.error}
                resetKey={objectFetcher.data}
              />
            ) : null}
            {objectFetcher.data?.ok ? (
              <Notification
                type="success"
                message={objectFetcher.data.ok}
                resetKey={objectFetcher.data}
              />
            ) : null}
          </Stack>
        </SimpleGrid>
      </Stack>
    </Paper>
  );
}
