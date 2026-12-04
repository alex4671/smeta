import {
  Button,
  FileInput,
  Group,
  Image,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
} from "@mantine/core";
import { useFetcher } from "react-router";

import {
  PHOTO_KIND_ORDER,
  PHOTO_KINDS,
  type PhotoKind,
  photoKindLabel,
} from "../../lib/photos/photo-kind";
import { PlanFeatureNotice } from "../PlanFeatureNotice";

/**
 * The owner's photo report. Uploads go through the editor action as one
 * multipart form; the panel groups the result by kind and every card can be
 * hidden from or shown to the client and deleted. The browser only ever sees
 * the preview URL, never the storage key.
 */

export type EditorPhoto = {
  id: string;
  kind: PhotoKind;
  kindLabel: string;
  clientVisible: boolean;
  sizeBytes: number;
  sectionId: string | null;
  itemId: string | null;
  createdAtLabel: string;
  previewUrl: string;
};

export type PhotoTargetSection = {
  id: string;
  title: string;
  items: ReadonlyArray<{ id: string; name: string }>;
};

type UploadResult = { ok?: string; error?: string };

function PhotoCard({
  photo,
  action,
  allowed,
}: {
  photo: EditorPhoto;
  action: string;
  allowed: boolean;
}) {
  const visibility = useFetcher();
  const deletion = useFetcher();

  return (
    <Paper
      withBorder
      p="xs"
      radius="md"
      data-testid="photo-card"
      data-visible={photo.clientVisible ? "1" : "0"}
    >
      <Stack gap="xs">
        <Image
          src={photo.previewUrl}
          alt={photo.kindLabel}
          radius="sm"
          h={120}
          w="100%"
          fit="cover"
        />
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Text size="xs" c="dimmed">
            {photo.createdAtLabel}
          </Text>
          <Text size="xs" c="dimmed">
            {photo.clientVisible ? "Видно клиенту" : "Скрыто от клиента"}
          </Text>
        </Group>
        {allowed ? (
          <Group gap="xs" wrap="wrap">
            <visibility.Form method="post" action={action}>
              <input type="hidden" name="intent" value="set-photo-visibility" />
              <input type="hidden" name="photoId" value={photo.id} />
              <input
                type="hidden"
                name="visible"
                value={photo.clientVisible ? "0" : "1"}
              />
              <Button
                type="submit"
                size="compact-xs"
                variant="default"
                loading={visibility.state !== "idle"}
                data-testid="photo-toggle"
                style={{ minHeight: 44 }}
              >
                {photo.clientVisible ? "Скрыть от клиента" : "Показать клиенту"}
              </Button>
            </visibility.Form>
            <deletion.Form method="post" action={action}>
              <input type="hidden" name="intent" value="delete-photo" />
              <input type="hidden" name="photoId" value={photo.id} />
              <Button
                type="submit"
                size="compact-xs"
                color="red"
                variant="subtle"
                loading={deletion.state !== "idle"}
                data-testid="photo-delete"
                style={{ minHeight: 44 }}
              >
                Удалить
              </Button>
            </deletion.Form>
          </Group>
        ) : null}
      </Stack>
    </Paper>
  );
}

export function EstimatePhotosPanel({
  action,
  allowed,
  photos,
  sections,
}: {
  action: string;
  /** False on a plan without the photo report; uploaded photos stay visible. */
  allowed: boolean;
  photos: readonly EditorPhoto[];
  sections: readonly PhotoTargetSection[];
}) {
  const uploader = useFetcher<UploadResult>();
  const targetOptions = [
    { value: "estimate", label: "Вся смета" },
    ...sections.flatMap((section) => [
      { value: "section:" + section.id, label: "Раздел: " + section.title },
      ...section.items.map((item) => ({
        value: "item:" + item.id,
        label: "Позиция: " + item.name,
      })),
    ]),
  ];
  const groups = PHOTO_KIND_ORDER.map((kind) => ({
    kind,
    label: photoKindLabel(kind),
    photos: photos.filter((photo) => photo.kind === kind),
  })).filter((group) => group.photos.length > 0);

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Фотоотчёт
          </Title>
          <Text size="sm" c="dimmed">
            Фото «до», «после» и скрытых работ. Скрытые от клиента фотографии
            видите только вы.
          </Text>
        </Stack>

        {allowed ? null : <PlanFeatureNotice feature="photos" />}

        {allowed ? (
          <uploader.Form
            method="post"
            action={action}
            encType="multipart/form-data"
            data-testid="photo-upload"
          >
            <Stack gap="sm">
              <input type="hidden" name="intent" value="upload-photo" />
              <FileInput
                name="file"
                label="Фото"
                placeholder="JPEG, PNG или WEBP до 8 МБ"
                accept="image/jpeg,image/png,image/webp"
                // The input root is the button the audit measures at 360 px.
                styles={{ input: { minHeight: 44 } }}
                required
              />
              <Group align="flex-end" gap="sm" wrap="wrap">
                <Select
                  name="kind"
                  label="Тип фото"
                  defaultValue="before"
                  data={PHOTO_KINDS.map((kind) => ({
                    value: kind,
                    label: photoKindLabel(kind),
                  }))}
                  allowDeselect={false}
                  style={{ flex: 1, minWidth: 180 }}
                />
                <Select
                  name="target"
                  label="Куда прикрепить"
                  defaultValue="estimate"
                  data={targetOptions}
                  allowDeselect={false}
                  style={{ flex: 2, minWidth: 220 }}
                />
              </Group>
              {/* A switch keeps the label but stays out of the item-level
                "Видно клиенту" checkbox role query. */}
              <Switch
                name="clientVisible"
                value="1"
                defaultChecked
                label="Видно клиенту"
              />
              {uploader.data?.error ? (
                <Text size="sm" c="red">
                  {uploader.data.error}
                </Text>
              ) : null}
              <Button
                type="submit"
                loading={uploader.state !== "idle"}
                style={{ minHeight: 44, alignSelf: "flex-start" }}
              >
                Загрузить фото
              </Button>
            </Stack>
          </uploader.Form>
        ) : null}

        {groups.length === 0 ? (
          <Text size="sm" c="dimmed">
            Фотографий пока нет.
          </Text>
        ) : (
          groups.map((group) => (
            <Stack gap="xs" key={group.kind}>
              <Text fw={600} size="sm">
                {group.label}
              </Text>
              <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
                {group.photos.map((photo) => (
                  <PhotoCard
                    key={photo.id}
                    photo={photo}
                    action={action}
                    allowed={allowed}
                  />
                ))}
              </SimpleGrid>
            </Stack>
          ))
        )}
      </Stack>
    </Paper>
  );
}
