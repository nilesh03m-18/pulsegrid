import { z } from "zod";
import {
  alertChannelTypeSchema,
  incidentStatusSchema,
  monitorHttpMethodSchema,
  monitorRegionSchema,
} from "./domain.js";

// --- Common & Health ---

export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const uuidParamSchema = z.object({
  id: z.string().uuid(),
});
export type UuidParam = z.infer<typeof uuidParamSchema>;

export const slugParamSchema = z.object({
  slug: z.string().min(1).max(120),
});
export type SlugParam = z.infer<typeof slugParamSchema>;

export const deletedResponseSchema = z.object({
  deleted: z.literal(true),
  id: z.string().uuid(),
});
export type DeletedResponse = z.infer<typeof deletedResponseSchema>;

export const dependencyStatusSchema = z.enum(["ok", "error"]);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const apiHealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.literal("api"),
  timestamp: z.string().datetime(),
  checks: z.object({
    postgres: dependencyStatusSchema,
    redis: dependencyStatusSchema,
  }),
});
export type ApiHealthResponse = z.infer<typeof apiHealthResponseSchema>;

// --- Auth ---

export const registerBodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(8).max(128),
});
export type RegisterBody = z.infer<typeof registerBodySchema>;

export const loginBodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginBody = z.infer<typeof loginBodySchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  createdAt: z.string().datetime(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authResponseSchema = z.object({
  user: authUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const logoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

// --- Monitors ---

export const monitorHeadersSchema = z
  .record(z.string().min(1).max(128), z.string().max(2048))
  .refine((headers) => Object.keys(headers).length <= 32, {
    message: "headersJson may contain at most 32 entries",
  });
export type MonitorHeaders = z.infer<typeof monitorHeadersSchema>;

export const monitorSlugSchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message:
      "Slug must contain only lowercase alphanumeric segments separated by hyphens",
  });

const uniqueRegionsArraySchema = z
  .array(monitorRegionSchema)
  .min(1)
  .max(10)
  .refine((regions) => new Set(regions).size === regions.length, {
    message: "regions must not contain duplicates",
  });

export const createMonitorBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  url: z.string().url().max(2048),
  method: monitorHttpMethodSchema.default("GET"),
  headersJson: monitorHeadersSchema.default({}),
  expectedStatus: z.number().int().min(100).max(599).default(200),
  intervalSeconds: z.number().int().min(10).max(86_400).default(60),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  regions: uniqueRegionsArraySchema.default(["ap-south-1"]),
  failureThreshold: z.number().int().min(1).max(20).default(3),
  isPaused: z.boolean().default(false),
  slug: monitorSlugSchema.optional(),
  isPublic: z.boolean().default(false),
  alertChannelIds: z.array(z.string().uuid()).max(20).default([]),
});
export type CreateMonitorBody = z.infer<typeof createMonitorBodySchema>;

export const updateMonitorBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  url: z.string().url().max(2048).optional(),
  method: monitorHttpMethodSchema.optional(),
  headersJson: monitorHeadersSchema.optional(),
  expectedStatus: z.number().int().min(100).max(599).optional(),
  intervalSeconds: z.number().int().min(10).max(86_400).optional(),
  timeoutMs: z.number().int().min(500).max(60_000).optional(),
  regions: uniqueRegionsArraySchema.optional(),
  failureThreshold: z.number().int().min(1).max(20).optional(),
  isPaused: z.boolean().optional(),
  slug: monitorSlugSchema.optional(),
  isPublic: z.boolean().optional(),
  alertChannelIds: z.array(z.string().uuid()).max(20).optional(),
});
export type UpdateMonitorBody = z.infer<typeof updateMonitorBodySchema>;

export const MONITOR_OPERATIONAL_STATUSES = [
  "UP",
  "DOWN",
  "PAUSED",
  "UNKNOWN",
] as const;
export type MonitorOperationalStatus =
  (typeof MONITOR_OPERATIONAL_STATUSES)[number];
export const monitorOperationalStatusSchema = z.enum(
  MONITOR_OPERATIONAL_STATUSES,
);

