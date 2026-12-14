import { describe, expect, it } from "vitest";
import {
  ALERT_CHANNEL_TYPES,
  ALERT_QUEUE_NAME,
  INCIDENT_STATUSES,
  MONITOR_HTTP_METHODS,
  MONITOR_LIVE_CHANNEL_PATTERN,
  MONITOR_REGIONS,
  PROBE_JOB_NAME,
  PROBE_QUEUE_NAMES,
  QUEUE_NAMES,
  alertChannelResponseSchema,
  alertChannelTypeSchema,
  alertJobPayloadSchema,
  createMonitorBodySchema,
  getMonitorFailureKey,
  getMonitorLiveChannel,
  getProbeQueueName,
  getProbeSchedulerId,
  incidentStatusSchema,
  liveTelemetryEventSchema,
  monitorHttpMethodSchema,
  monitorRegionSchema,
  parseHealthResponse,
  probeJobPayloadSchema,
  publicStatusResponseSchema,
  telemetryQuerySchema,
} from "./index.js";

describe("@pulsegrid/shared starter contracts", () => {
  it("exposes colon-free region-scoped probe queues and alert queue names", () => {
    expect(PROBE_QUEUE_NAMES).toEqual({
      "ap-south-1": "probe-ap-south-1",
      "us-east-1": "probe-us-east-1",
      "eu-central-1": "probe-eu-central-1",
    });
    expect(ALERT_QUEUE_NAME).toBe("alert-jobs");
    expect(QUEUE_NAMES).toEqual({
      probeApSouth1: "probe-ap-south-1",
      probeUsEast1: "probe-us-east-1",
      probeEuCentral1: "probe-eu-central-1",
      alert: "alert-jobs",
    });

    for (const queueName of Object.values(QUEUE_NAMES)) {
      expect(queueName.includes(":")).toBe(false);
    }

    const monitorId = "00000000-0000-4000-8000-000000000101";
    expect(getProbeQueueName("us-east-1")).toBe("probe-us-east-1");
    expect(getProbeSchedulerId(monitorId, "ap-south-1")).toBe(
      `monitor-${monitorId}-ap-south-1`,
    );
    expect(getMonitorLiveChannel(monitorId)).toBe(
      `telemetry:live:${monitorId}`,
    );
    expect(getMonitorFailureKey(monitorId)).toBe(
      `monitor:failures:${monitorId}`,
    );
    expect(PROBE_JOB_NAME).toBe("execute-probe");
    expect(MONITOR_LIVE_CHANNEL_PATTERN).toBe("telemetry:live:*");
  });

  it("validates a well-formed health response payload", () => {
    const parsed = parseHealthResponse({ status: "ok", service: "api" });
    expect(parsed).toEqual({ status: "ok", service: "api" });
  });

  it("rejects malformed health response payloads", () => {
    expect(() =>
      parseHealthResponse({ status: "down", service: "unknown" }),
    ).toThrow();
  });

  it("exposes canonical domain enums and Zod parsers", () => {
    expect(INCIDENT_STATUSES).toEqual(["OPEN", "ACKNOWLEDGED", "RESOLVED"]);
    expect(ALERT_CHANNEL_TYPES).toEqual(["WEBHOOK", "DISCORD", "SLACK"]);
    expect(MONITOR_HTTP_METHODS).toEqual([
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
    ]);
    expect(MONITOR_REGIONS).toEqual([
      "ap-south-1",
      "us-east-1",
      "eu-central-1",
    ]);

    expect(incidentStatusSchema.parse("OPEN")).toBe("OPEN");
    expect(alertChannelTypeSchema.parse("DISCORD")).toBe("DISCORD");
    expect(monitorHttpMethodSchema.parse("HEAD")).toBe("HEAD");
    expect(monitorRegionSchema.parse("ap-south-1")).toBe("ap-south-1");
    expect(() => incidentStatusSchema.parse("CLOSED")).toThrow();
  });

  it("validates probe, alert, and live Pub/Sub telemetry schemas", () => {
    const monitorId = "00000000-0000-4000-8000-000000000101";
    const incidentId = "00000000-0000-4000-8000-000000000201";
    const channelId = "00000000-0000-4000-8000-000000000301";
    const eventId = "00000000-0000-4000-8000-000000000401";
    const nowIso = "2026-12-13T18:00:00.000Z";

    expect(
      probeJobPayloadSchema.parse({
        monitorId,
        region: "ap-south-1",
      }),
    ).toEqual({
      monitorId,
      region: "ap-south-1",
    });

    expect(
      alertJobPayloadSchema.parse({
        eventId,
        incidentId,
        monitorId,
        monitorName: "GitHub API",
        monitorUrl: "https://api.github.com/status",
        alertChannelId: channelId,
        channelType: "WEBHOOK",
        transition: "OPEN",
        region: "ap-south-1",
        affectedRegions: ["ap-south-1"],
        causeSummary: "HTTP 503",
        occurredAt: nowIso,
        startedAt: nowIso,
        resolvedAt: null,
      }).transition,
    ).toBe("OPEN");

    expect(
      liveTelemetryEventSchema.parse({
        type: "check",
        monitorId,
        region: "ap-south-1",
        checkedAt: nowIso,
        statusCode: 200,
        isUp: true,
        dnsMs: 4,
        tcpMs: 8,
        tlsMs: 14,
        ttfbMs: 32,
        totalMs: 35,
        errorCode: null,
        errorMessage: null,
        consecutiveFailures: 0,
      }).type,
    ).toBe("check");
  });

  it("validates Phase 4 REST API schemas and strips private fields on public status", () => {
    const createParsed = createMonitorBodySchema.parse({
      name: "Core Payments API",
      url: "https://api.example.com/health",
    });
    expect(createParsed.method).toBe("GET");
    expect(createParsed.regions).toEqual(["ap-south-1"]);
    expect(createParsed.intervalSeconds).toBe(60);

    expect(() =>
      createMonitorBodySchema.parse({
        name: "Bad Dupes",
        url: "https://api.example.com/health",
        regions: ["ap-south-1", "ap-south-1"],
      }),
    ).toThrow();

    expect(telemetryQuerySchema.parse({}).range).toBe("24h");
    expect(telemetryQuerySchema.parse({ range: "30d" }).range).toBe("30d");
    expect(() => telemetryQuerySchema.parse({ range: "90d" })).toThrow();

    const channelDto = alertChannelResponseSchema.parse({
      id: "00000000-0000-4000-8000-000000000301",
      type: "WEBHOOK",
      targetUrl: "https://hooks.example.com/alert",
      hasSecret: true,
      isEnabled: true,
      createdAt: "2026-12-14T00:00:00.000Z",
    });
    expect(channelDto.hasSecret).toBe(true);

    const monitorSummary = {
      id: "00000000-0000-4000-8000-000000000101",
      name: "GitHub API",
      slug: "github-api",
      method: "GET",
      regions: ["ap-south-1", "us-east-1"],
      intervalSeconds: 60,
      isPaused: false,
      operationalStatus: "OPERATIONAL",
      uptime90dPercent: 99.95,
      lastCheckedAt: "2026-12-14T00:00:00.000Z",
      lastLatencyMs: 42,
      headersJson: { Authorization: "Bearer secret" },
      userId: "10000000-0000-4000-8000-000000000001",
    };

    const publicParsed = publicStatusResponseSchema.parse({
      slug: "github-api",
      overallStatus: "OPERATIONAL",
      updatedAt: "2026-12-14T00:00:00.000Z",
      monitor: monitorSummary,
      monitors: [monitorSummary],
      dailyUptime: [
        {
          date: "2026-12-14",
          totalChecks: 10,
          upChecks: 10,
          uptimePercent: 100,
          status: "OPERATIONAL",
        },
      ],
      incidents: [],
    });

    expect("headersJson" in publicParsed.monitor).toBe(false);
    expect("userId" in publicParsed.monitor).toBe(false);
  });
});
