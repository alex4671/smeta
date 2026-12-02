import { Button, Group, Paper, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";

/**
 * The phone-only bottom bar: total, share action and the PDF download.
 *
 * The markup exists only on a narrow viewport. Rendering it on desktop and
 * hiding it with CSS would leave a second "Итого" in the DOM, which makes
 * every plain text assertion see two totals.
 */
export function StickyEstimateSummary({
  totalLabel,
  pdfHref,
  saving,
}: {
  totalLabel: string;
  pdfHref: string;
  saving: boolean;
}) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 47.99em)");
    const update = () => setShow(query.matches);

    update();
    query.addEventListener("change", update);

    return () => query.removeEventListener("change", update);
  }, []);

  if (!show) return null;

  return (
    <Paper
      component="aside"
      className="estimate-sticky-summary"
      withBorder
      p="sm"
      aria-label="Итог сметы"
    >
      <Group justify="space-between" gap="sm" wrap="nowrap">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text size="xs" c="dimmed">
            Итого
          </Text>
          <Text fw={700} size="lg" style={{ overflowWrap: "anywhere" }}>
            {totalLabel}
          </Text>
        </Stack>
        <Group gap="xs" wrap="nowrap">
          <Button
            component="a"
            href="#share-link"
            variant="default"
            style={{ minHeight: 44 }}
          >
            Отправить
          </Button>
          <Button
            component="a"
            href={pdfHref}
            aria-disabled={saving || undefined}
            tabIndex={saving ? -1 : undefined}
            onClick={(event) => {
              if (saving) event.preventDefault();
            }}
            style={{ minHeight: 44 }}
          >
            PDF
          </Button>
        </Group>
      </Group>
    </Paper>
  );
}
