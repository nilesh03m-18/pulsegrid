import { describe, expect, it } from "vitest";
import { ALERT_QUEUE_NAME, getProbeQueueName } from "@pulsegrid/shared";
import { createWorkerConfig } from "./worker.js";

describe("@pulsegrid/worker runtime config", () => {
  it("registers region-scoped probe queue and alert queue with safe defaults", () => {
    const config = createWorkerConfig({}, []);
    expect(config).toMatchObject({
      service: "worker",
      region: "ap-south-1",
      queues: [getProbeQueueName("ap-south-1"), ALERT_QUEUE_NAME],
      concurrency: 10,
      alertConcurrency: 5,
      enableScheduler: true,
      enableAlertWorker: true,
      schedulerSyncIntervalMs: 30_000,
      redisUrl: "redis://localhost:6379",
      allowLocalTargets: false,
    });
  });

  it("allows CLI --region flag to override WORKER_REGION env var", () => {
    const config = createWorkerConfig(
      {
        WORKER_REGION: "ap-south-1",
        ENABLE_SCHEDULER: "false",
        ENABLE_ALERT_WORKER: "false",
      },
      ["--region=us-east-1"],
    );

    expect(config.region).toBe("us-east-1");
    expect(config.queues).toEqual(["probe-us-east-1", "alert-jobs"]);
    expect(config.enableScheduler).toBe(false);
    expect(config.enableAlertWorker).toBe(false);
  });

  it("falls back to default concurrency when given invalid env values", () => {
    const config = createWorkerConfig(
      {
        WORKER_CONCURRENCY: "-5",
        ALERT_WORKER_CONCURRENCY: "0",
      },
      [],
    );
    expect(config.concurrency).toBe(10);
    expect(config.alertConcurrency).toBe(5);
  });

  it("rejects unknown worker regions", () => {
    expect(() =>
      createWorkerConfig({ WORKER_REGION: "mars-west-1" }, []),
    ).toThrow();
  });
});
