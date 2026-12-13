import { QUEUE_NAMES, type QueueName } from "@pulsegrid/shared";

export interface WorkerRuntimeConfig {
  readonly service: "worker";
  readonly queues: readonly [QueueName, QueueName];
  readonly concurrency: number;
  readonly redisUrl: string;
}

export function createWorkerConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WorkerRuntimeConfig {
  const rawConcurrency = Number(env["WORKER_CONCURRENCY"] ?? 10);
  const concurrency =
    Number.isInteger(rawConcurrency) && rawConcurrency > 0
      ? rawConcurrency
      : 10;

  return {
    service: "worker",
    queues: [QUEUE_NAMES.probe, QUEUE_NAMES.alert],
    concurrency,
    redisUrl: env["REDIS_URL"] ?? "redis://localhost:6379",
  };
}
