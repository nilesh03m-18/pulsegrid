import { describe, expect, it } from "vitest";
import { QUEUE_NAMES, parseHealthResponse } from "./index.js";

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
});
