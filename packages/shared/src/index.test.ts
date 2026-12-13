import { describe, expect, it } from "vitest";
import {
  ALERT_CHANNEL_TYPES,
  INCIDENT_STATUSES,
  MONITOR_HTTP_METHODS,
  MONITOR_REGIONS,
  QUEUE_NAMES,
  alertChannelTypeSchema,
  incidentStatusSchema,
  monitorHttpMethodSchema,
  monitorRegionSchema,
  parseHealthResponse,
} from "./index.js";

describe("@pulsegrid/shared starter contracts", () => {
  it("exposes canonical BullMQ queue names", () => {
    expect(QUEUE_NAMES.probe).toBe("pulsegrid:probe");
    expect(QUEUE_NAMES.alert).toBe("pulsegrid:alert");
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
});
