/**
 * Yandex OAuth credentials. One Yandex app belongs to one origin, so the
 * localhost app's values live in the developer's env file and the production
 * app's values live in the host's environment. Neither value is public.
 */
export type YandexCredentials = {
  clientId: string;
  clientSecret: string;
};

export type YandexConfig = {
  credentials: YandexCredentials | null;
  /** Exactly one of the pair is set, which is almost always a typo. */
  halfConfigured: boolean;
};

export function readYandexConfig(
  env: NodeJS.ProcessEnv = process.env,
): YandexConfig {
  const clientId = env.YANDEX_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.YANDEX_CLIENT_SECRET?.trim() ?? "";

  return {
    credentials: clientId && clientSecret ? { clientId, clientSecret } : null,
    halfConfigured: Boolean(clientId) !== Boolean(clientSecret),
  };
}

const config = readYandexConfig();

/** Null when the deployment has not configured Yandex sign-in. */
export const yandexCredentials = config.credentials;
export const isYandexEnabled = config.credentials !== null;
export const isYandexHalfConfigured = config.halfConfigured;
