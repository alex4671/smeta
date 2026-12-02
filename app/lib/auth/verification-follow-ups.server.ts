import { eq } from "drizzle-orm";

import { db } from "../db/db.server";
import * as schema from "../db/schema";
import { sendEmailChangedEmail, sendWelcomeEmail } from "./email-events.server";
import type { EmailVerificationRequest } from "./verification-token.server";

async function findUser(userId: string | null) {
  if (!userId) return null;

  const [user] = await db
    .select({
      id: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
    })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);

  return user ?? null;
}

/**
 * The messages that follow a confirmed address.
 *
 * A new account gets its welcome here rather than at sign-up: before
 * verification the account cannot be used, so "your account is ready" was
 * simply untrue. A changed address notifies the *old* inbox, which is the one
 * signal a visitor has if the change was not theirs.
 *
 * Never throws. The address is already confirmed by the time this runs, so a
 * mail provider failure must not turn the confirmation page into an error.
 */
export async function sendVerificationFollowUps(
  request: EmailVerificationRequest | null,
): Promise<void> {
  if (!request) return;

  try {
    const user = await findUser(request.userId);

    if (request.kind === "change-email") {
      await sendEmailChangedEmail({
        userId: request.userId,
        name: user?.name,
        previousEmail: request.previousEmail,
        newEmail: request.newEmail,
      });
      return;
    }

    if (user) await sendWelcomeEmail(user);
  } catch (error) {
    console.error("Verification follow-up email failed", error);
  }
}
