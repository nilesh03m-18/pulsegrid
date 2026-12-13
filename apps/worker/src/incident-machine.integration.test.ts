import { randomUUID, timingSafeEqual } from "node:crypto";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEFAULT_TEST_DATABASE_URL,
  createDbClient,
  getMonitorById,
  loadWorkspaceEnv,
  runMigrations,
  type DbClientHandle,
} from "@pulsegrid/db";
import {
  getMonitorFailureKey,
  getMonitorLiveChannel,
  getProbeSchedulerId,
  liveTelemetryEventSchema,
  type LiveTelemetryEvent,
} from "@pulsegrid/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createAlertWorker,
  formatAlertPayload,
  signAlertPayload,
} from "./alert-worker.js";
import { processProbeOutcome } from "./incident-machine.js";
import type { ProbeResult } from "./probe.js";
import {
  createPulseGridQueues,
  createRedisConnection,
  type PulseGridQueues,
} from "./queues.js";
import { syncMonitorSchedulers } from "./scheduler.js";

interface CapturedWebhook {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawBody: string;
}

function buildProbeResult(
  overrides: Partial<ProbeResult> & { readonly isUp: boolean },
): ProbeResult {
  const isUp = overrides.isUp;
  return {
    checkedAt: overrides.checkedAt ?? new Date(),
    statusCode: overrides.statusCode !== undefined ? overrides.statusCode : isUp ? 200 : 503,
    isUp,
    dnsMs: overrides.dnsMs !== undefined ? overrides.dnsMs : 5,
    tcpMs: overrides.tcpMs !== undefined ? overrides.tcpMs : 10,
    tlsMs: overrides.tlsMs !== undefined ? overrides.tlsMs : 15,
    ttfbMs: overrides.ttfbMs !== undefined ? overrides.ttfbMs : 25,
    totalMs: overrides.totalMs ?? 45,
    errorCode:
      overrides.errorCode !== undefined
        ? overrides.errorCode
        : isUp
          ? null
          : "HTTP_503",
    errorMessage:
      overrides.errorMessage !== undefined
        ? overrides.errorMessage
        : isUp
          ? null
          : "Expected HTTP 200 but received 503",
    resolvedIp: overrides.resolvedIp !== undefined ? overrides.resolvedIp : "93.184.216.34",
    redirectCount: overrides.redirectCount ?? 0,
  };
}

