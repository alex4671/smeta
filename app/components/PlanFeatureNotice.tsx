import { Alert, Button, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import {
  FEATURE_GATE_COPY,
  type GatedFeature,
} from "../lib/billing/feature-copy";

/**
 * One paid capability the current plan does not include. The server is the
 * authority: this notice only explains the refusal and points at the plan
 * that lifts it, so a stale client or a hand-written POST still gets a 402.
 */
export function PlanFeatureNotice({ feature }: { feature: GatedFeature }) {
  const copy = FEATURE_GATE_COPY[feature];

  return (
    <Alert
      color="blue"
      variant="light"
      title={copy.title}
      data-testid={"plan-gate-" + feature}
    >
      <Stack gap="sm">
        <Text size="sm">{copy.hint}</Text>
        <Button
          component={Link}
          to="/billing"
          variant="light"
          style={{ alignSelf: "flex-start", minHeight: 44 }}
        >
          Посмотреть тарифы
        </Button>
      </Stack>
    </Alert>
  );
}
