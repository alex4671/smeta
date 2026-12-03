import { appLink } from "../auth/urls";
import { sendTemplateEmail } from "../email/send-template.server";
import { formatRuDate } from "../utils/dates";

/**
 * Best-effort delivery of one team invitation through the existing Nightmail
 * pipeline. The team page always shows the link too, so a mailbox that is not
 * configured (or refuses the address) never loses the invitation.
 */
export async function sendTeamInviteEmail(input: {
  to: string;
  ownerName: string;
  roleLabel: string;
  url: string;
  expiresAt: Date;
}): Promise<void> {
  await sendTemplateEmail({
    template: "team-invite",
    to: input.to,
    idempotencyKey: "team-invite:" + input.url,
    props: {
      ownerName: input.ownerName,
      roleLabel: input.roleLabel,
      inviteUrl: appLink(input.url),
      expiresAt: formatRuDate(input.expiresAt),
    },
  });
}
