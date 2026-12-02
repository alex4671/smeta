import { createContext } from "react-router";

/**
 * Carries one request's CSP nonce from the root middleware to the root loader.
 * The loader exposes it to the layout, where Mantine's inline colour-scheme
 * script needs the same nonce React Router already puts on its own scripts.
 */
export const nonceContext = createContext<string | null>(null);

/**
 * 144 bits, base64 encoded. Web Crypto is available in Node and the browser;
 * the middleware that calls this is server-only anyway.
 */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes));
}
