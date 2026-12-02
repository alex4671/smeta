/**
 * The one password rule set shared by sign-up, password reset and the account
 * page. Better Auth enforces the same bounds on its side; this is the message
 * the visitor reads, kept next to the check that produces it.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export function passwordIssue(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Используйте не менее ${PASSWORD_MIN_LENGTH} символов.`;
  }

  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Используйте не более ${PASSWORD_MAX_LENGTH} символов.`;
  }

  return null;
}