function resolveWorkerTestDatabaseUrl(): string {
  const baseUrl =
    process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;
  const parsed = new URL(baseUrl);
  const rawDbName = parsed.pathname.replace(/^\//, "");
  if (!/^[a-zA-Z0-9_]+$/.test(rawDbName) || !rawDbName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL database "${rawDbName}" must end with "_test"`,
    );
  }
  const workerDbName = rawDbName.replace(/_test$/, "_worker_test");
  parsed.pathname = `/${workerDbName}`;
  return parsed.toString();
}

async function ensureTestDatabaseExists(testUrl: string): Promise<void> {
  const probeClient = createDbClient({ connectionString: testUrl });
  try {
    await probeClient.pool.query("SELECT 1");
    return;
  } catch {
    // Database might not exist yet; try creating via /postgres below.
  } finally {
    await probeClient.close();
  }

  const parsed = new URL(testUrl);
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || !dbName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL database "${dbName}" must end with "_test"`,
    );
  }

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";
  const adminClient = createDbClient({ connectionString: adminUrl.toString() });
  try {
    await adminClient.pool.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminClient.close();
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Condition not satisfied within ${String(timeoutMs)}ms`);
}

describe("@pulsegrid/worker scheduler, incident machine, and alert dispatcher integration", () => {
  const testPrefix = `pgtest-${randomUUID().slice(0, 8)}`;
  const userId = randomUUID();
  const monitorId = randomUUID();
  const alertChannelId = randomUUID();
  const webhookSecret = "pulsegrid_integration_hmac_secret";

  let dbHandle: DbClientHandle;
  let queueRedis: ReturnType<typeof createRedisConnection>;
  let commandRedis: ReturnType<typeof createRedisConnection>;
  let subscriberRedis: ReturnType<typeof createRedisConnection>;
  let alertWorkerRedis: ReturnType<typeof createRedisConnection>;
  let queues: PulseGridQueues;
  let webhookServer: Server;
  const capturedWebhooks: CapturedWebhook[] = [];

  beforeAll(async () => {
    loadWorkspaceEnv();
    const testDbUrl = resolveWorkerTestDatabaseUrl();
    const redisUrl = process.env["REDIS_URL"] ?? "redis://localhost:6379";

    await ensureTestDatabaseExists(testDbUrl);
    dbHandle = createDbClient({ connectionString: testDbUrl });
    await runMigrations(dbHandle.pool);

    webhookServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      req.on("end", () => {
        capturedWebhooks.push({
          headers: req.headers,
          rawBody: Buffer.concat(chunks).toString("utf8"),
        });
        res.statusCode = 200;
        res.end("ok");
      });
    });

    await new Promise<void>((resolve) => {
      webhookServer.listen(0, "127.0.0.1", () => resolve());
    });
    const webhookAddress = webhookServer.address() as AddressInfo;
    const webhookUrl = `http://127.0.0.1:${String(webhookAddress.port)}/webhook`;

    await dbHandle.pool.query(
      "INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)",
      [userId, `worker-test-${userId}@pulsegrid.test`, "scrypt$test$hash"],
    );

    await dbHandle.pool.query(
      `INSERT INTO monitors (
         id, user_id, name, url, method, headers_json, expected_status,
         interval_seconds, timeout_ms, regions, failure_threshold,
         is_paused, slug, is_public
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::text[], $11, $12, $13, $14)`,
      [
        monitorId,
        userId,
        "Integration Checkout Probe",
        "https://checkout.example.com/health",
        "GET",
        "{}",
        200,
        30,
        5_000,
        ["ap-south-1", "us-east-1"],
        3,
        false,
        `worker-test-${monitorId.slice(0, 8)}`,
        false,
      ],
    );

    await dbHandle.pool.query(
      `INSERT INTO alert_channels (id, user_id, type, target_url, secret, is_enabled)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [alertChannelId, userId, "WEBHOOK", webhookUrl, webhookSecret, true],
    );

    await dbHandle.pool.query(
      "INSERT INTO monitor_alerts (monitor_id, alert_channel_id) VALUES ($1, $2)",
      [monitorId, alertChannelId],
    );

    queueRedis = createRedisConnection(redisUrl);
    commandRedis = createRedisConnection(redisUrl);
    subscriberRedis = createRedisConnection(redisUrl);
    alertWorkerRedis = createRedisConnection(redisUrl);
    queues = createPulseGridQueues({
      connection: queueRedis,
      prefix: testPrefix,
    });
  });

  afterAll(async () => {
    if (queues !== undefined) {
      await queues.close();
    }

    if (commandRedis !== undefined) {
      await commandRedis.del(getMonitorFailureKey(monitorId));
      const keys = await commandRedis.keys(`${testPrefix}:*`);
      if (keys.length > 0) {
        await commandRedis.del(...keys);
      }
    }

    await Promise.all([
      queueRedis?.quit(),
      commandRedis?.quit(),
      subscriberRedis?.quit(),
      alertWorkerRedis?.quit(),
    ]);

    if (dbHandle !== undefined) {
      await dbHandle.pool.query("DELETE FROM users WHERE id = $1", [userId]);
      await dbHandle.close();
    }

    if (webhookServer !== undefined) {
      await new Promise<void>((resolve, reject) => {
        webhookServer.close((err) => {
          if (err !== undefined && err !== null) {
            reject(err);
            return;
          }
          resolve();
        });
      });
    }
  });

  it("syncs active monitors via BullMQ Job Schedulers idempotently and removes paused monitors", async () => {
    const firstSync = await syncMonitorSchedulers({
      db: dbHandle.db,
      probeQueues: queues.probeQueues,
    });
    expect(firstSync.upserted).toBeGreaterThanOrEqual(2);

    const apSchedulers1 = await queues.probeQueues["ap-south-1"].getJobSchedulers(
      0,
      -1,
    );
    const usSchedulers1 = await queues.probeQueues["us-east-1"].getJobSchedulers(
      0,
      -1,
    );
    const euSchedulers1 = await queues.probeQueues[
      "eu-central-1"
    ].getJobSchedulers(0, -1);

    const expectedApId = getProbeSchedulerId(monitorId, "ap-south-1");
    const expectedUsId = getProbeSchedulerId(monitorId, "us-east-1");
    const unexpectedEuId = getProbeSchedulerId(monitorId, "eu-central-1");

    expect(apSchedulers1.filter((s) => s.key === expectedApId)).toHaveLength(1);
    expect(usSchedulers1.filter((s) => s.key === expectedUsId)).toHaveLength(1);
    expect(
      euSchedulers1.filter((s) => s.key === unexpectedEuId),
    ).toHaveLength(0);

    // Second sync must produce zero duplicate schedules
    await syncMonitorSchedulers({
      db: dbHandle.db,
      probeQueues: queues.probeQueues,
    });

    const apSchedulers2 = await queues.probeQueues["ap-south-1"].getJobSchedulers(
      0,
      -1,
    );
    expect(apSchedulers2).toHaveLength(apSchedulers1.length);

    // Pause monitor -> next sync removes its schedules cleanly
    await dbHandle.pool.query(
      "UPDATE monitors SET is_paused = true WHERE id = $1",
      [monitorId],
    );

    const pausedSync = await syncMonitorSchedulers({
      db: dbHandle.db,
      probeQueues: queues.probeQueues,
    });
    expect(pausedSync.removed).toBeGreaterThanOrEqual(2);

    const apSchedulers3 = await queues.probeQueues["ap-south-1"].getJobSchedulers(
      0,
      -1,
    );
    expect(apSchedulers3.filter((s) => s.key === expectedApId)).toHaveLength(0);

    // Restore unpaused state for downstream state machine test
    await dbHandle.pool.query(
      "UPDATE monitors SET is_paused = false WHERE id = $1",
      [monitorId],
    );
  });

  it("enforces failure threshold, deduplicates incidents, auto-resolves on recovery, publishes Pub/Sub, and delivers signed alerts", async () => {
    const monitor = await getMonitorById(dbHandle.db, monitorId);
    expect(monitor).not.toBeNull();
    if (monitor === null) {
      return;
    }

    const receivedLiveEvents: LiveTelemetryEvent[] = [];
    const liveChannel = getMonitorLiveChannel(monitorId);
    subscriberRedis.on("message", (channel, message) => {
      if (channel === liveChannel) {
        const parsed = liveTelemetryEventSchema.parse(JSON.parse(message));
        receivedLiveEvents.push(parsed);
      }
    });
    await subscriberRedis.subscribe(liveChannel);

    // Failure #1 (threshold = 3): must NOT open incident or enqueue alert
    const f1 = await processProbeOutcome(
      {
        db: dbHandle.db,
        redis: commandRedis,
        alertQueue: queues.alertQueue,
      },
      monitor,
      "ap-south-1",
      buildProbeResult({
        isUp: false,
        statusCode: 503,
        errorCode: "HTTP_503",
        checkedAt: new Date("2026-12-13T18:00:00.000Z"),
      }),
    );
    expect(f1.transition).toBe("NONE");
    expect(f1.consecutiveFailures).toBe(1);
    expect(f1.incident).toBeNull();
    expect(f1.alertsEnqueued).toBe(0);

    // Failure #2: must NOT open incident or enqueue alert
    const f2 = await processProbeOutcome(
      {
        db: dbHandle.db,
        redis: commandRedis,
        alertQueue: queues.alertQueue,
      },
      monitor,
      "us-east-1",
      buildProbeResult({
        isUp: false,
        statusCode: null,
        errorCode: "ETIMEDOUT",
        errorMessage: "Probe timed out after 5000ms",
        checkedAt: new Date("2026-12-13T18:00:30.000Z"),
      }),
    );
    expect(f2.transition).toBe("NONE");
    expect(f2.consecutiveFailures).toBe(2);
    expect(f2.incident).toBeNull();
    expect(f2.alertsEnqueued).toBe(0);

    const incidentsBeforeThreshold = await dbHandle.pool.query(
      "SELECT id FROM incidents WHERE monitor_id = $1",
      [monitorId],
    );
    expect(incidentsBeforeThreshold.rows).toHaveLength(0);

    // Failure #3: reaches failureThreshold (3) -> opens incident & enqueues 1 OPEN alert
    const f3 = await processProbeOutcome(
      {
        db: dbHandle.db,
        redis: commandRedis,
        alertQueue: queues.alertQueue,
      },
      monitor,
      "ap-south-1",
      buildProbeResult({
        isUp: false,
        statusCode: 503,
        errorCode: "HTTP_503",
        checkedAt: new Date("2026-12-13T18:01:00.000Z"),
      }),
    );
    expect(f3.transition).toBe("OPEN");
    expect(f3.consecutiveFailures).toBe(3);
    expect(f3.incident?.status).toBe("OPEN");
    expect(f3.alertsEnqueued).toBe(1);

    // Failure #4 from another region while DOWN: deduplicates incident & enqueues 0 alerts
    const f4 = await processProbeOutcome(
      {
        db: dbHandle.db,
        redis: commandRedis,
        alertQueue: queues.alertQueue,
      },
      monitor,
      "us-east-1",
      buildProbeResult({
        isUp: false,
        statusCode: 502,
        errorCode: "HTTP_502",
        checkedAt: new Date("2026-12-13T18:01:10.000Z"),
      }),
    );
    expect(f4.transition).toBe("NONE");
    expect(f4.consecutiveFailures).toBe(4);
    expect(f4.alertsEnqueued).toBe(0);

    const openIncidents = await dbHandle.pool.query<{
      status: string;
      affected_regions: string[];
    }>(
      "SELECT status, affected_regions FROM incidents WHERE monitor_id = $1",
      [monitorId],
    );
    expect(openIncidents.rows).toHaveLength(1);
    expect(openIncidents.rows[0]?.status).toBe("OPEN");
    expect(openIncidents.rows[0]?.affected_regions).toEqual([
      "ap-south-1",
      "us-east-1",
    ]);

    // Recovery (DOWN -> UP): resets failure counter, resolves incident, enqueues 1 RESOLVED alert
    const recovery = await processProbeOutcome(
      {
        db: dbHandle.db,
        redis: commandRedis,
        alertQueue: queues.alertQueue,
      },
      monitor,
      "ap-south-1",
      buildProbeResult({
        isUp: true,
        statusCode: 200,
        checkedAt: new Date("2026-12-13T18:02:00.000Z"),
      }),
    );
    expect(recovery.transition).toBe("RESOLVED");
    expect(recovery.consecutiveFailures).toBe(0);
    expect(recovery.incident?.status).toBe("RESOLVED");
    expect(recovery.incident?.resolvedAt).not.toBeNull();
    expect(recovery.alertsEnqueued).toBe(1);

    const counterAfterRecovery = await commandRedis.get(
      getMonitorFailureKey(monitorId),
    );
    expect(counterAfterRecovery).toBeNull();

    const telemetryCount = await dbHandle.pool.query<{ count: string }>(
      "SELECT COUNT(*)::TEXT AS count FROM telemetry_checks WHERE monitor_id = $1",
      [monitorId],
    );
    expect(telemetryCount.rows[0]?.count).toBe("5");

    // 5 check events + OPEN transition + RESOLVED transition = 7 live Pub/Sub messages
    await waitForCondition(() => receivedLiveEvents.length >= 7);
    const transitions = receivedLiveEvents.filter(
      (event) => event.type === "incident_transition",
    );
    expect(transitions.map((t) => t.transition)).toEqual(["OPEN", "RESOLVED"]);

    // Consume queued alert jobs and verify HMAC-SHA256 webhook delivery
    const alertWorker = createAlertWorker({
      connection: alertWorkerRedis,
      db: dbHandle.db,
      concurrency: 1,
      allowLocalTargets: true,
      prefix: testPrefix,
    });

    try {
      await waitForCondition(() => capturedWebhooks.length === 2);
    } finally {
      await alertWorker.close();
      await subscriberRedis.unsubscribe(liveChannel);
    }

    expect(capturedWebhooks).toHaveLength(2);
    const eventsReceived: string[] = [];
    for (const delivery of capturedWebhooks) {
      const signatureHeader = delivery.headers["x-pulsegrid-signature"];
      expect(typeof signatureHeader).toBe("string");

      const expectedSignature = signAlertPayload(
        delivery.rawBody,
        webhookSecret,
      );
      const actualBuf = Buffer.from(String(signatureHeader), "utf8");
      const expectedBuf = Buffer.from(expectedSignature, "utf8");
      expect(actualBuf.length).toBe(expectedBuf.length);
      expect(timingSafeEqual(actualBuf, expectedBuf)).toBe(true);

      const parsedBody = JSON.parse(delivery.rawBody) as { event: string };
      eventsReceived.push(parsedBody.event);
    }

    expect(eventsReceived).toContain("incident.opened");
    expect(eventsReceived).toContain("incident.resolved");

    // Verify DISCORD & SLACK payload builders
    const sampleAlertPayload = {
      eventId: randomUUID(),
      incidentId: randomUUID(),
      monitorId,
      monitorName: monitor.name,
      monitorUrl: monitor.url,
      alertChannelId,
      channelType: "DISCORD" as const,
      transition: "OPEN" as const,
      region: "ap-south-1" as const,
      affectedRegions: ["ap-south-1"],
      causeSummary: "Expected HTTP 200 but received 503",
      occurredAt: "2026-12-13T18:01:00.000Z",
      startedAt: "2026-12-13T18:01:00.000Z",
      resolvedAt: null,
    };

    const discordBody = formatAlertPayload("DISCORD", sampleAlertPayload);
    expect(discordBody["content"]).toContain("INCIDENT OPENED");
    expect(Array.isArray(discordBody["embeds"])).toBe(true);

    const slackBody = formatAlertPayload("SLACK", {
      ...sampleAlertPayload,
      channelType: "SLACK",
      transition: "RESOLVED",
      resolvedAt: "2026-12-13T18:02:00.000Z",
    });
    expect(slackBody["text"]).toContain("INCIDENT RESOLVED");
    expect(Array.isArray(slackBody["blocks"])).toBe(true);
  });
});
