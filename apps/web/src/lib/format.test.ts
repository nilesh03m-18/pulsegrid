import { describe, expect, it } from "vitest";
import {
  formatDurationBetween,
  formatLatencyMs,
  formatLatencyNumber,
  formatUptimePercent,
  formatUtcShort,
  formatUtcTimeOnly,
  formatUtcTimestamp,
} from "./format";

describe("formatters", () => {
  it("formats ISO timestamps deterministically in UTC", () => {
    const iso = "2026-12-14T09:05:07.123Z";
    expect(formatUtcTimestamp(iso)).toBe("2026-12-14 09:05:07 UTC");
    expect(formatUtcShort(iso)).toBe("12-14 09:05");
    expect(formatUtcTimeOnly(iso)).toBe("09:05:07");
  });

  it("handles null, undefined, and invalid timestamps safely", () => {
    expect(formatUtcTimestamp(null)).toBe("--");
    expect(formatUtcTimestamp(undefined)).toBe("--");
    expect(formatUtcTimestamp("not-a-date")).toBe("--");
    expect(formatUtcShort(null)).toBe("--");
    expect(formatUtcTimeOnly("")).toBe("--");
  });

  it("formats latency, uptime percentages, and incident durations", () => {
    expect(formatLatencyMs(184.6)).toBe("185 ms");
    expect(formatLatencyMs(null)).toBe("--");
    expect(formatLatencyNumber(42.2)).toBe("42");
    expect(formatUptimePercent(99.954)).toBe("99.95%");
    expect(formatUptimePercent(null)).toBe("--");

    expect(
      formatDurationBetween("2026-12-14T08:00:00Z", null),
    ).toBe("ACTIVE");
    expect(
      formatDurationBetween("2026-12-14T08:00:00Z", "2026-12-14T08:00:45Z"),
    ).toBe("45s");
    expect(
      formatDurationBetween("2026-12-14T08:00:00Z", "2026-12-14T08:12:30Z"),
    ).toBe("12m 30s");
    expect(
      formatDurationBetween("2026-12-14T08:00:00Z", "2026-12-14T10:15:00Z"),
    ).toBe("2h 15m");
  });
});
