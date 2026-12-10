import {
  Badge,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import type { BudgetVariant } from "../../lib/estimates/variants";
import { Notification } from "../Notification";

export type BudgetVariantOption = {
  key: BudgetVariant;
  label: string;
  active: boolean;
  totalLabel: string;
};

type BudgetVariantPanelProps = {
  action: string;
  variants: readonly BudgetVariantOption[];
  /** True after approval: the sum is evidence and the offer is frozen. */
  locked: boolean;
};

/**
 * The three offers over one set of works. Every option shows its own total,
 * computed on the server from the same lines; one click writes the active
 * variant and the loader re-renders the document. The panel never copies the
 * estimate, so switching cannot lose a line.
 */
export function BudgetVariantPanel({
  action,
  variants,
  locked,
}: BudgetVariantPanelProps) {
  const fetcher = useFetcher<EditorActionData>();
  const busy = fetcher.state !== "idle";

  return (
    <Paper withBorder p="md" radius="md" data-testid="budget-variants">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Вариант бюджета
          </Title>
          <Text size="sm" c="dimmed">
            Работы общие для всех вариантов. Вариант меняет только материалы и
            свободные строки, у которых выбрана группа.
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {variants.map((variant) => (
            <fetcher.Form
              key={variant.key}
              method="post"
              action={action}
              data-testid={"variant-form-" + variant.key}
            >
              <input type="hidden" name="intent" value="set-variant" />
              <input type="hidden" name="variant" value={variant.key} />
              <Button
                type="submit"
                variant={variant.active ? "filled" : "default"}
                disabled={locked || busy}
                aria-pressed={variant.active}
                data-testid={"variant-" + variant.key}
                styles={{
                  root: {
                    minHeight: 64,
                    width: "100%",
                    paddingInline: 12,
                    // A locked variant stays fully readable: disabled opacity
                    // on a filled button mixed the label into the background.
                    opacity: 1,
                  },
                  label: { whiteSpace: "normal" },
                }}
              >
                <Stack gap={2} align="center">
                  <Group gap={6} justify="center" wrap="wrap">
                    <Text
                      size="sm"
                      fw={600}
                      inherit
                      style={variant.active ? { color: "#fff" } : undefined}
                    >
                      {variant.label}
                    </Text>
                    {variant.active ? (
                      <Badge size="xs" variant="light" color="gray">
                        Выбран
                      </Badge>
                    ) : null}
                  </Group>
                  <Text
                    size="sm"
                    inherit
                    style={variant.active ? { color: "#fff" } : undefined}
                  >
                    {variant.totalLabel}
                  </Text>
                </Stack>
              </Button>
            </fetcher.Form>
          ))}
        </SimpleGrid>

        {locked ? (
          <Text size="sm" c="dimmed" data-testid="variant-locked">
            Вариант зафиксирован согласованием. Чтобы предложить другой вариант,
            сохраните новую версию и отправьте её заказчику.
          </Text>
        ) : null}

        {fetcher.data?.error ? (
          <Notification
            type="error"
            message={fetcher.data.error}
            resetKey={fetcher.data}
          />
        ) : null}
      </Stack>
    </Paper>
  );
}
