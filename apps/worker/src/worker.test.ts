import { describe, expect, it } from "vitest";
import { QUEUE_NAMES } from "@pulsegrid/shared";
import { createWorkerConfig } from "./worker.js";

describe("@pulsegrid/worker starter config", () => {
  it("registers the canonical probe and alert queues with safe defaults", () => {
    const config = createWorkerConfig({});
    expect(config).toEqual({
      service: "worker",
      queues: [QUEUE_NAMES.probe, QUEUE_NAMES.alert],
      concurrency: 10,
      redisUrl: "redis://localhost:6379",
    });
  });

  it("falls back to default concurrency when given invalid env values", () => {
    const config = createWorkerConfig({ WORKER_CONCURRENCY: "-5" });
    expect(config.concurrency).toBe(10);
  });
});
