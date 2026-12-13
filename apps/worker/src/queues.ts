import {
  ALERT_QUEUE_NAME,
  MONITOR_REGIONS,
  getProbeQueueName,
  type AlertJobPayload,
  type MonitorRegion,
  type ProbeJobPayload,
} from "@pulsegrid/shared";
import { Queue, type JobsOptions, type QueueOptions } from "bullmq";
import { Redis } from "ioredis";

export type ProbeQueue = Queue<ProbeJobPayload, void, string>;
export type AlertQueue = Queue<AlertJobPayload, void, string>;
export type ProbeQueueMap = Readonly<Record<MonitorRegion, ProbeQueue>>;

export interface PulseGridQueues {
  readonly probeQueues: ProbeQueueMap;
  readonly alertQueue: AlertQueue;
  readonly close: () => Promise<void>;
}

export interface CreatePulseGridQueuesOptions {
  readonly connection: Redis;
  readonly prefix?: string;
}

export const PROBE_JOB_TEMPLATE_OPTS: JobsOptions = {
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

export const ALERT_JOB_DEFAULT_OPTS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: "exponential",
    delay: 2_000,
  },
  removeOnComplete: {
    count: 1_000,
    age: 86_400,
  },
  removeOnFail: {
    count: 5_000,
    age: 604_800,
  },
};

export function createRedisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export function createPulseGridQueues(
  options: CreatePulseGridQueuesOptions,
): PulseGridQueues {
  const baseQueueOptions: QueueOptions = {
    connection: options.connection,
    ...(options.prefix !== undefined ? { prefix: options.prefix } : {}),
  };

  const probeQueues: ProbeQueueMap = {
    "ap-south-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("ap-south-1"),
      baseQueueOptions,
    ),
    "us-east-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("us-east-1"),
      baseQueueOptions,
    ),
    "eu-central-1": new Queue<ProbeJobPayload, void, string>(
      getProbeQueueName("eu-central-1"),
      baseQueueOptions,
    ),
  };

  const alertQueue: AlertQueue = new Queue<AlertJobPayload, void, string>(
    ALERT_QUEUE_NAME,
    {
      ...baseQueueOptions,
      defaultJobOptions: ALERT_JOB_DEFAULT_OPTS,
    },
  );

  return {
    probeQueues,
    alertQueue,
    close: async (): Promise<void> => {
      await Promise.all([
        ...MONITOR_REGIONS.map((region) => probeQueues[region].close()),
        alertQueue.close(),
      ]);
    },
  };
}
