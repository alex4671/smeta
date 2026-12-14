import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Playwright starts the web server through a shell, so the runner never learns
// its pid. Record it here instead: global teardown stops this exact process and
// leaves a server another run (or worktree) started alone.
const pidFile = process.env.E2E_SERVER_PID_FILE;

if (pidFile) {
  mkdirSync(dirname(pidFile), { recursive: true });
  writeFileSync(pidFile, String(process.pid));
}

// Same entry point as `bun run start`, so the tests still exercise production.
await import("../server.js");
