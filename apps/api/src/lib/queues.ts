import type { Monitor } from "@pulsegrid/db";
import {
  MONITOR_REGIONS,
  PROBE_JOB_NAME,
  getProbeQueueName,
  getProbeSchedulerId,
  type MonitorRegion,
  type ProbeJobPayload,
} from "@pulsegrid/shared";
import { Queue, type JobsOptions, type QueueOptions } from "bullmq";
import { Redis } from "ioredis";

export type ApiProbeQueue = Queue<ProbeJobPayload, void, string>;
export type ProbeQueueMap = Readonly<Record<MonitorRegion, ApiProbeQueue>>;

export interface ApiProbeQueuesHandle {
  readonly probeQueues: ProbeQueueMap;
  readonly close: () => Promise<void>;
}

const PROBE_JOB_TEMPLATE_OPTS: JobsOptions = {
  attempts: 1,
  removeOnComplete: {
    count: 1_000,
    age: 3_600,
  },
  removeOnFail: {
    count: 2_000,
    age: 86_400,
  },
};

export function createBullmqRedis(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export function createApiProbeQueues(params: {
  readonly connection: Redis;
  readonly prefix?: string;
}): ApiProbeQueuesHandle {
  const queueOptions: QueueOptions = {
    connection: params.connection,
    ...(params.prefix !== undefined ? { prefix: params.prefix } : {}),
  };

  const probeQueues: ProbeQueueMap = {
    "ap-south-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("ap-south-1"),
      queueOptions,
    ),
    "us-east-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("us-east-1"),
      queueOptions,
    ),
    "eu-central-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("eu-central-1"),
      queueOptions,
    ),
  };

  return {
    probeQueues,
    close: async (): Promise<void> => {
      await Promise.all(
        MONITOR_REGIONS.map((region) => probeQueues[region].close()),
      );
    },
  };
}

export async function syncSingleMonitorSchedulers(
  probeQueues: ProbeQueueMap,
  monitor: Monitor,
): Promise<void> {
  const enabledRegions = new Set<string>(monitor.isPaused ? [] : monitor.regions);

  await Promise.all(
    MONITOR_REGIONS.map(async (region) => {
      const queue = probeQueues[region];
      const schedulerId = getProbeSchedulerId(monitor.id, region);

      if (enabledRegions.has(region)) {
        await queue.upsertJobScheduler(
          schedulerId,
          {
            every: monitor.intervalSeconds * 1_000,
          },
          {
            name: PROBE_JOB_NAME,
            data: {
              monitorId: monitor.id,
              region,
            },
            opts: PROBE_JOB_TEMPLATE_OPTS,
          },
        );
        return;
      }

      await queue.removeJobScheduler(schedulerId);
    }),
  );
}

export async function removeSingleMonitorSchedulers(
  probeQueues: ProbeQueueMap,
  monitorId: string,
): Promise<void> {
  await Promise.all(
    MONITOR_REGIONS.map((region) =>
      probeQueues[region].removeJobScheduler(
        getProbeSchedulerId(monitorId, region),
      ),
    ),
  );
}
