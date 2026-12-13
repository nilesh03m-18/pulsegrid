import { randomUUID } from "node:crypto";
import {
  getEnabledAlertChannelsForMonitor,
  insertTelemetryChecks,
  openOrUpdateIncidentForMonitor,
  resolveActiveIncidentsForMonitor,
  type Incident,
  type Monitor,
  type NewTelemetryCheck,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  alertChannelTypeSchema,
  getMonitorFailureKey,
  getMonitorLiveChannel,
  liveTelemetryCheckEventSchema,
  liveTelemetryIncidentEventSchema,
  type AlertJobPayload,
  type AlertTransition,
  type MonitorRegion,
} from "@pulsegrid/shared";
import type { Redis } from "ioredis";
import type { ProbeResult } from "./probe.js";
import { ALERT_JOB_DEFAULT_OPTS, type AlertQueue } from "./queues.js";

export interface IncidentMachineDeps {
  readonly db: PulseGridDb;
  readonly redis: Redis;
  readonly alertQueue: AlertQueue;
}

export interface ProbeOutcomeResult {
  readonly transition: AlertTransition | "NONE";
  readonly consecutiveFailures: number;
  readonly incident: Incident | null;
  readonly alertsEnqueued: number;
}

function formatCauseSummary(
  probeResult: ProbeResult,
  expectedStatus: number,
): string {
  if (probeResult.errorMessage !== null && probeResult.errorMessage.length > 0) {
    return probeResult.errorMessage;
  }
  if (probeResult.statusCode !== null) {
    return `HTTP ${String(probeResult.statusCode)} (expected ${String(expectedStatus)})`;
  }
  return probeResult.errorCode ?? "Probe failed";
}

async function publishAndEnqueueTransition(params: {
  readonly deps: IncidentMachineDeps;
  readonly monitor: Monitor;
  readonly region: MonitorRegion;
  readonly incident: Incident;
  readonly transition: AlertTransition;
  readonly occurredAt: Date;
}): Promise<number> {
  const { deps, monitor, region, incident, transition, occurredAt } = params;
  const affectedRegions =
    incident.affectedRegions.length > 0 ? incident.affectedRegions : [region];
  const startedAtIso = incident.startedAt.toISOString();
  const resolvedAtIso =
    incident.resolvedAt !== null ? incident.resolvedAt.toISOString() : null;
  const occurredAtIso = occurredAt.toISOString();

  const liveIncidentEvent = liveTelemetryIncidentEventSchema.parse({
    type: "incident_transition",
    monitorId: monitor.id,
    incidentId: incident.id,
    transition,
    status: transition,
    region,
    affectedRegions,
    causeSummary: incident.causeSummary,
    startedAt: startedAtIso,
    resolvedAt: resolvedAtIso,
    occurredAt: occurredAtIso,
  });

  await deps.redis.publish(
    getMonitorLiveChannel(monitor.id),
    JSON.stringify(liveIncidentEvent),
  );

  const channels = await getEnabledAlertChannelsForMonitor(deps.db, monitor.id);
  let enqueued = 0;

  for (const channel of channels) {
    const channelType = alertChannelTypeSchema.parse(channel.type);
    const payload: AlertJobPayload = {
      eventId: randomUUID(),
      incidentId: incident.id,
      monitorId: monitor.id,
      monitorName: monitor.name,
      monitorUrl: monitor.url,
      alertChannelId: channel.id,
      channelType,
      transition,
      region,
      affectedRegions,
      causeSummary: incident.causeSummary,
      occurredAt: occurredAtIso,
      startedAt: startedAtIso,
      resolvedAt: resolvedAtIso,
    };

    await deps.alertQueue.add(`alert-${transition.toLowerCase()}`, payload, {
      ...ALERT_JOB_DEFAULT_OPTS,
      jobId: `alert-${incident.id}-${transition}-${channel.id}`,
    });
    enqueued += 1;
  }

  return enqueued;
}

export async function processProbeOutcome(
  deps: IncidentMachineDeps,
  monitor: Monitor,
  region: MonitorRegion,
  probeResult: ProbeResult,
): Promise<ProbeOutcomeResult> {
  const telemetryRow: NewTelemetryCheck = {
    checkedAt: probeResult.checkedAt,
    monitorId: monitor.id,
    region,
    statusCode: probeResult.statusCode,
    isUp: probeResult.isUp,
    dnsMs: probeResult.dnsMs,
    tcpMs: probeResult.tcpMs,
    tlsMs: probeResult.tlsMs,
    ttfbMs: probeResult.ttfbMs,
    totalMs: probeResult.totalMs,
    errorCode: probeResult.errorCode,
    errorMessage: probeResult.errorMessage,
  };

  await insertTelemetryChecks(deps.db, [telemetryRow]);

  const failureKey = getMonitorFailureKey(monitor.id);
  let consecutiveFailures = 0;
  if (probeResult.isUp) {
    await deps.redis.del(failureKey);
  } else {
    consecutiveFailures = await deps.redis.incr(failureKey);
  }

  const liveCheckEvent = liveTelemetryCheckEventSchema.parse({
    type: "check",
    monitorId: monitor.id,
    region,
    checkedAt: probeResult.checkedAt.toISOString(),
    statusCode: probeResult.statusCode,
    isUp: probeResult.isUp,
    dnsMs: probeResult.dnsMs,
    tcpMs: probeResult.tcpMs,
    tlsMs: probeResult.tlsMs,
    ttfbMs: probeResult.ttfbMs,
    totalMs: probeResult.totalMs,
    errorCode: probeResult.errorCode,
    errorMessage: probeResult.errorMessage,
    consecutiveFailures,
  });

  await deps.redis.publish(
    getMonitorLiveChannel(monitor.id),
    JSON.stringify(liveCheckEvent),
  );

  if (!probeResult.isUp && consecutiveFailures >= monitor.failureThreshold) {
    const causeSummary = formatCauseSummary(
      probeResult,
      monitor.expectedStatus,
    );
    const { incident, created } = await openOrUpdateIncidentForMonitor(
      deps.db,
      {
        monitorId: monitor.id,
        region,
        causeSummary,
        startedAt: probeResult.checkedAt,
      },
    );

    if (!created) {
      return {
        transition: "NONE",
        consecutiveFailures,
        incident,
        alertsEnqueued: 0,
      };
    }

    const alertsEnqueued = await publishAndEnqueueTransition({
      deps,
      monitor,
      region,
      incident,
      transition: "OPEN",
      occurredAt: probeResult.checkedAt,
    });

    return {
      transition: "OPEN",
      consecutiveFailures,
      incident,
      alertsEnqueued,
    };
  }

  if (probeResult.isUp) {
    const resolvedIncidents = await resolveActiveIncidentsForMonitor(deps.db, {
      monitorId: monitor.id,
      resolvedAt: probeResult.checkedAt,
    });

    if (resolvedIncidents.length > 0) {
      let alertsEnqueued = 0;
      for (const resolvedIncident of resolvedIncidents) {
        alertsEnqueued += await publishAndEnqueueTransition({
          deps,
          monitor,
          region,
          incident: resolvedIncident,
          transition: "RESOLVED",
          occurredAt: probeResult.checkedAt,
        });
      }

      return {
        transition: "RESOLVED",
        consecutiveFailures: 0,
        incident: resolvedIncidents[0] ?? null,
        alertsEnqueued,
      };
    }
  }

  return {
    transition: "NONE",
    consecutiveFailures,
    incident: null,
    alertsEnqueued: 0,
  };
}
