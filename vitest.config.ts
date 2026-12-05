import { availableParallelism } from "node:os";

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
    // Use the machine's own parallelism, capped so a large dev box does not
    // spawn more workers than the suite can feed. A hard-coded 12 was three
    // times the cores on the 4-vCPU CI runner; the unit run then competed
    // with the typecheck `verify:fast` starts beside it and was killed before
    // it could print a summary. Keep isolation on — `isolate: false` is
    // quicker but leaks state (11 suites fail).
    maxWorkers: Math.min(12, availableParallelism()),
    // A flaky test trains the agent to retry instead of fix, so fail loudly.
    retry: 0,
    // Vitest's default `forks` pool spawns a fresh Node process for every test
    // file: 76 files x ~0.6s of process + environment startup dominated the
    // run (~106s). `threads` keeps per-file isolation but reuses a pool of
    // worker threads, which measured ~32s for the same suite on 12 cores.
    // `vmThreads` reuses one import graph across files and measured ~2x
    // faster, but this suite writes `process.env` directly; files sharing a
    // worker then see each other's values and the suite becomes
    // order-dependent (shuffling it fails billing and price-list suites).
    // Keep one worker per file until those tests restore their environment.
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
