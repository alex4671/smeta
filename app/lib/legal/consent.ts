/** The signup consent is a legal act, not a default: only an explicit "yes" passes. */
export const SIGNUP_CONSENT_FIELD = "consent";

export const SIGNUP_CONSENT_ERROR =
  "Подтвердите согласие с офертой, политикой конфиденциальности и обработкой персональных данных.";

export function signupConsentError(formData: FormData): string | null {
  return formData.get(SIGNUP_CONSENT_FIELD) === "yes"
    ? null
    : SIGNUP_CONSENT_ERROR;
}

/** Checkout has always accepted the HTML checkbox's "on" as well as "yes". */
export function checkoutConsentGiven(formData: FormData): boolean {
  const value = formData.get(SIGNUP_CONSENT_FIELD);

  return typeof value === "string" && ["yes", "on"].includes(value);
}
