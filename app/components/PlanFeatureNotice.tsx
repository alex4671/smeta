import { Badge, Button, Paper, Stack, Text } from "@mantine/core";
import IconChevronRight from "@tabler/icons-react/icons/IconChevronRight";
import { Link } from "react-router";

import {
  FEATURE_GATE_COPY,
  type GatedFeature,
} from "../lib/billing/feature-copy";
import "./plan-gate.css";

/**
 * One paid capability the current plan does not include. It is a disclosure,
 * not a banner: collapsed it is a single line, so several gates on one page no
 * longer push the editor below the fold. The server stays the authority — this
 * notice only explains a refusal and points at the plan that lifts it.
 */
export function PlanFeatureNotice({ feature }: { feature: GatedFeature }) {
  const copy = FEATURE_GATE_COPY[feature];

  return (
    <Paper withBorder radius="md" data-testid={"plan-gate-" + feature}>
      <details className="plan-gate">
        <summary className="plan-gate-summary">
          <IconChevronRight
            size={16}
            stroke={2}
            className="plan-gate-chevron"
          />
          <Text size="sm" fw={600} className="plan-gate-title">
            {copy.title}
          </Text>
          <Badge size="sm" variant="light" color="blue">
            Тариф
          </Badge>
        </summary>
        <Stack gap="sm" p="sm">
          <Text size="sm">{copy.hint}</Text>
          <Button
            component={Link}
            to="/billing"
            variant="light"
            size="xs"
            style={{ alignSelf: "flex-start" }}
          >
            Посмотреть тарифы
          </Button>
        </Stack>
      </details>
    </Paper>
  );
}
