import {
  createDbClient,
  resolveCliDatabaseUrl,
  type DbClientHandle,
} from "@pulsegrid/db";
import {
  ALERT_QUEUE_NAME,
  MONITOR_REGIONS,
  getProbeQueueName,
  monitorRegionSchema,
  type AlertJobPayload,
  type MonitorRegion,
  type ProbeJobPayload,
} from "@pulsegrid/shared";
import type { Worker } from "bullmq";
import type { Redis } from "ioredis";
import { z } from "zod";
import { createAlertWorker, type AlertDeliveryResult } from "./alert-worker.js";
import { createProbeWorker } from "./probe-worker.js";
import {
  createPulseGridQueues,
  createRedisConnection,
  type PulseGridQueues,
} from "./queues.js";
import { syncMonitorSchedulers } from "./scheduler.js";

export interface WorkerRuntimeConfig {
  readonly service: "worker";
  readonly region: MonitorRegion;
  readonly queues: readonly [string, typeof ALERT_QUEUE_NAME];
  readonly concurrency: number;
  readonly alertConcurrency: number;
  readonly enableScheduler: boolean;
  readonly enableAlertWorker: boolean;
  readonly schedulerSyncIntervalMs: number;
  readonly redisUrl: string;
  readonly databaseUrl: string;
  readonly allowLocalTargets: boolean;
}

export interface WorkerRuntimeHandle {
  readonly config: WorkerRuntimeConfig;
  readonly queues: PulseGridQueues;
  readonly dbHandle: DbClientHandle;
  readonly probeWorker: Worker<ProbeJobPayload, void, string>;
  readonly alertWorker: Worker<AlertJobPayload, AlertDeliveryResult, string> | null;
  readonly shutdown: () => Promise<void>;
}

const booleanStringSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const workerEnvSchema = z.object({
  WORKER_REGION: monitorRegionSchema.optional(),
  WORKER_CONCURRENCY: z.string().optional(),
  ALERT_WORKER_CONCURRENCY: z.string().optional(),
  ENABLE_SCHEDULER: booleanStringSchema.optional(),
  ENABLE_ALERT_WORKER: booleanStringSchema.optional(),
  SCHEDULER_SYNC_INTERVAL_MS: z.string().optional(),
  REDIS_URL: z.string().url().optional(),
  DATABASE_URL: z.string().optional(),
  ALLOW_LOCAL_TARGETS: booleanStringSchema.optional(),
});

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) {
    return fallback;
  }
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

function parseCliRegionFlag(
  argv: readonly string[],
): MonitorRegion | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg.startsWith("--region=")) {
      return monitorRegionSchema.parse(arg.slice("--region=".length));
    }

    if (arg === "--region") {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error("--region flag requires a value");
      }
      return monitorRegionSchema.parse(next);
    }
  }

  return undefined;
}

export function createWorkerConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  argv: readonly string[] = process.argv.slice(2),
): WorkerRuntimeConfig {
  const parsedEnv = workerEnvSchema.parse(env);
  const cliRegion = parseCliRegionFlag(argv);
  const region: MonitorRegion = cliRegion ?? parsedEnv.WORKER_REGION ?? "ap-south-1";

  const concurrency = parsePositiveInt(parsedEnv.WORKER_CONCURRENCY, 10);
  const alertConcurrency = parsePositiveInt(
    parsedEnv.ALERT_WORKER_CONCURRENCY,
    5,
  );
  const schedulerSyncIntervalMs = parsePositiveInt(
    parsedEnv.SCHEDULER_SYNC_INTERVAL_MS,
    30_000,
  );

  return {
    service: "worker",
    region,
    queues: [getProbeQueueName(region), ALERT_QUEUE_NAME],
    concurrency,
    alertConcurrency,
    enableScheduler: parsedEnv.ENABLE_SCHEDULER ?? true,
    enableAlertWorker: parsedEnv.ENABLE_ALERT_WORKER ?? true,
    schedulerSyncIntervalMs,
    redisUrl: parsedEnv.REDIS_URL ?? "redis://localhost:6379",
    databaseUrl: resolveCliDatabaseUrl(env),
    allowLocalTargets: parsedEnv.ALLOW_LOCAL_TARGETS ?? false,
  };
}

export async function startWorkerRuntime(
  config: WorkerRuntimeConfig,
): Promise<WorkerRuntimeHandle> {
  const dbHandle = createDbClient({ connectionString: config.databaseUrl });
  const queueRedis = createRedisConnection(config.redisUrl);
  const commandRedis = createRedisConnection(config.redisUrl);
  const probeWorkerRedis = createRedisConnection(config.redisUrl);
  const alertWorkerRedis: Redis | null = config.enableAlertWorker
    ? createRedisConnection(config.redisUrl)
    : null;

  const queues = createPulseGridQueues({ connection: queueRedis });

  const probeWorker = createProbeWorker({
    region: config.region,
    connection: probeWorkerRedis,
    commandRedis,
    db: dbHandle.db,
    alertQueue: queues.alertQueue,
    concurrency: config.concurrency,
    allowLocalTargets: config.allowLocalTargets,
  });

  const alertWorker =
    alertWorkerRedis !== null
      ? createAlertWorker({
          connection: alertWorkerRedis,
          db: dbHandle.db,
          concurrency: config.alertConcurrency,
          allowLocalTargets: config.allowLocalTargets,
        })
      : null;

  probeWorker.on("failed", (job, err) => {
    process.stderr.write(
      `[pulsegrid:worker:${config.region}] probe job ${job?.id ?? "unknown"} failed: ${err.message}\n`,
    );
  });

  alertWorker?.on("failed", (job, err) => {
    process.stderr.write(
      `[pulsegrid:worker:alerts] alert job ${job?.id ?? "unknown"} failed: ${err.message}\n`,
    );
  });

  let syncTimer: NodeJS.Timeout | null = null;
  if (config.enableScheduler) {
    const syncOnce = async (): Promise<void> => {
      const result = await syncMonitorSchedulers({
        db: dbHandle.db,
        probeQueues: queues.probeQueues,
        regions: MONITOR_REGIONS,
      });
      process.stdout.write(
        `[pulsegrid:scheduler] synced monitors upserted=${String(result.upserted)} removed=${String(result.removed)}\n`,
      );
    };

    await syncOnce();

    syncTimer = setInterval(() => {
      void syncOnce().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(
          `[pulsegrid:scheduler] sync error: ${message}\n`,
        );
      });
    }, config.schedulerSyncIntervalMs);
    syncTimer.unref();
  }

  let closed = false;
  const shutdown = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;

    if (syncTimer !== null) {
      clearInterval(syncTimer);
      syncTimer = null;
    }

    await probeWorker.close();
    if (alertWorker !== null) {
      await alertWorker.close();
    }
    await queues.close();

    const redisConnections = [queueRedis, commandRedis, probeWorkerRedis];
    if (alertWorkerRedis !== null) {
      redisConnections.push(alertWorkerRedis);
    }

    await Promise.all(
      redisConnections.map(async (client) => {
        await client.quit();
      }),
    );

    await dbHandle.close();
  };

  return {
    config,
    queues,
    dbHandle,
    probeWorker,
    alertWorker,
    shutdown,
  };
}
