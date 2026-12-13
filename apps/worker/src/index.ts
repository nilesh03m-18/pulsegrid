import { loadWorkspaceEnv } from "@pulsegrid/db";
import { createWorkerConfig, startWorkerRuntime } from "./worker.js";

async function bootstrap(): Promise<void> {
  loadWorkspaceEnv();
  const config = createWorkerConfig();
  const runtime = await startWorkerRuntime(config);

  process.stdout.write(
    `[pulsegrid:worker] online region=${config.region} queues=${config.queues.join(",")} concurrency=${String(config.concurrency)} scheduler=${String(config.enableScheduler)} alerts=${String(config.enableAlertWorker)}\n`,
  );

  let shuttingDown = false;
  const handleSignal = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    process.stdout.write(
      `[pulsegrid:worker] received ${signal}, shutting down gracefully...\n`,
    );

    void runtime
      .shutdown()
      .then(() => {
        process.stdout.write("[pulsegrid:worker] shutdown complete.\n");
        process.exit(0);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(
          `[pulsegrid:worker] shutdown error: ${message}\n`,
        );
        process.exit(1);
      });
  };

  process.on("SIGTERM", handleSignal);
  process.on("SIGINT", handleSignal);
}

void bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[pulsegrid:worker] fatal startup error: ${message}\n`);
  process.exit(1);
});
