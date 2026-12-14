import { z } from "zod";
import {
  alertChannelTypeSchema,
  monitorRegionSchema,
  type MonitorRegion,
} from "./domain.js";

export const PROBE_QUEUE_NAMES: Readonly<
  Record<MonitorRegion, `probe-${MonitorRegion}`>
> = {
  "ap-south-1": "probe-ap-south-1",
  "us-east-1": "probe-us-east-1",
  "eu-central-1": "probe-eu-central-1",
} as const;

export type ProbeQueueName = (typeof PROBE_QUEUE_NAMES)[MonitorRegion];

export const ALERT_QUEUE_NAME = "alert-jobs" as const;

export const QUEUE_NAMES = {
  probeApSouth1: PROBE_QUEUE_NAMES["ap-south-1"],
  probeUsEast1: PROBE_QUEUE_NAMES["us-east-1"],
  probeEuCentral1: PROBE_QUEUE_NAMES["eu-central-1"],
  alert: ALERT_QUEUE_NAME,
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const PROBE_JOB_NAME = "execute-probe" as const;
export const MONITOR_LIVE_CHANNEL_PREFIX = "telemetry:live:" as const;
export const MONITOR_LIVE_CHANNEL_PATTERN = "telemetry:live:*" as const;

export function getProbeQueueName(region: MonitorRegion): ProbeQueueName {
  return PROBE_QUEUE_NAMES[region];
}

export function getProbeSchedulerId(
  monitorId: string,
  region: MonitorRegion,
): string {
  return `monitor-${monitorId}-${region}`;
}

export function getMonitorLiveChannel(monitorId: string): string {
  return `${MONITOR_LIVE_CHANNEL_PREFIX}${monitorId}`;
}

export function getMonitorFailureKey(monitorId: string): string {
  return `monitor:failures:${monitorId}`;
}

export const probeJobPayloadSchema = z.object({
  monitorId: z.string().uuid(),
  region: monitorRegionSchema,
});

export type ProbeJobPayload = z.infer<typeof probeJobPayloadSchema>;

export const ALERT_TRANSITIONS = ["OPEN", "RESOLVED"] as const;
export type AlertTransition = (typeof ALERT_TRANSITIONS)[number];
export const alertTransitionSchema = z.enum(ALERT_TRANSITIONS);

export const alertJobPayloadSchema = z.object({
  eventId: z.string().uuid(),
  incidentId: z.string().uuid(),
  monitorId: z.string().uuid(),
  monitorName: z.string().min(1),
  monitorUrl: z.string().url(),
  alertChannelId: z.string().uuid(),
  channelType: alertChannelTypeSchema,
  transition: alertTransitionSchema,
  region: monitorRegionSchema,
  affectedRegions: z.array(z.string().min(1)).min(1),
  causeSummary: z.string().min(1),
  occurredAt: z.string().datetime(),
  startedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
});

export type AlertJobPayload = z.infer<typeof alertJobPayloadSchema>;

export const liveTelemetryCheckEventSchema = z.object({
  type: z.literal("check"),
  monitorId: z.string().uuid(),
  region: monitorRegionSchema,
  checkedAt: z.string().datetime(),
  statusCode: z.number().int().nullable(),
  isUp: z.boolean(),
  dnsMs: z.number().int().nullable(),
  tcpMs: z.number().int().nullable(),
  tlsMs: z.number().int().nullable(),
  ttfbMs: z.number().int().nullable(),
  totalMs: z.number().int(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
});

export type LiveTelemetryCheckEvent = z.infer<
  typeof liveTelemetryCheckEventSchema
>;

export const liveTelemetryIncidentEventSchema = z.object({
  type: z.literal("incident_transition"),
  monitorId: z.string().uuid(),
  incidentId: z.string().uuid(),
  transition: alertTransitionSchema,
  status: alertTransitionSchema,
  region: monitorRegionSchema,
  affectedRegions: z.array(z.string().min(1)).min(1),
  causeSummary: z.string().min(1),
  startedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  occurredAt: z.string().datetime(),
});

export type LiveTelemetryIncidentEvent = z.infer<
  typeof liveTelemetryIncidentEventSchema
>;

export const liveTelemetryEventSchema = z.discriminatedUnion("type", [
  liveTelemetryCheckEventSchema,
  liveTelemetryIncidentEventSchema,
]);

export type LiveTelemetryEvent = z.infer<typeof liveTelemetryEventSchema>;
