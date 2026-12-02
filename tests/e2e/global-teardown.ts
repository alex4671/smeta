import { execFileSync } from "node:child_process";

/**
 * Playwright kills the web server it starts, but on Windows the npm/start
 * process tree can outlive the run. The orphan then answers on the e2e port,
 * gets reused by the next run (stale build), and competes with the unit suite
 * for CPU and disk while a commit waits on the pre-commit hook.
 *
 * Port 3100 is reserved for the e2e server in playwright.config.ts, so any
 * listener there belongs to this suite. Stop it (and its tree) after every
 * run; a normal run has already stopped it and this is a no-op.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);

function listeningPids(): number[] {
  try {
    if (process.platform === "win32") {
      const output = execFileSync("netstat", ["-ano", "-p", "tcp"], {
        encoding: "utf8",
      });

      return output
        .split("\n")
        .filter(
          (line) => line.includes(`:${PORT} `) && line.includes("LISTENING"),
        )
        .map((line) => Number(line.trim().split(/\s+/).at(-1)))
        .filter((pid) => Number.isInteger(pid) && pid > 0);
    }

    const output = execFileSync(
      "lsof",
      ["-ti", `tcp:${PORT}`, "-sTCP:LISTEN"],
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

export default function globalTeardown() {
  for (const pid of new Set(listeningPids())) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
        });
      } else {
        process.kill(pid, "SIGTERM");
      }

      console.log(`[e2e] stopped test server pid ${pid} on port ${PORT}`);
    } catch (error) {
      console.warn(
        `[e2e] could not stop test server pid ${pid}: ${String(error)}`,
      );
    }
  }
}
