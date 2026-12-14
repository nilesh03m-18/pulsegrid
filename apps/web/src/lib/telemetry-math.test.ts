import type {
  IncidentResponse,
  LiveTelemetryCheckEvent,
  LiveTelemetryIncidentEvent,
  MonitorResponse,
  MonitorTelemetryResponse,
} from "@pulsegrid/shared";
import { describe, expect, it } from "vitest";
import {
  applyLiveCheckToMonitors,
  applyLiveIncidentToList,
  applyLiveIncidentToMonitors,
  computeFleetKpis,
  computeLatencyChartModel,
  computeWaterfallSegments,
  prependLiveCheckToRecent,
} from "./telemetry-math";

const BASE_MONITOR: MonitorResponse = {
  id: "20000000-0000-4000-8000-000000000001",
  name: "GitHub API",
  url: "https://api.github.com/status",
  method: "GET",
  headersJson: {},
  expectedStatus: 200,
  intervalSeconds: 60,
  timeoutMs: 8000,
  regions: ["ap-south-1", "us-east-1"],
  failureThreshold: 3,
  isPaused: false,
  slug: "github-api",
  isPublic: true,
  createdAt: "2026-12-13T00:00:00.000Z",
  alertChannelIds: [],
  status: "UP",
  activeIncidentId: null,
  lastCheckedAt: "2026-12-14T00:00:00.000Z",
  lastLatencyMs: 180,
  lastStatusCode: 200,
};

function makeTelemetry(
  monitorId: string,
  overrides: Partial<MonitorTelemetryResponse["summary"]>,
): MonitorTelemetryResponse {
  return {
    monitorId,
    range: "24h",
    from: "2026-12-13T00:00:00.000Z",
    to: "2026-12-14T00:00:00.000Z",
    summary: {
      sampleCount: 100,
      upCount: 100,
      uptimePercent: 100,
      avgMs: 150,
      minMs: 90,
      maxMs: 320,
      p50Ms: 140,
      p95Ms: 260,
      p99Ms: 310,
      ...overrides,
    },
    waterfall: {
      avgDnsMs: 10,
      avgTcpMs: 25,
      avgTlsMs: 40,
      avgTtfbMs: 75,
      avgTotalMs: 150,
    },
    regions: [],
    series: [
      {
        bucket: "2026-12-14T00:00:00.000Z",
        totalChecks: 10,
        upChecks: 10,
        uptimePercent: 100,
        avgTotalMs: 140,
        minTotalMs: 100,
        maxTotalMs: 220,
      },
      {
        bucket: "2026-12-14T01:00:00.000Z",
        totalChecks: 10,
        upChecks: 9,
        uptimePercent: 90,
        avgTotalMs: 210,
        minTotalMs: 120,
        maxTotalMs: 320,
      },
    ],
    recentChecks: [],
  };
}

