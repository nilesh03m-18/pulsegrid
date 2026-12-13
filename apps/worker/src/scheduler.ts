import { listActiveMonitors, type PulseGridDb } from "@pulsegrid/db";
import {
  MONITOR_REGIONS,
  getProbeSchedulerId,
  monitorRegionSchema,
  type MonitorRegion,
} from "@pulsegrid/shared";
import { PROBE_JOB_TEMPLATE_OPTS, type ProbeQueueMap } from "./queues.js";

export interface SyncMonitorSchedulersOptions {
  readonly db: PulseGridDb;
  readonly probeQueues: ProbeQueueMap;
  readonly regions?: readonly MonitorRegion[];
}

export interface SyncSchedulersResult {
  readonly upserted: number;
  readonly removed: number;
  readonly activeByRegion: Readonly<Record<MonitorRegion, number>>;
}

export async function syncMonitorSchedulers(
  options: SyncMonitorSchedulersOptions,
): Promise<SyncSchedulersResult> {
  const targetRegions = options.regions ?? MONITOR_REGIONS;
  const activeMonitors = await listActiveMonitors(options.db);

  let upserted = 0;
  let removed = 0;
  const activeByRegion: Record<MonitorRegion, number> = {
    "ap-south-1": 0,
    "us-east-1": 0,
    "eu-central-1": 0,
  };

  for (const region of targetRegions) {
    const queue = options.probeQueues[region];
    const desiredIds = new Set<string>();

    for (const monitor of activeMonitors) {
      const hasRegion = monitor.regions.some((rawRegion) => {
        const parsed = monitorRegionSchema.safeParse(rawRegion);
        return parsed.success && parsed.data === region;
      });

      if (!hasRegion) {
        continue;
      }

      const schedulerId = getProbeSchedulerId(monitor.id, region);
      desiredIds.add(schedulerId);

      await queue.upsertJobScheduler(
        schedulerId,
        {
          every: monitor.intervalSeconds * 1_000,
        },
        {
          name: "execute-probe",
          data: {
            monitorId: monitor.id,
            region,
          },
          opts: PROBE_JOB_TEMPLATE_OPTS,
        },
      );

      upserted += 1;
      activeByRegion[region] += 1;
    }

    const existingSchedulers = await queue.getJobSchedulers(0, -1);
    for (const scheduler of existingSchedulers) {
      if (!desiredIds.has(scheduler.key)) {
        const wasRemoved = await queue.removeJobScheduler(scheduler.key);
        if (wasRemoved) {
          removed += 1;
        }
      }
    }
  }

  return {
    upserted,
    removed,
    activeByRegion,
  };
}
