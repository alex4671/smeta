#!/usr/bin/env node
/**
 * Shared driver for the verification scripts.
 *
 * Every check is an `npm run <script>` invocation, so there is still one
 * definition of each check in package.json. Checks do not read each other's
 * output, so they run at the same time and the gate waits for the slowest one
 * instead of summing them. Output is buffered per check and replayed only on
 * failure, so a parallel run never interleaves two reports and a passing run
 * stays one line per check.
 */
import { spawn } from "node:child_process";

export function runChecks(checks, { env = {} } = {}) {
  return Promise.all(checks.map((check) => run(check, env)));
}

function run(check, env) {
  return new Promise((resolve) => {
    const started = Date.now();
    // One command string, not a command plus args: `shell` + an args array is
    // deprecated, and npm is a .cmd shim on Windows that a shell has to resolve.
    const child = spawn(`npm run --silent ${check.script}`, {
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...env },
    });

    let output = "";
    const collect = (chunk) => {
      output += chunk;
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    child.on("error", (error) => {
      resolve({
        ...check,
        code: 1,
        output: `${output}${error.message}\n`,
        seconds: (Date.now() - started) / 1000,
      });
    });

    child.on("close", (code) => {
      resolve({
        ...check,
        code: code ?? 1,
        output,
        seconds: (Date.now() - started) / 1000,
      });
    });
  });
}

/**
 * Print one line per check, replay the output of the failing ones and return
 * the exit code the caller should use.
 */
export function report(results, label = "verify") {
  const failed = results.filter((result) => result.code !== 0);

  for (const result of results) {
    const seconds = result.seconds.toFixed(1).padStart(5);
    const status = result.code === 0 ? "ok  " : "FAIL";
    console.log(`[${label}] ${status} ${result.name.padEnd(9)} ${seconds}s`);
  }

  for (const result of failed) {
    console.error(`\n[${label}] ${result.name} failed\n`);
    console.error(result.output.trimEnd());
  }

  if (failed.length > 0) {
    console.error(
      `\n[${label}] ${failed.length} of ${results.length} checks failed`,
    );
    return 1;
  }

  return 0;
}