describe("telemetry-math", () => {
  it("computes weighted fleet KPIs across active and paused monitors", () => {
    const monitorA = BASE_MONITOR;
    const monitorB: MonitorResponse = {
      ...BASE_MONITOR,
      id: "20000000-0000-4000-8000-000000000002",
      name: "Flaky API",
      activeIncidentId: "30000000-0000-4000-8000-000000000001",
      status: "DOWN",
    };
    const monitorPaused: MonitorResponse = {
      ...BASE_MONITOR,
      id: "20000000-0000-4000-8000-000000000003",
      name: "Paused Target",
      isPaused: true,
      status: "PAUSED",
    };

    const telemetryMap = {
      [monitorA.id]: makeTelemetry(monitorA.id, {
        sampleCount: 100,
        upCount: 100,
        p95Ms: 200,
      }),
      [monitorB.id]: makeTelemetry(monitorB.id, {
        sampleCount: 100,
        upCount: 90,
        p95Ms: 400,
      }),
      [monitorPaused.id]: makeTelemetry(monitorPaused.id, {
        sampleCount: 0,
        upCount: 0,
        p95Ms: 999,
      }),
    };

    const kpis = computeFleetKpis([monitorA, monitorB, monitorPaused], telemetryMap);
    expect(kpis.fleetUptimePercent).toBeCloseTo(95, 5);
    expect(kpis.fleetP95Ms).toBeCloseTo(300, 5);
    expect(kpis.activeMonitors).toBe(2);
    expect(kpis.totalMonitors).toBe(3);
    expect(kpis.openIncidents).toBe(1);
  });

  it("normalizes waterfall bars cleanly for both seeded delta-TTFB and live cumulative-TTFB", () => {
    const seeded = computeWaterfallSegments({
      dnsMs: 10,
      tcpMs: 20,
      tlsMs: 30,
      ttfbMs: 40,
      totalMs: 100,
    });
    expect(seeded.map((s) => s.key)).toEqual(["dns", "tcp", "tls", "ttfb", "total"]);
    expect(seeded[0]?.offsetPct).toBe(0);
    expect(seeded[0]?.widthPct).toBe(10);
    expect(seeded[1]?.offsetPct).toBe(10);
    expect(seeded[2]?.offsetPct).toBe(30);
    expect(seeded[3]?.offsetPct).toBe(60);
    expect(seeded[3]?.widthPct).toBe(40);
    expect(seeded[4]?.widthPct).toBe(100);

    // Live probe where ttfbMs (95ms) includes dns(10) + tcp(20) + tls(30) + wait(35)
    const live = computeWaterfallSegments({
      dnsMs: 10,
      tcpMs: 20,
      tlsMs: 30,
      ttfbMs: 95,
      totalMs: 100,
    });
    const ttfbSeg = live[3];
    expect(ttfbSeg).toBeDefined();
    if (ttfbSeg === undefined) {
      throw new Error("Expected ttfb segment");
    }
    expect(ttfbSeg.offsetPct).toBe(60);
    expect(ttfbSeg.offsetPct + ttfbSeg.widthPct).toBeLessThanOrEqual(100);
  });

  it("builds SVG chart coordinates and percentile rails within bounds", () => {
    const telemetry = makeTelemetry(BASE_MONITOR.id, {});
    const chart = computeLatencyChartModel({
      series: telemetry.series,
      summary: telemetry.summary,
    });

    expect(chart.points).toHaveLength(2);
    expect(chart.points[1]?.hasFailures).toBe(true);
    expect(chart.markers.map((m) => m.label)).toEqual(["P50", "P95", "P99"]);
    expect(chart.yMaxMs).toBeGreaterThanOrEqual(320);
  });

  it("applies live SSE check and incident transition events cleanly", () => {
    const checkEvent: LiveTelemetryCheckEvent = {
      type: "check",
      monitorId: BASE_MONITOR.id,
      region: "ap-south-1",
      checkedAt: "2026-12-14T02:00:00.000Z",
      statusCode: 200,
      isUp: true,
      dnsMs: 8,
      tcpMs: 18,
      tlsMs: 28,
      ttfbMs: 110,
      totalMs: 115,
      errorCode: null,
      errorMessage: null,
      consecutiveFailures: 0,
    };

    const updatedMonitors = applyLiveCheckToMonitors([BASE_MONITOR], checkEvent);
    expect(updatedMonitors[0]?.lastLatencyMs).toBe(115);
    expect(updatedMonitors[0]?.lastCheckedAt).toBe("2026-12-14T02:00:00.000Z");

    const recent = prependLiveCheckToRecent([], checkEvent, 50);
    expect(recent).toHaveLength(1);
    expect(recent[0]?.totalMs).toBe(115);

    const openIncidentEvent: LiveTelemetryIncidentEvent = {
      type: "incident_transition",
      monitorId: BASE_MONITOR.id,
      incidentId: "30000000-0000-4000-8000-000000000099",
      transition: "OPEN",
      status: "OPEN",
      region: "ap-south-1",
      affectedRegions: ["ap-south-1"],
      causeSummary: "3 consecutive failures (HTTP 503)",
      startedAt: "2026-12-14T02:05:00.000Z",
      resolvedAt: null,
      occurredAt: "2026-12-14T02:05:00.000Z",
    };

    const downMonitors = applyLiveIncidentToMonitors(updatedMonitors, openIncidentEvent);
    expect(downMonitors[0]?.status).toBe("DOWN");
    expect(downMonitors[0]?.activeIncidentId).toBe(openIncidentEvent.incidentId);

    const initialIncidents: IncidentResponse[] = [];
    const openedList = applyLiveIncidentToList(initialIncidents, openIncidentEvent);
    expect(openedList).toHaveLength(1);
    expect(openedList[0]?.status).toBe("OPEN");

    const resolvedEvent: LiveTelemetryIncidentEvent = {
      ...openIncidentEvent,
      transition: "RESOLVED",
      status: "RESOLVED",
      resolvedAt: "2026-12-14T02:09:00.000Z",
      occurredAt: "2026-12-14T02:09:00.000Z",
    };
    const recoveredMonitors = applyLiveIncidentToMonitors(downMonitors, resolvedEvent);
    expect(recoveredMonitors[0]?.status).toBe("UP");
    expect(recoveredMonitors[0]?.activeIncidentId).toBeNull();

    const resolvedList = applyLiveIncidentToList(openedList, resolvedEvent);
    expect(resolvedList).toHaveLength(1);
    expect(resolvedList[0]?.status).toBe("RESOLVED");
  });
});
