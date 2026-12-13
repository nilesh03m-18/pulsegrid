import { getMonitorById, type PulseGridDb } from "@pulsegrid/db";
import {
  getProbeQueueName,
  monitorHttpMethodSchema,
  probeJobPayloadSchema,
  type MonitorRegion,
  type ProbeJobPayload,
} from "@pulsegrid/shared";
import { Worker, type WorkerOptions } from "bullmq";
import type { Redis } from "ioredis";
import { processProbeOutcome } from "./incident-machine.js";
import { executeHttpProbe } from "./probe.js";
import type { AlertQueue } from "./queues.js";

export interface CreateProbeWorkerOptions {
  readonly region: MonitorRegion;
  readonly connection: Redis;
  readonly commandRedis: Redis;
  readonly db: PulseGridDb;
  readonly alertQueue: AlertQueue;
  readonly concurrency: number;
  readonly allowLocalTargets?: boolean;
  readonly prefix?: string;
}

export function createProbeWorker(
  options: CreateProbeWorkerOptions,
): Worker<ProbeJobPayload, void, string> {
  const workerOptions: WorkerOptions = {
    connection: options.connection,
    concurrency: options.concurrency,
    ...(options.prefix !== undefined ? { prefix: options.prefix } : {}),
  };

  return new Worker<ProbeJobPayload, void, string>(
    getProbeQueueName(options.region),
    async (job) => {
      const payload = probeJobPayloadSchema.parse(job.data);
      const monitor = await getMonitorById(options.db, payload.monitorId);

      if (monitor === null || monitor.isPaused) {
        return;
      }

      const method = monitorHttpMethodSchema.parse(monitor.method);
      const probeResult = await executeHttpProbe({
        url: monitor.url,
        method,
        headers: monitor.headersJson,
        expectedStatus: monitor.expectedStatus,
        timeoutMs: monitor.timeoutMs,
        ...(options.allowLocalTargets !== undefined
          ? { allowLocalTargets: options.allowLocalTargets }
          : {}),
      });

      await processProbeOutcome(
        {
          db: options.db,
          redis: options.commandRedis,
          alertQueue: options.alertQueue,
        },
        monitor,
        payload.region,
        probeResult,
      );
    },
    workerOptions,
  );
}
