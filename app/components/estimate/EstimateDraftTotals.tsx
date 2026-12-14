import { Badge, Group, Paper, Stack, Text } from "@mantine/core";

import { formatRub } from "../../lib/utils/money";
import { formatPercentBp } from "../../lib/utils/percent";
import { useDraftView } from "./EstimateDrafts";
import { StickyEstimateSummary } from "./StickyEstimateSummary";

/**
 * The running figures in the editor's side panel. It subscribes to the draft
 * state, so it follows a keystroke without the page rendering its sections
 * again.
 */
export function EstimateSidebarTotals({
  showMoney,
  varianceMinor,
}: {
  showMoney: boolean;
  varianceMinor: number;
}) {
  const { totals, adjustment } = useDraftView();
  const marginMinor = totals.totalMinor - totals.costMinor - varianceMinor;
  const marginNegative = marginMinor < 0;

  return (
    <Stack gap={2}>
      <Group justify="space-between" wrap="nowrap" align="baseline">
        <Text size="sm" c="dimmed">
          Итого клиенту
        </Text>
        <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
          {formatRub(totals.totalMinor)}
        </Text>
      </Group>
      {adjustment.kind === "none" ? null : (
        <Group justify="space-between" wrap="nowrap">
          <Text size="xs" c="dimmed">
            {adjustment.kind === "discount" ? "Скидка" : "Наценка"}{" "}
            {formatPercentBp(adjustment.basisPoints)}%
          </Text>
          <Text size="xs" c="dimmed">
            {formatRub(totals.adjustmentMinor)}
          </Text>
        </Group>
      )}
      {showMoney ? (
        <>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" c="dimmed">
              Себестоимость
            </Text>
            <Text size="sm">{formatRub(totals.costMinor)}</Text>
          </Group>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" c={marginNegative ? "red" : "dimmed"}>
              Маржа
            </Text>
            <Text size="sm" fw={600} c={marginNegative ? "red" : undefined}>
              {formatRub(marginMinor)}
            </Text>
          </Group>
        </>
      ) : null}
    </Stack>
  );
}

/**
 * The document totals under the lines. The plan follows the drafts as the
 * user types; the recorded facts only move it by the variance the server
 * already knows. When the save lands, the loader sends the exact plan again,
 * so the two views converge.
 */
export function EstimateDocumentTotals({
  showMoney,
  varianceMinor,
  hasFacts,
}: {
  showMoney: boolean;
  varianceMinor: number;
  hasFacts: boolean;
}) {
  const { totals, adjustment } = useDraftView();
  const factCostMinor = totals.costMinor + varianceMinor;
  const marginMinor = totals.totalMinor - factCostMinor;
  const marginNegative = marginMinor < 0;

  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap="xs">
        {adjustment.kind === "none" ? null : (
          <Group justify="space-between" gap="md" wrap="wrap">
            <Text size="sm" c="dimmed">
              Подытог {formatRub(totals.subtotalMinor)}
            </Text>
            <Text size="sm" c="dimmed">
              {adjustment.kind === "discount" ? "Скидка" : "Наценка"}{" "}
              {formatPercentBp(adjustment.basisPoints)}%{" "}
              {formatRub(totals.adjustmentMinor)}
            </Text>
          </Group>
        )}
        <Group justify="space-between" gap="md" wrap="wrap">
          <Text fw={600}>Итого для клиента</Text>
          <Text
            fw={700}
            size="xl"
            style={{ overflowWrap: "anywhere" }}
            data-testid="estimate-client-total"
          >
            {formatRub(totals.totalMinor)}
          </Text>
        </Group>
        {showMoney ? (
          <>
            <Group justify="space-between" gap="md" wrap="wrap">
              <Text c="dimmed">Себестоимость по плану</Text>
              <Text fw={600} data-testid="estimate-plan-cost">
                {formatRub(totals.costMinor)}
              </Text>
            </Group>
            {hasFacts ? (
              <Group justify="space-between" gap="md" wrap="wrap">
                <Text c="dimmed">Себестоимость с фактом</Text>
                <Text fw={600}>{formatRub(factCostMinor)}</Text>
              </Group>
            ) : null}
            <Group justify="space-between" gap="md" wrap="wrap">
              <Group gap="xs" wrap="wrap">
                <Text c={marginNegative ? "red" : "dimmed"}>Маржа</Text>
                {marginNegative ? (
                  <Badge color="red" variant="light">
                    Отрицательная
                  </Badge>
                ) : null}
              </Group>
              <Text
                fw={600}
                c={marginNegative ? "red" : undefined}
                data-testid="estimate-margin"
              >
                {formatRub(marginMinor)}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">
              Себестоимость и маржа видны только вам. Скрытые от клиента позиции
              входят в себестоимость, но не в итог.
            </Text>
          </>
        ) : null}
      </Stack>
    </Paper>
  );
}

/** The phone-only bar, fed by the same optimistic total as the side panel. */
export function EstimateStickyTotal({
  pdfHref,
  saving,
}: {
  pdfHref: string;
  saving: boolean;
}) {
  const { totals } = useDraftView();

  return (
    <StickyEstimateSummary
      totalLabel={formatRub(totals.totalMinor)}
      pdfHref={pdfHref}
      saving={saving}
    />
  );
}
