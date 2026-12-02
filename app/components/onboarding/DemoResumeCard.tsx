import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useEffect, useSyncExternalStore } from "react";
import { useFetcher, useNavigate } from "react-router";

import { serializeDemoDraft, type DemoDraft } from "../../lib/demo/draft";
import {
  clearDemoDraft,
  getDemoDraftServerSnapshot,
  getDemoDraftSnapshot,
  subscribeDemoDraft,
} from "../../lib/demo/storage";
import { computeEstimateDocument } from "../../lib/estimates/totals";
import { formatRub } from "../../lib/utils/money";

type ResumeActionData =
  | { ok: true; estimateId: string }
  | { ok: false; error: string };

function draftTotal(draft: DemoDraft): number {
  return computeEstimateDocument(
    draft.sections.map((section) => ({
      items: section.items.map((item) => ({
        quantityMilli: item.quantityMilli,
        unitPriceMinor: item.unitPriceMinor,
      })),
    })),
  ).totalMinor;
}

/**
 * The other half of the demo handoff: after sign-up the payload is still in
 * this browser, so the first visit to the dashboard offers to turn it into a
 * real estimate. Nothing is created until the visitor presses the button.
 */
export function DemoResumeCard() {
  const draft = useSyncExternalStore(
    subscribeDemoDraft,
    getDemoDraftSnapshot,
    getDemoDraftServerSnapshot,
  );
  const fetcher = useFetcher<ResumeActionData>();
  const navigate = useNavigate();

  useEffect(() => {
    if (fetcher.data?.ok) {
      clearDemoDraft();
      void navigate("/estimates/" + fetcher.data.estimateId);
    }
  }, [fetcher.data, navigate]);

  if (!draft) return null;

  let totalLabel: string;

  try {
    totalLabel = formatRub(draftTotal(draft));
  } catch {
    totalLabel = "Сумма слишком большая";
  }

  const saving = fetcher.state !== "idle";

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="md">
        <Group justify="space-between" gap="sm" wrap="wrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Title order={2} size="h5">
              Ваша демо-смета
            </Title>
            <Text size="sm" c="dimmed">
              Она сохранена в этом браузере. Создайте из неё настоящую смету —
              вводить заново не нужно.
            </Text>
          </Stack>
          <Badge variant="light" color="gray">
            {totalLabel}
          </Badge>
        </Group>

        <Text fw={600} style={{ overflowWrap: "anywhere" }}>
          {draft.title}
        </Text>

        {fetcher.data && !fetcher.data.ok ? (
          <Alert color="red" variant="light">
            {fetcher.data.error}
          </Alert>
        ) : null}

        <Group gap="sm" wrap="wrap">
          <fetcher.Form method="post" action="/demo">
            <input type="hidden" name="intent" value="save-demo" />
            <input
              type="hidden"
              name="payload"
              value={serializeDemoDraft(draft)}
            />
            <Button type="submit" loading={saving} style={{ minHeight: 44 }}>
              Создать смету из демо
            </Button>
          </fetcher.Form>

          <Button
            variant="subtle"
            onClick={() => clearDemoDraft()}
            style={{ minHeight: 44 }}
          >
            Удалить демо
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
