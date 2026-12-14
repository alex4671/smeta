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
import IconClock from "@tabler/icons-react/icons/IconClock";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconHistory from "@tabler/icons-react/icons/IconHistory";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import { useState } from "react";
import { useFetcher } from "react-router";

import type {
  EditorActionData,
  EditorRevision,
} from "../../lib/estimates/editor-types";
import {
  REVISION_FIELD_LABELS,
  revisionFieldValue,
  revisionLineTotalMinor,
  type EstimateRevisionComparison,
  type RevisionLineChange,
} from "../../lib/estimates/revisions";
import { formatRub } from "../../lib/utils/money";
import { Notification } from "../Notification";

type EstimateVersionsPanelProps = {
  action: string;
  revisions: EditorRevision[];
  /** True while an editor autosave is in flight; a snapshot must wait for it. */
  saving: boolean;
};

function signedRub(value: number): string {
  if (value === 0) return formatRub(0);

  return (value > 0 ? "+" : "−") + formatRub(Math.abs(value));
}

function statusLabel(status: RevisionLineChange["status"]): string {
  if (status === "added") return "Добавлена";
  if (status === "removed") return "Удалена";
  return "Изменена";
}

function statusColor(status: RevisionLineChange["status"]): string {
  if (status === "added") return "green";
  if (status === "removed") return "red";
  return "blue";
}

function lineDetail(line: RevisionLineChange): string {
  const item = line.after?.item ?? line.before?.item;

  if (!item) return "";

  const total = revisionLineTotalMinor(item);

  return `${item.quantityMilli / 1_000} ${item.unit} × ${formatRub(
    item.unitPriceMinor,
  )} = ${formatRub(total)}`;
}