export const monitorResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  url: z.string().url(),
  method: monitorHttpMethodSchema,
  headersJson: z.record(z.string(), z.string()),
  expectedStatus: z.number().int(),
  intervalSeconds: z.number().int(),
  timeoutMs: z.number().int(),
  regions: z.array(monitorRegionSchema),
  failureThreshold: z.number().int(),
  isPaused: z.boolean(),
  slug: z.string(),
  isPublic: z.boolean(),
  createdAt: z.string().datetime(),
  alertChannelIds: z.array(z.string().uuid()),
  status: monitorOperationalStatusSchema,
  activeIncidentId: z.string().uuid().nullable(),
  lastCheckedAt: z.string().datetime().nullable(),
  lastLatencyMs: z.number().int().nullable(),
  lastStatusCode: z.number().int().nullable(),
});
export type MonitorResponse = z.infer<typeof monitorResponseSchema>;

export const monitorListResponseSchema = z.object({
  monitors: z.array(monitorResponseSchema),
});
export type MonitorListResponse = z.infer<typeof monitorListResponseSchema>;

// --- Telemetry ---

export const TELEMETRY_RANGES = ["1h", "24h", "7d", "30d"] as const;
export type TelemetryRange = (typeof TELEMETRY_RANGES)[number];
export const telemetryRangeSchema = z.enum(TELEMETRY_RANGES);

export const telemetryQuerySchema = z.object({
  range: telemetryRangeSchema.default("24h"),
});
export type TelemetryQuery = z.infer<typeof telemetryQuerySchema>;

export const telemetrySummarySchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  upCount: z.number().int().nonnegative(),
  uptimePercent: z.number().nullable(),
  avgMs: z.number().nullable(),
  minMs: z.number().int().nullable(),
  maxMs: z.number().int().nullable(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  p99Ms: z.number().nullable(),
});
export type TelemetrySummary = z.infer<typeof telemetrySummarySchema>;

export const telemetryWaterfallSchema = z.object({
  avgDnsMs: z.number().nullable(),
  avgTcpMs: z.number().nullable(),
  avgTlsMs: z.number().nullable(),
  avgTtfbMs: z.number().nullable(),
  avgTotalMs: z.number().nullable(),
});
export type TelemetryWaterfall = z.infer<typeof telemetryWaterfallSchema>;

