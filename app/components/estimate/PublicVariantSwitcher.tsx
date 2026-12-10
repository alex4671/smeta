import {
  Alert,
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

import type { BudgetVariant } from "../../lib/estimates/variants";
import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";

export type PublicVariantOption = {
  key: BudgetVariant;
  label: string;
  active: boolean;
  totalLabel: string;
};

type PublicVariantSwitcherProps = {
  action: string;
  locale: Locale;
  variants: readonly PublicVariantOption[];
  /** True after approval: the approved sum stays put. */
  locked: boolean;
};

type VariantActionData = { ok?: string; error?: string };

/**
 * One link, three offers. The customer picks the offer they want and the
 * server stores it on the estimate, so the owner sees the same choice on the
 * next load. The switcher is a form, not a client-side filter: the saved
 * choice is the document, including the approval evidence.
 */
export function PublicVariantSwitcher({
  action,
  locale,
  variants,
  locked,
}: PublicVariantSwitcherProps) {
  const fetcher = useFetcher<VariantActionData>();
  const busy = fetcher.state !== "idle";
  return (
    <Paper withBorder p="md" radius="md" id="variant">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            {t(locale, "variant.title")}
          </Title>
          <Text size="sm" c="dimmed">
            {t(locale, "variant.hint")}
          </Text>
        </Stack>

        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          {variants.map((variant) => (
            <fetcher.Form
              key={variant.key}
              method="post"
              action={action}
              data-testid={"public-variant-form-" + variant.key}
            >
              <input type="hidden" name="intent" value="select-variant" />
              <input type="hidden" name="variant" value={variant.key} />
              <Button
                type="submit"
                variant={variant.active ? "filled" : "default"}
                disabled={locked || busy}
                aria-pressed={variant.active}
                data-testid={"public-variant-" + variant.key}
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
                      <Badge size="xs" variant="light" color="green">
                        {t(locale, "variant.selected")}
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
          <Text size="sm" c="dimmed" data-testid="public-variant-locked">
            {t(locale, "variant.locked")}
          </Text>
        ) : null}

        {fetcher.data?.error ? (
          <Alert color="red" title={t(locale, "variant.failed")}>
            {fetcher.data.error}
          </Alert>
        ) : null}
      </Stack>
    </Paper>
  );
}