function ComparisonLine({ line }: { line: RevisionLineChange }) {
  return (
    <Paper withBorder p="sm" radius="sm">
      <Stack gap={4}>
        <Group justify="space-between" align="flex-start" wrap="wrap" gap={4}>
          <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            {line.sectionTitle}
          </Text>
          <Badge color={statusColor(line.status)} variant="light" size="sm">
            {statusLabel(line.status)}
          </Badge>
        </Group>
        <Text
          size="sm"
          fw={500}
          td={line.status === "removed" ? "line-through" : undefined}
          style={{ overflowWrap: "anywhere" }}
        >
          {line.name}
        </Text>

        {line.status === "changed" && line.before && line.after ? (
          <Stack gap={2}>
            {line.fields.map((field) => (
              <Text
                key={field}
                size="xs"
                c="dimmed"
                style={{ overflowWrap: "anywhere" }}
              >
                {REVISION_FIELD_LABELS[field]}:{" "}
                {revisionFieldValue(field, line.before!)} →{" "}
                {revisionFieldValue(field, line.after!)}
              </Text>
            ))}
          </Stack>
        ) : (
          <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            {lineDetail(line)}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

function ComparisonView({
  comparison,
}: {
  comparison: EstimateRevisionComparison;
}) {
  const { totals } = comparison;
  const totalDelta = totals.delta.totalMinor;
  const hasLines = comparison.lines.length > 0;

  return (
    <Stack gap="sm" data-testid="revision-comparison">
      <Paper
        withBorder
        p="sm"
        radius="sm"
        bg="var(--mantine-color-default-hover)"
      >
        <Stack gap={4}>
          <Group justify="space-between" gap="md" wrap="wrap">
            <Text size="sm" c="dimmed">
              Итого по смете
            </Text>
            <Text size="sm" fw={600}>
              {formatRub(totals.before.totalMinor)} →{" "}
              {formatRub(totals.after.totalMinor)}{" "}
              <Text
                span
                c={
                  totalDelta === 0 ? "dimmed" : totalDelta > 0 ? "green" : "red"
                }
                fw={700}
              >
                ({signedRub(totalDelta)})
              </Text>
            </Text>
          </Group>
          <Group justify="space-between" gap="md" wrap="wrap">
            <Text size="xs" c="dimmed">
              Себестоимость
            </Text>
            <Text size="xs">
              {formatRub(totals.before.costMinor)} →{" "}
              {formatRub(totals.after.costMinor)} (
              {signedRub(totals.delta.costMinor)})
            </Text>
          </Group>
          <Group justify="space-between" gap="md" wrap="wrap">
            <Text size="xs" c="dimmed">
              Маржа
            </Text>
            <Text size="xs">
              {formatRub(totals.before.marginMinor)} →{" "}
              {formatRub(totals.after.marginMinor)} (
              {signedRub(totals.delta.marginMinor)})
            </Text>
          </Group>
        </Stack>
      </Paper>

      <Text size="sm" c="dimmed">
        {hasLines
          ? `Добавлено: ${comparison.addedCount}, удалено: ${comparison.removedCount}, изменено: ${comparison.changedCount}.`
          : "Строки не изменились, отличается только итог."}
      </Text>

      {hasLines ? (
        <Stack gap="xs">
          {comparison.lines.map((line) => (
            <ComparisonLine key={line.key} line={line} />
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

/** The newest revision, compared with the newest distinct one before it. */
function defaultSelection(revisions: EditorRevision[]): {
  fromId: string;
  toId: string;
} {
  const toId = revisions[0]?.id ?? "";
  const fromId = revisions.find((revision) => revision.id !== toId)?.id ?? toId;

  return { fromId, toId };
}

/**
 * The editor's version history: save a named snapshot, compare any two and
 * restore one. Restore is confirmed because it replaces the whole live
 * document; the server keeps both the current state and the chosen version.
 */
export function EstimateVersionsPanel({
  action,
  revisions,
  saving,
}: EstimateVersionsPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const [label, setLabel] = useState("");
  const [fromId, setFromId] = useState(
    () => defaultSelection(revisions).fromId,
  );
  const [toId, setToId] = useState(() => defaultSelection(revisions).toId);
  const [syncedRevisionKey, setSyncedRevisionKey] = useState(
    revisions.map((revision) => revision.id).join("|"),
  );
  const [restoring, setRestoring] = useState<EditorRevision | null>(null);
  const result = fetcher.data;
  const intent = fetcher.formData?.get("intent");
  const busy = fetcher.state !== "idle";
  const savingVersion = busy && intent === "save-revision";
  const restoringVersion = busy && intent === "restore-revision";
  const comparing = busy && intent === "compare-revisions";
  const revisionKey = revisions.map((revision) => revision.id).join("|");

  // The panel can mount with no or one version and receive more later (or
  // lose one). Keep explicit picks while they still form a distinct pair;
  // otherwise fall back to the two most recent distinct versions.
  if (syncedRevisionKey !== revisionKey) {
    setSyncedRevisionKey(revisionKey);
    const availableIds = new Set(revisions.map((revision) => revision.id));

    const keepsDistinctPick =
      availableIds.has(fromId) && availableIds.has(toId) && fromId !== toId;

    if (!keepsDistinctPick) {
      const next = defaultSelection(revisions);

      setFromId(next.fromId);
      setToId(next.toId);
    }
  }

  const compareDisabled = revisions.length < 2 || fromId === toId || busy;
  const options = revisions.map((revision) => ({
    value: revision.id,
    label: [`Версия ${revision.number}`, revision.note, revision.createdAtLabel]
      .filter((part) => part.length > 0)
      .join(" · "),
  }));

  return (
    <Paper withBorder p="md" radius="md" id="estimate-versions">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Версии сметы
          </Title>
          <Text size="sm" c="dimmed">
            Версия — неизменяемый снимок сметы. Сравните две версии или
            восстановите старую: текущее состояние сохранится как новая версия.
          </Text>
        </Stack>

        {result?.error ? (
          <Notification
            type="error"
            title="Версии не изменены"
            message={result.error}
            resetKey={result}
          />
        ) : null}
        {result?.ok ? (
          <Notification type="success" message={result.ok} resetKey={result} />
        ) : null}

        <form
          method="post"
          action={action}
          onSubmit={(event) => {
            event.preventDefault();
            fetcher.submit(event.currentTarget, { method: "post" });
          }}
        >
          <input type="hidden" name="intent" value="save-revision" />
          <Group align="flex-end" gap="sm" wrap="wrap">
            <TextInput
              label="Название версии"
              name="label"
              value={label}
              onChange={(event) => setLabel(event.currentTarget.value)}
              placeholder="Например, до отправки"
              maxLength={200}
              disabled={busy || saving}
              style={{ flex: 1, minWidth: 220 }}
            />
            <Button
              type="submit"
              loading={savingVersion}
              disabled={busy || saving}
              leftSection={<IconPlus size={18} stroke={2} />}
            >
              Сохранить версию
            </Button>
          </Group>
          {saving ? (
            <Text size="xs" c="dimmed" mt={4}>
              Дождитесь сохранения изменений, затем сохраните версию.
            </Text>
          ) : null}
        </form>

        {revisions.length === 0 ? (
          <Text size="sm" c="dimmed">
            Версий пока нет. Сохраните первую версию перед отправкой сметы.
          </Text>
        ) : (
          <Stack gap="xs">
            {revisions.map((revision) => (
              <Paper key={revision.id} withBorder p="sm" radius="sm">
                <Group
                  justify="space-between"
                  align="flex-start"
                  gap="sm"
                  wrap="wrap"
                >
                  <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600}>Версия {revision.number}</Text>
                      {revision.kind === "restore" ? (
                        <Badge color="blue" variant="light" size="sm">
                          Восстановление
                        </Badge>
                      ) : null}
                    </Group>
                    {revision.note ? (
                      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                        {revision.note}
                      </Text>
                    ) : null}
                    <Text
                      size="xs"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      <IconClock
                        size={14}
                        stroke={2}
                        style={{ verticalAlign: "text-bottom", marginRight: 4 }}
                      />
                      {revision.createdAtLabel}
                      {revision.authorName ? ` · ${revision.authorName}` : null}
                      {" · "}
                      {revision.totalLabel}
                    </Text>
                  </Stack>
                  <Group gap={4} wrap="wrap">
                    <Button
                      component="a"
                      href={`${action}/pdf?revision=${revision.id}`}
                      variant="subtle"
                      size="sm"
                      leftSection={<IconDownload size={16} stroke={2} />}
                    >
                      PDF версии
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={busy || saving}
                      leftSection={<IconHistory size={16} stroke={2} />}
                      onClick={() => setRestoring(revision)}
                    >
                      Восстановить
                    </Button>
                  </Group>
                </Group>
              </Paper>
            ))}
          </Stack>
        )}

        {revisions.length >= 2 ? (
          <Stack gap="sm">
            <Title order={3} size="h6">
              Сравнить версии
            </Title>
            <Group align="flex-end" gap="sm" wrap="wrap">
              <NativeSelect
                label="Версия до"
                value={fromId}
                onChange={(event) => setFromId(event.currentTarget.value)}
                data={options}
                disabled={busy}
                style={{ flex: 1, minWidth: 200 }}
              />
              <NativeSelect
                label="Версия после"
                value={toId}
                onChange={(event) => setToId(event.currentTarget.value)}
                data={options}
                disabled={busy}
                style={{ flex: 1, minWidth: 200 }}
              />
              <Button
                type="button"
                variant="default"
                loading={comparing}
                disabled={compareDisabled}
                onClick={() => {
                  const formData = new FormData();
                  formData.set("intent", "compare-revisions");
                  formData.set("fromRevisionId", fromId);
                  formData.set("toRevisionId", toId);
                  fetcher.submit(formData, { method: "post" });
                }}
              >
                Сравнить
              </Button>
            </Group>
            {fromId === toId ? (
              <Text size="xs" c="dimmed">
                Выберите две разные версии.
              </Text>
            ) : null}
          </Stack>
        ) : null}

        {result?.comparison ? (
          <ComparisonView comparison={result.comparison} />
        ) : null}
      </Stack>

      <Modal
        opened={restoring !== null}
        onClose={() => setRestoring(null)}
        title="Восстановить версию?"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {restoring
              ? `Смета вернётся к версии ${restoring.number}. Текущее состояние не потеряется: оно станет новой версией истории.`
              : null}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button
              type="button"
              variant="default"
              onClick={() => setRestoring(null)}
            >
              Отмена
            </Button>
            <form
              method="post"
              action={action}
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                setRestoring(null);
                fetcher.submit(form, { method: "post" });
              }}
            >
              <input type="hidden" name="intent" value="restore-revision" />
              <input
                type="hidden"
                name="revisionId"
                value={restoring?.id ?? ""}
              />
              <Button type="submit" loading={restoringVersion}>
                Восстановить
              </Button>
            </form>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
