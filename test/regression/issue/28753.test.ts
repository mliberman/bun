import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

test.concurrent.each([
  ["throw", `throw new Error("test error from async handler");`],
  ["rejection", `await Promise.reject(new Error("rejected promise in worker"));`],
])("Worker async onmessage %s does not SIGABRT", async (label, workerBody) => {
  using dir = tempDir(`issue-28753-${label}`, {
    "worker.ts": `
      declare var self: Worker;
      self.onmessage = async (event: MessageEvent) => {
        ${workerBody}
      };
    `,
    "main.ts": `
      // Watchdog: if close never arrives (regression in dispatch path),
      // exit with code 1 so the outer test fails cleanly rather than hanging.
      // Cleared in the close handler so it can't race the success exit below
      // under slow ASAN/CI where close may arrive near the watchdog deadline.
      const watchdog = setTimeout(() => { process.exit(1); }, 5000);
      const worker = new Worker(new URL("./worker.ts", import.meta.url).href);
      worker.addEventListener("open", () => { worker.postMessage("go"); });
      worker.addEventListener("error", (e) => { console.log("error event received"); });
      worker.addEventListener("close", () => {
        clearTimeout(watchdog);
        console.log("close event received");
        // Keep main alive briefly so the worker thread's VM teardown
        // (where the SIGABRT used to fire) can complete.
        setTimeout(() => process.exit(0), 500);
      });
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("error event received");
  expect(stdout).toContain("close event received");
  expect(exitCode).toBe(0);
});
