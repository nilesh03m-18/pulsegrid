import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbClient, type DbClientHandle } from "./client.js";
import { DEFAULT_TEST_DATABASE_URL, loadWorkspaceEnv } from "./env.js";
import { runMigrations } from "./migrate.js";
import {
  getMonitorHourlyRollup,
  getMonitorLatencyPercentiles,
  insertTelemetryChecks,
  refreshHourlyRollup,
} from "./queries/telemetry.js";
import {
  alertChannels,
  incidents,
  monitorAlerts,
  monitors,
  users,
  type NewTelemetryCheck,
} from "./schema/index.js";
import {
  SEED_MONITOR_IDS,
  SEED_USER_EMAIL,
  seedDatabase,
} from "./seed.js";

function resolveIsolatedTestDatabaseUrl(): {
  testUrl: string;
  adminUrl: string;
  dbName: string;
} {
  loadWorkspaceEnv();
  const testUrl = process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;
  const parsed = new URL(testUrl);
  const dbName = parsed.pathname.replace(/^\//, "");

  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || !dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to reset non-test database "${dbName}". TEST_DATABASE_URL database name must end with "_test".`,
    );
  }

  const adminParsed = new URL(testUrl);
  adminParsed.pathname = "/postgres";

  return {
    testUrl,
    adminUrl: adminParsed.toString(),
    dbName,
  };
}

async function recreateTestDatabase(
  adminUrl: string,
  dbName: string,
): Promise<void> {
  const adminPool = new Pool({ connectionString: adminUrl, max: 2 });
  try {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [dbName],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await adminPool.end();
  }
}

describe("@pulsegrid/db TimescaleDB & Drizzle integration", () => {
  let handle: DbClientHandle;

  beforeAll(async () => {
    const { testUrl, adminUrl, dbName } = resolveIsolatedTestDatabaseUrl();
    await recreateTestDatabase(adminUrl, dbName);
    handle = createDbClient({ connectionString: testUrl });
  });

  afterAll(async () => {
    await handle.close();
  });

  it("applies relational and TimescaleDB migrations cleanly and idempotently", async () => {
    const firstRun = await runMigrations(handle.pool);
    expect(firstRun.applied).toEqual([
      "0001_init_relational.sql",
      "0002_timescaledb_telemetry.sql",
    ]);
    expect(firstRun.skipped).toEqual([]);

    const secondRun = await runMigrations(handle.pool);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.skipped).toEqual([
      "0001_init_relational.sql",
      "0002_timescaledb_telemetry.sql",
    ]);
  });

  it("creates the telemetry_checks hypertable, composite indexes, continuous aggregate, and 30-day retention policy", async () => {
    const hypertableRes = await handle.pool.query<{
      hypertable_name: string;
      num_dimensions: number;
    }>(
      `SELECT hypertable_name, num_dimensions
       FROM timescaledb_information.hypertables
       WHERE hypertable_name = 'telemetry_checks'`,
    );
    expect(hypertableRes.rows).toHaveLength(1);
    expect(hypertableRes.rows[0]?.hypertable_name).toBe("telemetry_checks");

    const dimensionRes = await handle.pool.query<{
      column_name: string;
      time_interval_seconds: string;
    }>(
      `SELECT column_name, EXTRACT(EPOCH FROM time_interval)::TEXT AS time_interval_seconds
       FROM timescaledb_information.dimensions
       WHERE hypertable_name = 'telemetry_checks'`,
    );
    expect(dimensionRes.rows).toHaveLength(1);
    expect(dimensionRes.rows[0]?.column_name).toBe("checked_at");
    expect(Number(dimensionRes.rows[0]?.time_interval_seconds)).toBe(86_400);

    const indexRes = await handle.pool.query<{ indexname: string }>(
      `SELECT indexname
       FROM pg_indexes
       WHERE tablename = 'telemetry_checks'`,
    );
    const indexNames = new Set(indexRes.rows.map((row) => row.indexname));
    expect(indexNames.has("telemetry_checks_monitor_checked_at_idx")).toBe(
      true,
    );
    expect(
      indexNames.has("telemetry_checks_monitor_region_checked_at_idx"),
    ).toBe(true);

    const caggRes = await handle.pool.query<{
      view_name: string;
      hypertable_name: string;
    }>(
      `SELECT view_name, hypertable_name
       FROM timescaledb_information.continuous_aggregates
       WHERE view_name = 'telemetry_hourly_rollup'`,
    );
    expect(caggRes.rows).toHaveLength(1);
    expect(caggRes.rows[0]?.hypertable_name).toBe("telemetry_checks");

    const jobsRes = await handle.pool.query<{
      proc_name: string;
      hypertable_name: string | null;
      config: Record<string, unknown> | null;
    }>(
      `SELECT proc_name, hypertable_name, config
       FROM timescaledb_information.jobs
       WHERE proc_name IN ('policy_retention', 'policy_refresh_continuous_aggregate')`,
    );

    const retentionJob = jobsRes.rows.find(
      (job) =>
        job.proc_name === "policy_retention" &&
        job.hypertable_name === "telemetry_checks",
    );
    expect(retentionJob).toBeDefined();
    expect(retentionJob?.config?.["drop_after"]).toBe("30 days");

    const refreshJob = jobsRes.rows.find(
      (job) => job.proc_name === "policy_refresh_continuous_aggregate",
    );
    expect(refreshJob).toBeDefined();
  });

  it("enforces relational foreign keys, unique constraints, and composite primary keys", async () => {
    const [user] = await handle.db
      .insert(users)
      .values({
        email: "relational-test@pulsegrid.dev",
        passwordHash: "scrypt$test$hash",
      })
      .returning();

    expect(user).toBeDefined();
    if (user === undefined) {
      throw new Error("Expected user insert to return a row");
    }

    const [monitor] = await handle.db
      .insert(monitors)
      .values({
        userId: user.id,
        name: "Contract Test API",
        url: "https://api.example.com/health",
        method: "GET",
        headersJson: { "X-Env": "test" },
        expectedStatus: 200,
        intervalSeconds: 60,
        timeoutMs: 5_000,
        regions: ["us-east-1", "eu-central-1"],
        failureThreshold: 3,
        isPaused: false,
        slug: "contract-test-api",
        isPublic: true,
      })
      .returning();

    const [channel] = await handle.db
      .insert(alertChannels)
      .values({
        userId: user.id,
        type: "SLACK",
        targetUrl: "https://hooks.slack.com/services/T000/B000/XXXX",
        secret: null,
        isEnabled: true,
      })
      .returning();

    if (monitor === undefined || channel === undefined) {
      throw new Error("Expected monitor and alert channel inserts to succeed");
    }

    await handle.db.insert(monitorAlerts).values({
      monitorId: monitor.id,
      alertChannelId: channel.id,
    });

    await expect(
      handle.db.insert(monitorAlerts).values({
        monitorId: monitor.id,
        alertChannelId: channel.id,
      }),
    ).rejects.toThrow();

    await handle.db.insert(incidents).values({
      monitorId: monitor.id,
      status: "ACKNOWLEDGED",
      causeSummary: "Test acknowledged incident",
      affectedRegions: ["us-east-1"],
    });

    await handle.db.delete(users).where(eq(users.id, user.id));

    const remainingMonitors = await handle.db
      .select()
      .from(monitors)
      .where(eq(monitors.id, monitor.id));
    expect(remainingMonitors).toHaveLength(0);
  });

  it("populates telemetry_hourly_rollup via continuous aggregate refresh and returns accurate rollups", async () => {
    const [user] = await handle.db
      .insert(users)
      .values({
        email: "rollup-test@pulsegrid.dev",
        passwordHash: "scrypt$test$hash",
      })
      .returning();

    if (user === undefined) {
      throw new Error("Expected user creation");
    }

    const [monitor] = await handle.db
      .insert(monitors)
      .values({
        userId: user.id,
        name: "Rollup Test Monitor",
        url: "https://rollup.example.com/health",
        method: "GET",
        regions: ["us-east-1", "ap-south-1"],
        slug: "rollup-test-monitor",
      })
      .returning();

    if (monitor === undefined) {
      throw new Error("Expected monitor creation");
    }

    const baseHourMs =
      Math.floor((Date.now() - 4 * 3_600_000) / 3_600_000) * 3_600_000;
    const hour1 = new Date(baseHourMs);
    const hour2 = new Date(baseHourMs + 3_600_000);

    const checks: NewTelemetryCheck[] = [
      {
        checkedAt: new Date(baseHourMs + 5 * 60_000),
        monitorId: monitor.id,
        region: "us-east-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 5,
        tcpMs: 10,
        tlsMs: 15,
        ttfbMs: 70,
        totalMs: 100,
      },
      {
        checkedAt: new Date(baseHourMs + 25 * 60_000),
        monitorId: monitor.id,
        region: "us-east-1",
        statusCode: 503,
        isUp: false,
        dnsMs: 5,
        tcpMs: 10,
        tlsMs: 15,
        ttfbMs: 170,
        totalMs: 200,
        errorCode: "HTTP_503",
        errorMessage: "Service Unavailable",
      },
      {
        checkedAt: new Date(baseHourMs + 45 * 60_000),
        monitorId: monitor.id,
        region: "us-east-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 5,
        tcpMs: 10,
        tlsMs: 15,
        ttfbMs: 270,
        totalMs: 300,
      },
      {
        checkedAt: new Date(baseHourMs + 3_600_000 + 10 * 60_000),
        monitorId: monitor.id,
        region: "ap-south-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 12,
        tcpMs: 28,
        tlsMs: 40,
        ttfbMs: 120,
        totalMs: 200,
      },
      {
        checkedAt: new Date(baseHourMs + 3_600_000 + 30 * 60_000),
        monitorId: monitor.id,
        region: "ap-south-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 12,
        tcpMs: 28,
        tlsMs: 40,
        ttfbMs: 320,
        totalMs: 400,
      },
    ];

    const inserted = await insertTelemetryChecks(handle.db, checks);
    expect(inserted).toBe(5);

    await refreshHourlyRollup(
      handle.pool,
      new Date(baseHourMs - 3_600_000),
      new Date(baseHourMs + 3 * 3_600_000),
    );

    const rollups = await getMonitorHourlyRollup(handle.db, {
      monitorId: monitor.id,
      from: hour1,
      to: hour2,
    });

    expect(rollups).toHaveLength(2);
    expect(rollups[0]).toEqual({
      bucket: hour1,
      monitorId: monitor.id,
      region: "us-east-1",
      totalChecks: 3,
      upChecks: 2,
      avgTotalMs: 200,
      minTotalMs: 100,
      maxTotalMs: 300,
    });
    expect(rollups[1]).toEqual({
      bucket: hour2,
      monitorId: monitor.id,
      region: "ap-south-1",
      totalChecks: 2,
      upChecks: 2,
      avgTotalMs: 300,
      minTotalMs: 200,
      maxTotalMs: 400,
    });
  });

  it("computes exact P50, P95, and P99 latency via PostgreSQL PERCENTILE_CONT", async () => {
    const [user] = await handle.db
      .insert(users)
      .values({
        email: "percentiles-test@pulsegrid.dev",
        passwordHash: "scrypt$test$hash",
      })
      .returning();

    if (user === undefined) {
      throw new Error("Expected user creation");
    }

    const [monitor] = await handle.db
      .insert(monitors)
      .values({
        userId: user.id,
        name: "Percentile Test Monitor",
        url: "https://percentiles.example.com/health",
        method: "GET",
        regions: ["us-east-1", "ap-south-1"],
        slug: "percentile-test-monitor",
      })
      .returning();

    if (monitor === undefined) {
      throw new Error("Expected monitor creation");
    }

    const windowStart = new Date(Date.now() - 2 * 3_600_000);
    const windowEnd = new Date(Date.now() + 60_000);

    const checks: NewTelemetryCheck[] = [];
    for (let i = 1; i <= 100; i += 1) {
      checks.push({
        checkedAt: new Date(windowStart.getTime() + i * 30_000),
        monitorId: monitor.id,
        region: "us-east-1",
        statusCode: i <= 95 ? 200 : 500,
        isUp: i <= 95,
        dnsMs: 2,
        tcpMs: 3,
        tlsMs: 5,
        ttfbMs: i * 10 - 10,
        totalMs: i * 10,
      });
    }

    for (const [idx, totalMs] of [500, 600, 700, 800, 900].entries()) {
      checks.push({
        checkedAt: new Date(windowStart.getTime() + (idx + 1) * 45_000),
        monitorId: monitor.id,
        region: "ap-south-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 10,
        tcpMs: 20,
        tlsMs: 30,
        ttfbMs: totalMs - 60,
        totalMs,
      });
    }

    await insertTelemetryChecks(handle.db, checks);

    const usEastStats = await getMonitorLatencyPercentiles(handle.db, {
      monitorId: monitor.id,
      from: windowStart,
      to: windowEnd,
      region: "us-east-1",
    });

    expect(usEastStats.sampleCount).toBe(100);
    expect(usEastStats.upCount).toBe(95);
    expect(usEastStats.uptimePercent).toBeCloseTo(95, 5);
    expect(usEastStats.minMs).toBe(10);
    expect(usEastStats.maxMs).toBe(1000);
    expect(usEastStats.avgMs).toBeCloseTo(505, 5);
    expect(usEastStats.p50Ms).toBeCloseTo(505, 5);
    expect(usEastStats.p95Ms).toBeCloseTo(950.5, 5);
    expect(usEastStats.p99Ms).toBeCloseTo(990.1, 5);

    const apSouthStats = await getMonitorLatencyPercentiles(handle.db, {
      monitorId: monitor.id,
      from: windowStart,
      to: windowEnd,
      region: "ap-south-1",
    });

    expect(apSouthStats.sampleCount).toBe(5);
    expect(apSouthStats.upCount).toBe(5);
    expect(apSouthStats.p50Ms).toBeCloseTo(700, 5);
    expect(apSouthStats.p95Ms).toBeCloseTo(880, 5);
    expect(apSouthStats.p99Ms).toBeCloseTo(896, 5);

    const emptyStats = await getMonitorLatencyPercentiles(handle.db, {
      monitorId: monitor.id,
      from: new Date(windowStart.getTime() - 72 * 3_600_000),
      to: new Date(windowStart.getTime() - 71 * 3_600_000),
    });

    expect(emptyStats).toEqual({
      sampleCount: 0,
      upCount: 0,
      uptimePercent: null,
      avgMs: null,
      minMs: null,
      maxMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
    });
  });

  it("seeds demo data idempotently with 48h multi-region telemetry and 2 incidents", async () => {
    const referenceTime = new Date();
    const firstSeed = await seedDatabase(handle.pool, handle.db, {
      referenceTime,
    });

    expect(firstSeed.monitorsSeeded).toBe(4);
    expect(firstSeed.incidentsSeeded).toBe(2);
    expect(firstSeed.telemetryChecksInserted).toBe(4 * 3 * 576);
    expect(firstSeed.rollupRefreshed).toBe(true);

    const secondSeed = await seedDatabase(handle.pool, handle.db, {
      referenceTime,
    });
    expect(secondSeed.telemetryChecksInserted).toBe(0);

    const [demoUser] = await handle.db
      .select()
      .from(users)
      .where(eq(users.email, SEED_USER_EMAIL));
    expect(demoUser).toBeDefined();

    const seededMonitors = await handle.db
      .select()
      .from(monitors)
      .where(eq(monitors.userId, firstSeed.userId));
    expect(seededMonitors).toHaveLength(4);

    const seededIncidents = await handle.db
      .select()
      .from(incidents)
      .where(eq(incidents.monitorId, SEED_MONITOR_IDS.flakyCheckout));
    expect(seededIncidents).toHaveLength(2);
    expect(seededIncidents.map((inc) => inc.status).sort()).toEqual([
      "OPEN",
      "RESOLVED",
    ]);

    const checkCountRes = await handle.db.execute(sql`
      SELECT COUNT(*)::INT AS count
      FROM telemetry_checks
      WHERE monitor_id = ${SEED_MONITOR_IDS.flakyCheckout}::uuid
    `);
    expect(Number(checkCountRes.rows[0]?.["count"])).toBe(3 * 576);

    const rollups = await getMonitorHourlyRollup(handle.db, {
      monitorId: SEED_MONITOR_IDS.flakyCheckout,
      from: new Date(referenceTime.getTime() - 49 * 3_600_000),
      to: new Date(referenceTime.getTime() + 3_600_000),
    });
    expect(rollups.length).toBeGreaterThanOrEqual(48 * 3);
  });
});
