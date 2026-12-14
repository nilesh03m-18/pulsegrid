import type {
  IncidentResponse,
  LiveTelemetryCheckEvent,
  LiveTelemetryIncidentEvent,
  MonitorResponse,
  MonitorTelemetryResponse,
  TelemetryCheckDto,
  TelemetrySeriesPoint,
  TelemetrySummary,
} from "@pulsegrid/shared";

export interface FleetKpis {
  readonly fleetUptimePercent: number | null;
  readonly fleetP95Ms: number | null;
  readonly activeMonitors: number;
  readonly totalMonitors: number;
  readonly openIncidents: number;
}

export function computeFleetKpis(
  monitors: readonly MonitorResponse[],
  telemetryByMonitorId: Readonly<Record<string, MonitorTelemetryResponse>>,
): FleetKpis {
  let totalSamples = 0;
  let totalUp = 0;
  let p95Sum = 0;
  let p95Count = 0;
  let activeMonitors = 0;
  let openIncidents = 0;

  for (const monitor of monitors) {
    if (!monitor.isPaused) {
      activeMonitors += 1;
    }
    if (monitor.activeIncidentId !== null) {
      openIncidents += 1;
    }

    const telemetry = telemetryByMonitorId[monitor.id];
    if (telemetry === undefined) {
      continue;
    }

    totalSamples += telemetry.summary.sampleCount;
    totalUp += telemetry.summary.upCount;

    if (!monitor.isPaused && telemetry.summary.p95Ms !== null) {
      p95Sum += telemetry.summary.p95Ms;
      p95Count += 1;
    }
  }

  return {
    fleetUptimePercent:
      totalSamples > 0 ? (totalUp / totalSamples) * 100 : null,
    fleetP95Ms: p95Count > 0 ? p95Sum / p95Count : null,
    activeMonitors,
    totalMonitors: monitors.length,
    openIncidents,
  };
}

export type WaterfallPhaseKey = "dns" | "tcp" | "tls" | "ttfb" | "total";

export interface WaterfallInput {
  readonly dnsMs: number | null;
  readonly tcpMs: number | null;
  readonly tlsMs: number | null;
  readonly ttfbMs: number | null;
  readonly totalMs: number | null;
}

export interface WaterfallSegment {
  readonly key: WaterfallPhaseKey;
  readonly label: string;
  readonly valueMs: number | null;
  readonly offsetPct: number;
  readonly widthPct: number;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  if (value > 100) {
    return 100;
  }
  return value;
}

/**
 * Normalizes both seeded telemetry (where ttfbMs is server-wait delta and
 * dns + tcp + tls + ttfb ≈ totalMs) and live worker telemetry (where ttfbMs
 * is cumulative elapsed ms from probe start and totalMs >= ttfbMs).
 */
export function computeWaterfallSegments(
  input: WaterfallInput,
): readonly WaterfallSegment[] {
  const dns = input.dnsMs !== null ? Math.max(0, input.dnsMs) : 0;
  const tcp = input.tcpMs !== null ? Math.max(0, input.tcpMs) : 0;
  const tls = input.tlsMs !== null ? Math.max(0, input.tlsMs) : 0;
  const rawTtfb = input.ttfbMs !== null ? Math.max(0, input.ttfbMs) : null;
  const handshakesTotal = dns + tcp + tls;

  const isCumulativeTtfb =
    rawTtfb !== null &&
    input.totalMs !== null &&
    handshakesTotal + rawTtfb > input.totalMs * 1.15 &&
    rawTtfb >= handshakesTotal;

  const serverWait =
    rawTtfb === null
      ? 0
      : isCumulativeTtfb
        ? Math.max(0, rawTtfb - handshakesTotal)
        : rawTtfb;

  const computedTotal = Math.max(
    input.totalMs ?? 0,
    handshakesTotal + serverWait,
    1,
  );

  const dnsOffset = 0;
  const dnsWidth = clampPct((dns / computedTotal) * 100);

  const tcpOffset = dnsWidth;
  const tcpWidth = clampPct((tcp / computedTotal) * 100);

  const tlsOffset = clampPct(tcpOffset + tcpWidth);
  const tlsWidth = clampPct((tls / computedTotal) * 100);

  const ttfbOffset = clampPct(tlsOffset + tlsWidth);
  const ttfbWidth = clampPct(
    Math.min(100 - ttfbOffset, (serverWait / computedTotal) * 100),
  );

  return [
    {
      key: "dns",
      label: "DNS LOOKUP",
      valueMs: input.dnsMs,
      offsetPct: dnsOffset,
      widthPct: input.dnsMs !== null && input.dnsMs > 0 ? Math.max(1.5, dnsWidth) : 0,
    },
    {
      key: "tcp",
      label: "TCP CONNECT",
      valueMs: input.tcpMs,
      offsetPct: tcpOffset,
      widthPct: input.tcpMs !== null && input.tcpMs > 0 ? Math.max(1.5, tcpWidth) : 0,
    },
    {
      key: "tls",
      label: "TLS HANDSHAKE",
      valueMs: input.tlsMs,
      offsetPct: tlsOffset,
      widthPct: input.tlsMs !== null && input.tlsMs > 0 ? Math.max(1.5, tlsWidth) : 0,
    },
    {
      key: "ttfb",
      label: "TTFB / WAIT",
      valueMs: input.ttfbMs,
      offsetPct: ttfbOffset,
      widthPct:
        input.ttfbMs !== null && serverWait > 0 ? Math.max(1.5, ttfbWidth) : 0,
    },
    {
      key: "total",
      label: "TOTAL DURATION",
      valueMs: input.totalMs,
      offsetPct: 0,
      widthPct: input.totalMs !== null ? 100 : 0,
    },
  ];
}

