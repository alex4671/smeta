import { Badge } from "@mantine/core";

import {
  estimateStatusLabel,
  type EstimateStatus,
} from "../../lib/estimates/status";

/** One badge colour per phase, so a list and a card read with one glance. */
export function estimateStatusColor(status: EstimateStatus): string {
  switch (status) {
    case "draft":
      return "gray";
    case "sent":
      return "blue";
    case "viewed":
      return "cyan";
    case "approved":
      return "green";
    case "in_progress":
      return "indigo";
    case "completed":
      return "teal";
    case "rejected":
      return "red";
    case "archived":
      return "gray";
  }
}

export function EstimateStatusBadge({ status }: { status: EstimateStatus }) {
  return (
    <Badge color={estimateStatusColor(status)} variant="light" size="sm">
      {estimateStatusLabel(status)}
    </Badge>
  );
}
