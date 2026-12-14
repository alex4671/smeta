import { afterAll, vi } from "vitest";

// Unit tests own a throwaway database. Set this before any test module loads:
// a file's own assignment runs after its static imports, so an app module that
// opens the database at import time would otherwise read the developer's
// ./data/app.db and race other files.
process.env.DATABASE_URL = ":memory:";

// Bun reuses a worker for several files. Keep modules isolated, and reset the
// process-level state a file can leak so a random order can never make another
// file pass or fail by accident.
const baselineEnv = { ...process.env };
const baselineGlobals = new Set(Object.keys(globalThis));

afterAll(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();

  for (const key of Object.keys(process.env)) {
    if (!(key in baselineEnv)) delete process.env[key];
  }

  for (const [key, value] of Object.entries(baselineEnv)) {
    if (process.env[key] !== value) process.env[key] = value;
  }

  for (const key of Object.keys(globalThis)) {
    if (!baselineGlobals.has(key)) {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
