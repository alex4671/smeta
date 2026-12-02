import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";

import { E2E_PORT, E2E_SERVER_PID_FILE } from "./env";

/**
 * Playwright kills the web server it starts, but on Windows the npm/start
 * process tree can outlive the run. The orphan then answers on the e2e port,
 * gets reused by the next run (stale build), and competes with the unit suite
 * for CPU and disk while a commit waits on the pre-commit hook.
 *
 * Only the process this checkout started is stopped: `scripts/e2e-serve.mjs`
 * records its pid per port, and the pid must still be listening on this run's
 * port. A run that reused an existing server never writes the file and leaves
 * that server alone, and two worktrees keep separate records.
 */
function listeningPids(port: number): number[] {
  try {
    if (process.platform === "win32") {
      const output = execFileSync("netstat", ["-ano", "-p", "tcp"], {
        encoding: "utf8",
      });

      return output
        .split("\n")
        .filter(
          (line) => line.includes(`:${port} `) && line.includes("LISTENING"),
        )
        .map((line) => Number(line.trim().split(/\s+/).at(-1)))
        .filter((pid) => Number.isInteger(pid) && pid > 0);
    }

    const output = execFileSync(
      "lsof",
      ["-ti", `tcp:${port}`, "-sTCP:LISTEN"],
      { encoding: "utf8" },
    );

    return output
      .split("\n")
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    // No listener, or the platform tool is missing: nothing to clean up.
    return [];
  }
}

function recordedPid(): number | null {
  try {
    const pid = Number(readFileSync(E2E_SERVER_PID_FILE, "utf8").trim());

    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    // This run did not start a server (it reused one, or none was needed).
    return null;
  }
}

export default function globalTeardown() {
  const pid = recordedPid();

  if (pid === null) return;

  if (!listeningPids(E2E_PORT).includes(pid)) {
    // Exited on its own, or the pid now belongs to an unrelated process.
    rmSync(E2E_SERVER_PID_FILE, { force: true });
    return;
  }

  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      process.kill(pid, "SIGTERM");
    }

    console.log(`[e2e] stopped test server pid ${pid} on port ${E2E_PORT}`);
  } catch (error) {
    console.warn(
      `[e2e] could not stop test server pid ${pid}: ${String(error)}`,
    );
  } finally {
    rmSync(E2E_SERVER_PID_FILE, { force: true });
  }
}