export const telemetryRegionalBreakdownSchema = z.object({
  region: monitorRegionSchema,
  sampleCount: z.number().int().nonnegative(),
  upCount: z.number().int().nonnegative(),
  uptimePercent: z.number().nullable(),
  avgMs: z.number().nullable(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  p99Ms: z.number().nullable(),
});
export type TelemetryRegionalBreakdown = z.infer<
  typeof telemetryRegionalBreakdownSchema
>;

export const telemetrySeriesPointSchema = z.object({
  bucket: z.string().datetime(),
  totalChecks: z.number().int().nonnegative(),
  upChecks: z.number().int().nonnegative(),
  uptimePercent: z.number().nullable(),
  avgTotalMs: z.number().nullable(),
  minTotalMs: z.number().int().nullable(),
  maxTotalMs: z.number().int().nullable(),
});
export type TelemetrySeriesPoint = z.infer<typeof telemetrySeriesPointSchema>;

export const telemetryCheckDtoSchema = z.object({
  checkedAt: z.string().datetime(),
  region: monitorRegionSchema,
  statusCode: z.number().int().nullable(),
  isUp: z.boolean(),
  dnsMs: z.number().int().nullable(),
  tcpMs: z.number().int().nullable(),
  tlsMs: z.number().int().nullable(),
  ttfbMs: z.number().int().nullable(),
  totalMs: z.number().int(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
});
export type TelemetryCheckDto = z.infer<typeof telemetryCheckDtoSchema>;

export const monitorTelemetryResponseSchema = z.object({
  monitorId: z.string().uuid(),
  range: telemetryRangeSchema,
  from: z.string().datetime(),
  to: z.string().datetime(),
  summary: telemetrySummarySchema,
  waterfall: telemetryWaterfallSchema,
  regions: z.array(telemetryRegionalBreakdownSchema),
  series: z.array(telemetrySeriesPointSchema),
  recentChecks: z.array(telemetryCheckDtoSchema),
});
export type MonitorTelemetryResponse = z.infer<
  typeof monitorTelemetryResponseSchema
>;

// --- Incidents ---

export const incidentResponseSchema = z.object({
  id: z.string().uuid(),
  monitorId: z.string().uuid(),
  status: incidentStatusSchema,
  startedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  causeSummary: z.string(),
  affectedRegions: z.array(z.string()),
});
export type IncidentResponse = z.infer<typeof incidentResponseSchema>;

export const incidentListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type IncidentListQuery = z.infer<typeof incidentListQuerySchema>;

export const incidentListResponseSchema = z.object({
  incidents: z.array(incidentResponseSchema),
});
export type IncidentListResponse = z.infer<typeof incidentListResponseSchema>;

// --- Alerts ---

export const createAlertChannelBodySchema = z.object({
  type: alertChannelTypeSchema,
  targetUrl: z.string().url().max(2048),
  secret: z.string().min(8).max(256).optional(),
  isEnabled: z.boolean().default(true),
});
export type CreateAlertChannelBody = z.infer<
  typeof createAlertChannelBodySchema
>;

export const alertChannelResponseSchema = z.object({
  id: z.string().uuid(),
  type: alertChannelTypeSchema,
  targetUrl: z.string().url(),
  hasSecret: z.boolean(),
  isEnabled: z.boolean(),
  createdAt: z.string().datetime(),
});
export type AlertChannelResponse = z.infer<typeof alertChannelResponseSchema>;

export const alertChannelListResponseSchema = z.object({
  channels: z.array(alertChannelResponseSchema),
});
export type AlertChannelListResponse = z.infer<
  typeof alertChannelListResponseSchema
>;

export const alertTestResponseSchema = z.object({
  delivered: z.literal(true),
  statusCode: z.number().int(),
  durationMs: z.number().int().nonnegative(),
  signed: z.boolean(),
});
export type AlertTestResponse = z.infer<typeof alertTestResponseSchema>;

// --- Public Status ---

export const PUBLIC_OPERATIONAL_STATUSES = [
  "OPERATIONAL",
  "DEGRADED",
  "MAJOR_OUTAGE",
  "PAUSED",
  "NO_DATA",
] as const;
export type PublicOperationalStatus =
  (typeof PUBLIC_OPERATIONAL_STATUSES)[number];
export const publicOperationalStatusSchema = z.enum(
  PUBLIC_OPERATIONAL_STATUSES,
);

export const publicDailyUptimeBucketSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalChecks: z.number().int().nonnegative(),
  upChecks: z.number().int().nonnegative(),
  uptimePercent: z.number().nullable(),
  status: publicOperationalStatusSchema,
});
export type PublicDailyUptimeBucket = z.infer<
  typeof publicDailyUptimeBucketSchema
>;

export const publicIncidentSchema = z.object({
  id: z.string().uuid(),
  status: incidentStatusSchema,
  startedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  causeSummary: z.string(),
  affectedRegions: z.array(z.string()),
});
export type PublicIncident = z.infer<typeof publicIncidentSchema>;

export const publicMonitorStatusSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  method: monitorHttpMethodSchema,
  regions: z.array(monitorRegionSchema),
  intervalSeconds: z.number().int(),
  isPaused: z.boolean(),
  operationalStatus: publicOperationalStatusSchema,
  uptime90dPercent: z.number().nullable(),
  lastCheckedAt: z.string().datetime().nullable(),
  lastLatencyMs: z.number().int().nullable(),
});
export type PublicMonitorStatus = z.infer<typeof publicMonitorStatusSchema>;

export const publicStatusResponseSchema = z.object({
  slug: z.string(),
  overallStatus: publicOperationalStatusSchema,
  updatedAt: z.string().datetime(),
  monitor: publicMonitorStatusSchema,
  monitors: z.array(publicMonitorStatusSchema),
  dailyUptime: z.array(publicDailyUptimeBucketSchema),
  incidents: z.array(publicIncidentSchema),
});
export type PublicStatusResponse = z.infer<typeof publicStatusResponseSchema>;

// --- SSE Stream ---

export const streamQuerySchema = z.object({
  monitorId: z.string().uuid().optional(),
});
export type StreamQuery = z.infer<typeof streamQuerySchema>;
