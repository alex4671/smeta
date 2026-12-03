import { defineConfig } from "vitest/config";

export default defineConfig({
  // Unit tests import modules that use the `@emails/*` alias from tsconfig;
  // Vitest does not read tsconfig paths on its own.
  resolve: { tsconfigPaths: true },
  test: {
    // Unit tests are the fast gate: no browser, no server, no network.
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // Unit tests own a throwaway database. This must be set before any test
    // module is imported: a test file's own `process.env.DATABASE_URL =
    // ":memory:"` runs after its static imports, so a module that opens the
    // database at import time would otherwise read the developer's
    // ./data/app.db and race the other files against it.
    env: { DATABASE_URL: ":memory:" },
    // `vitest run` defaults to `availableParallelism() - 1` (11 on this
    // 12-thread machine) and watch mode to half (6). Pin all 12 logical
    // processors so the gate uses the whole machine; keep isolation on —
    // `isolate: false` is quicker but leaks state (11 suites fail).
    maxWorkers: 12,
    // A flaky test trains the agent to retry instead of fix, so fail loudly.
    retry: 0,
    // Vitest's default `forks` pool spawns a fresh Node process for every test
    // file: 76 files x ~0.6s of process + environment startup dominated the
    // run (~106s). `threads` keeps per-file isolation but reuses a pool of
    // worker threads, which measured ~32s for the same suite on 12 cores.
    pool: "threads",
    // Each billing suite migrates a throwaway database in `beforeAll`. At the
    // default 10s, a loaded machine times out the hook and turns a green suite
    // red, which blocks the commit for the wrong reason.
    hookTimeout: 30_000,
    // 76 files each import the same drizzle + Better Auth graph; pre-bundling
    // the dependencies once per run cuts the per-file import cost roughly in
    // half (34s -> 20s on a 12-thread machine). The cache lives in
    // node_modules/.vite, so the first run after a dependency change is
    // slower than the ones after it.
    deps: { optimizer: { ssr: { enabled: true } } },
  },
});
