import { Button, Stack, Text, type ButtonProps } from "@mantine/core";
import { Form } from "react-router";

import type { BillingCancellationNotice } from "../lib/billing/billing-view.server";
import type { SubmissionPhase } from "../lib/utils/forms";

/**
 * The cancellation notice shared by the account and billing pages: the access
 * end and, when the view allows it, the resume control.
 */
export function CancellationPanel({
  notice,
  canResume,
  resumeTerms,
  resumeVariant,
  submission,
}: {
  notice: BillingCancellationNotice;
  canResume: boolean;
  resumeTerms: string;
  resumeVariant?: ButtonProps["variant"];
  submission: (intent: string) => SubmissionPhase;
}) {
  if (!notice.cancelling) return null;

  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        {notice.accessEnd
          ? "Доступ действует до " + notice.accessEnd + ". "
          : ""}
        Подписка не продлится.
      </Text>

      {canResume ? (
        <Form method="post">
          <input type="hidden" name="intent" value="resume-subscription" />
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {resumeTerms}
            </Text>
            <Button
              type="submit"
              variant={resumeVariant}
              w="fit-content"
              loading={submission("resume-subscription").phase === "submitting"}
            >
              Возобновить подписку
            </Button>
          </Stack>
        </Form>
      ) : null}
    </Stack>
  );
}
