import type {
  AlertChannel,
  Incident,
  MonitorWithRelations,
  TelemetryCheck,
} from "@pulsegrid/db";
import type {
  AlertChannelResponse,
  IncidentResponse,
  MonitorOperationalStatus,
  MonitorResponse,
  PublicIncident,
  PublicOperationalStatus,
  TelemetryCheckDto,
} from "@pulsegrid/shared";
import { monitorHttpMethodSchema, monitorRegionSchema } from "@pulsegrid/shared";

export function deriveMonitorOperationalStatus(params: {
  readonly isPaused: boolean;
  readonly activeIncidentId: string | null;
  readonly latestCheck: TelemetryCheck | undefined;
}): MonitorOperationalStatus {
  if (params.isPaused) {
    return "PAUSED";
  }

  if (params.activeIncidentId !== null) {
    return "DOWN";
  }

  if (params.latestCheck === undefined) {
    return "UNKNOWN";
  }

  return params.latestCheck.isUp ? "UP" : "DOWN";
}

export function derivePublicOperationalStatus(params: {
  readonly isPaused: boolean;
  readonly activeIncidentId: string | null;
  readonly latestCheck: TelemetryCheck | undefined;
}): PublicOperationalStatus {
  if (params.isPaused) {
    return "PAUSED";
  }

  if (params.activeIncidentId !== null) {
    return "MAJOR_OUTAGE";
  }

  if (params.latestCheck === undefined) {
    return "NO_DATA";
  }

  return params.latestCheck.isUp ? "OPERATIONAL" : "DEGRADED";
}

export function mapMonitorToDto(
  entry: MonitorWithRelations,
  latestCheck: TelemetryCheck | undefined,
): MonitorResponse {
  const { monitor } = entry;
  const parsedRegions = monitor.regions
    .map((region) => monitorRegionSchema.safeParse(region))
    .filter((res) => res.success)
    .map((res) => res.data);

  const methodParsed = monitorHttpMethodSchema.safeParse(monitor.method);
  const method = methodParsed.success ? methodParsed.data : "GET";

  return {
    id: monitor.id,
    name: monitor.name,
    url: monitor.url,
    method,
    headersJson: monitor.headersJson,
    expectedStatus: monitor.expectedStatus,
    intervalSeconds: monitor.intervalSeconds,
    timeoutMs: monitor.timeoutMs,
    regions: parsedRegions,
    failureThreshold: monitor.failureThreshold,
    isPaused: monitor.isPaused,
    slug: monitor.slug,
    isPublic: monitor.isPublic,
    createdAt: monitor.createdAt.toISOString(),
    alertChannelIds: [...entry.alertChannelIds],
    status: deriveMonitorOperationalStatus({
      isPaused: monitor.isPaused,
      activeIncidentId: entry.activeIncidentId,
      latestCheck,
    }),
    activeIncidentId: entry.activeIncidentId,
    lastCheckedAt:
      latestCheck !== undefined ? latestCheck.checkedAt.toISOString() : null,
    lastLatencyMs: latestCheck !== undefined ? latestCheck.totalMs : null,
    lastStatusCode: latestCheck !== undefined ? latestCheck.statusCode : null,
  };
}

export function mapIncidentToDto(incident: Incident): IncidentResponse {
  return {
    id: incident.id,
    monitorId: incident.monitorId,
    status: incident.status,
    startedAt: incident.startedAt.toISOString(),
    resolvedAt:
      incident.resolvedAt !== null ? incident.resolvedAt.toISOString() : null,
    causeSummary: incident.causeSummary,
    affectedRegions: [...incident.affectedRegions],
  };
}

export function mapPublicIncidentToDto(incident: Incident): PublicIncident {
  return {
    id: incident.id,
    status: incident.status,
    startedAt: incident.startedAt.toISOString(),
    resolvedAt:
      incident.resolvedAt !== null ? incident.resolvedAt.toISOString() : null,
    causeSummary: incident.causeSummary,
    affectedRegions: [...incident.affectedRegions],
  };
}

export function mapAlertChannelToDto(
  channel: AlertChannel,
): AlertChannelResponse {
  return {
    id: channel.id,
    type: channel.type,
    targetUrl: channel.targetUrl,
    hasSecret: channel.secret !== null && channel.secret.length > 0,
    isEnabled: channel.isEnabled,
    createdAt: channel.createdAt.toISOString(),
  };
}

export function mapTelemetryCheckToDto(
  check: TelemetryCheck,
): TelemetryCheckDto {
  const regionParsed = monitorRegionSchema.safeParse(check.region);
  const region = regionParsed.success ? regionParsed.data : "ap-south-1";

  return {
    checkedAt: check.checkedAt.toISOString(),
    region,
    statusCode: check.statusCode,
    isUp: check.isUp,
    dnsMs: check.dnsMs,
    tcpMs: check.tcpMs,
    tlsMs: check.tlsMs,
    ttfbMs: check.ttfbMs,
    totalMs: check.totalMs,
    errorCode: check.errorCode,
    errorMessage: check.errorMessage,
  };
}
