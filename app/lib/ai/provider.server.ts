import { createDeepSeekProvider } from "./deepseek-provider";
import { createLocalProvider } from "./local-provider";
import type { AiProvider } from "./provider";
import { aiConfig } from "./config.server";

/**
 * The provider for this deployment. A missing key is not an error: the app
 * falls back to the deterministic provider, which is what unit tests and local
 * development run on.
 */
export function aiProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  deps: { fetchImpl?: typeof fetch } = {},
): AiProvider {
  const config = aiConfig(env);

  if (!config.apiKey) return createLocalProvider();

  return createDeepSeekProvider(config, deps);
}
