import { createWorkerConfig } from "./worker.js";

function bootstrap(): void {
  const config = createWorkerConfig();
  process.stdout.write(
    `[pulsegrid:worker] initialized stub for queues: ${config.queues.join(", ")} (concurrency=${String(config.concurrency)})\n`,
  );
}

bootstrap();