export interface LatencyChartPoint {
  readonly index: number;
  readonly x: number;
  readonly yAvg: number;
  readonly yMin: number;
  readonly yMax: number;
  readonly bucket: string;
  readonly avgTotalMs: number;
  readonly minTotalMs: number;
  readonly maxTotalMs: number;
  readonly totalChecks: number;
  readonly upChecks: number;
  readonly uptimePercent: number | null;
  readonly hasFailures: boolean;
}

export interface LatencyChartMarker {
  readonly label: "P50" | "P95" | "P99";
  readonly valueMs: number;
  readonly y: number;
  readonly color: string;
}

export interface LatencyChartTick {
  readonly valueMs: number;
  readonly y: number;
}

export interface LatencyChartModel {
  readonly width: number;
  readonly height: number;
  readonly padLeft: number;
  readonly padRight: number;
  readonly padTop: number;
  readonly padBottom: number;
  readonly yMaxMs: number;
  readonly points: readonly LatencyChartPoint[];
  readonly polylinePoints: string;
  readonly envelopePolygon: string;
  readonly markers: readonly LatencyChartMarker[];
  readonly yTicks: readonly LatencyChartTick[];
}

export function computeLatencyChartModel(params: {
  readonly series: readonly TelemetrySeriesPoint[];
  readonly summary: TelemetrySummary;
  readonly width?: number;
  readonly height?: number;
}): LatencyChartModel {
  const width = params.width ?? 860;
  const height = params.height ?? 260;
  const padLeft = 54;
  const padRight = 56;
  const padTop = 18;
  const padBottom = 30;
  const plotWidth = Math.max(1, width - padLeft - padRight);
  const plotHeight = Math.max(1, height - padTop - padBottom);

  const validBuckets = params.series.filter(
    (point) => point.avgTotalMs !== null,
  );

  let maxDataMs = 100;
  for (const point of validBuckets) {
    const candidate = point.maxTotalMs ?? point.avgTotalMs ?? 0;
    if (candidate > maxDataMs) {
      maxDataMs = candidate;
    }
  }

  for (const percentile of [
    params.summary.p50Ms,
    params.summary.p95Ms,
    params.summary.p99Ms,
  ]) {
    if (percentile !== null && percentile > maxDataMs) {
      maxDataMs = percentile;
    }
  }

  const yMaxMs = Math.max(50, Math.ceil((maxDataMs * 1.15) / 25) * 25);

  const toY = (ms: number): number => {
    const clamped = Math.max(0, Math.min(yMaxMs, ms));
    return padTop + plotHeight - (clamped / yMaxMs) * plotHeight;
  };

  const count = validBuckets.length;
  const points: LatencyChartPoint[] = validBuckets.map((point, index) => {
    const x =
      count === 1
        ? padLeft + plotWidth / 2
        : padLeft + (index / Math.max(1, count - 1)) * plotWidth;
    const avgMs = point.avgTotalMs ?? 0;
    const minMs = point.minTotalMs ?? avgMs;
    const maxMs = point.maxTotalMs ?? avgMs;

    return {
      index,
      x: Number(x.toFixed(2)),
      yAvg: Number(toY(avgMs).toFixed(2)),
      yMin: Number(toY(minMs).toFixed(2)),
      yMax: Number(toY(maxMs).toFixed(2)),
      bucket: point.bucket,
      avgTotalMs: avgMs,
      minTotalMs: minMs,
      maxTotalMs: maxMs,
      totalChecks: point.totalChecks,
      upChecks: point.upChecks,
      uptimePercent: point.uptimePercent,
      hasFailures: point.upChecks < point.totalChecks,
    };
  });

  const polylinePoints = points.map((p) => `${String(p.x)},${String(p.yAvg)}`).join(" ");

  const envelopePolygon =
    points.length > 1
      ? [
          ...points.map((p) => `${String(p.x)},${String(p.yMax)}`),
          ...[...points].reverse().map((p) => `${String(p.x)},${String(p.yMin)}`),
        ].join(" ")
      : "";

  const markers: LatencyChartMarker[] = [];
  if (params.summary.p50Ms !== null) {
    markers.push({
      label: "P50",
      valueMs: params.summary.p50Ms,
      y: Number(toY(params.summary.p50Ms).toFixed(2)),
      color: "#10B981",
    });
  }
  if (params.summary.p95Ms !== null) {
    markers.push({
      label: "P95",
      valueMs: params.summary.p95Ms,
      y: Number(toY(params.summary.p95Ms).toFixed(2)),
      color: "#F59E0B",
    });
  }
  if (params.summary.p99Ms !== null) {
    markers.push({
      label: "P99",
      valueMs: params.summary.p99Ms,
      y: Number(toY(params.summary.p99Ms).toFixed(2)),
      color: "#EF4444",
    });
  }

  const yTicks: LatencyChartTick[] = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const valueMs = Math.round(yMaxMs * ratio);
    return {
      valueMs,
      y: Number(toY(valueMs).toFixed(2)),
    };
  });

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    yMaxMs,
    points,
    polylinePoints,
    envelopePolygon,
    markers,
    yTicks,
  };
}

