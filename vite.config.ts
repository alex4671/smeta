import reactCompiler from "@acusti/vite-plugin-react-compiler";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig, type Plugin } from "vite";

/**
 * Directories and file patterns the dev server must never serve. The database
 * and its WAL/SHM sidecars contain sessions, password hashes and API-key
 * hashes; .env files hold provider secrets. Production serves only the build
 * directory, so this guard exists for the dev server alone.
 */
const SENSITIVE_DEV_PATH = [/\.db(?:-(?:wal|shm))?$/i, /(?:^|\/)\.env[^/]*$/i];

function isSensitiveDevPath(pathname: string): boolean {
  const segments = pathname
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());

  return (
    segments.includes("data") ||
    segments.includes("drizzle") ||
    segments.some((segment) => segment.startsWith(".env")) ||
    SENSITIVE_DEV_PATH.some((pattern) => pattern.test(pathname))
  );
}

function decodePathnameSafe(raw: string): string | null {
  try {
    return decodeURIComponent(raw.split("?")[0] || "/");
  } catch {
    return null;
  }
}

/**
 * Deny the dev server sensitive paths before Vite static middleware can
 * answer. Returning 404 (rather than the 403 from server.fs.deny) keeps the
 * response indistinguishable from any other missing file.
 */
function denySensitiveDevPaths(): Plugin {
  return {
    name: "deny-sensitive-dev-paths",
    // The dev server only: a production build must be unaffected.
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const decoded = decodePathnameSafe(req.url ?? "/");

        if (decoded !== null && isSensitiveDevPath(decoded)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end("Not found");
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [denySensitiveDevPaths(), reactRouter(), reactCompiler()],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    // Defence in depth for paths that reach the dev server as /@fs/ or a
    // module import instead of a bare URL. The middleware above is what makes
    // an ordinary /data/... request a 404.
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/*.db",
        "**/*.db-wal",
        "**/*.db-shm",
      ],
    },
  },
  // Keep Node-only packages out of the SSR bundle. Forcing noExternal would
  // inline CommonJS packages such as react into the dev module runner, where
  // `module` is not defined. Vite externalises node_modules for SSR by default.
  ssr: {
    external: ["better-sqlite3", "fontkit", "pdfkit", "unicode-properties"],
  },
});
