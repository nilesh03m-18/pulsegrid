import { z } from "zod";

export const PULSEGRID_SERVICE_NAMES = ["web", "api", "worker"] as const;
export type PulseGridServiceName = (typeof PULSEGRID_SERVICE_NAMES)[number];

export const QUEUE_NAMES = {
  probe: "pulsegrid:probe",
  alert: "pulsegrid:alert",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const INCIDENT_STATUSES = ["OPEN", "ACKNOWLEDGED", "RESOLVED"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const incidentStatusSchema = z.enum(INCIDENT_STATUSES);

export const ALERT_CHANNEL_TYPES = ["WEBHOOK", "DISCORD", "SLACK"] as const;
export type AlertChannelType = (typeof ALERT_CHANNEL_TYPES)[number];
export const alertChannelTypeSchema = z.enum(ALERT_CHANNEL_TYPES);

export const MONITOR_HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
] as const;
export type MonitorHttpMethod = (typeof MONITOR_HTTP_METHODS)[number];
export const monitorHttpMethodSchema = z.enum(MONITOR_HTTP_METHODS);

export const MONITOR_REGIONS = [
  "ap-south-1",
  "us-east-1",
  "eu-central-1",
] as const;
export type MonitorRegion = (typeof MONITOR_REGIONS)[number];
export const monitorRegionSchema = z.enum(MONITOR_REGIONS);

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.enum(PULSEGRID_SERVICE_NAMES),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export function parseHealthResponse(input: unknown): HealthResponse {
  return healthResponseSchema.parse(input);
}