export function mapLiveCheckToDto(
  event: LiveTelemetryCheckEvent,
): TelemetryCheckDto {
  return {
    checkedAt: event.checkedAt,
    region: event.region,
    statusCode: event.statusCode,
    isUp: event.isUp,
    dnsMs: event.dnsMs,
    tcpMs: event.tcpMs,
    tlsMs: event.tlsMs,
    ttfbMs: event.ttfbMs,
    totalMs: event.totalMs,
    errorCode: event.errorCode,
    errorMessage: event.errorMessage,
  };
}

export function applyLiveCheckToMonitors(
  monitors: readonly MonitorResponse[],
  event: LiveTelemetryCheckEvent,
): MonitorResponse[] {
  return monitors.map((monitor) => {
    if (monitor.id !== event.monitorId) {
      return monitor;
    }

    const nextStatus = monitor.isPaused
      ? "PAUSED"
      : monitor.activeIncidentId !== null
        ? "DOWN"
        : event.isUp
          ? "UP"
          : "DOWN";

    return {
      ...monitor,
      status: nextStatus,
      lastCheckedAt: event.checkedAt,
      lastLatencyMs: event.totalMs,
      lastStatusCode: event.statusCode,
    };
  });
}

export function applyLiveIncidentToMonitors(
  monitors: readonly MonitorResponse[],
  event: LiveTelemetryIncidentEvent,
): MonitorResponse[] {
  return monitors.map((monitor) => {
    if (monitor.id !== event.monitorId) {
      return monitor;
    }

    if (event.transition === "OPEN") {
      return {
        ...monitor,
        activeIncidentId: event.incidentId,
        status: monitor.isPaused ? "PAUSED" : "DOWN",
      };
    }

    return {
      ...monitor,
      activeIncidentId: null,
      status: monitor.isPaused ? "PAUSED" : "UP",
    };
  });
}

export function prependLiveCheckToRecent(
  recentChecks: readonly TelemetryCheckDto[],
  event: LiveTelemetryCheckEvent,
  maxRows = 50,
): TelemetryCheckDto[] {
  const nextDto = mapLiveCheckToDto(event);
  const filtered = recentChecks.filter(
    (item) =>
      !(item.checkedAt === nextDto.checkedAt && item.region === nextDto.region),
  );
  return [nextDto, ...filtered].slice(0, maxRows);
}

export function applyLiveIncidentToList(
  incidents: readonly IncidentResponse[],
  event: LiveTelemetryIncidentEvent,
): IncidentResponse[] {
  const existingIndex = incidents.findIndex(
    (item) => item.id === event.incidentId,
  );
  const nextItem: IncidentResponse = {
    id: event.incidentId,
    monitorId: event.monitorId,
    status: event.status,
    startedAt: event.startedAt,
    resolvedAt: event.resolvedAt,
    causeSummary: event.causeSummary,
    affectedRegions: [...event.affectedRegions],
  };

  if (existingIndex === -1) {
    return [nextItem, ...incidents];
  }

  return incidents.map((item, idx) => (idx === existingIndex ? nextItem : item));
}
