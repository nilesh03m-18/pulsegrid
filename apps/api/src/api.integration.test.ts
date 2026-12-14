import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEFAULT_TEST_DATABASE_URL,
  createDbClient,
  insertTelemetryChecks,
  loadWorkspaceEnv,
  refreshHourlyRollup,
  runMigrations,
  incidents as incidentsTable,
  users as usersTable,
  type DbClientHandle,
  type NewTelemetryCheck,
} from "@pulsegrid/db";
import {
  apiHealthResponseSchema,
  getMonitorFailureKey,
  getMonitorLiveChannel,
  getProbeSchedulerId,
  incidentResponseSchema,
  monitorListResponseSchema,
  monitorResponseSchema,
  monitorTelemetryResponseSchema,
  publicStatusResponseSchema,
  type LiveTelemetryCheckEvent,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { AUTH_COOKIE_NAME } from "./plugins/auth.js";

function resolveApiTestDatabaseUrl(): string {
  const baseUrl =
    process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;
  const parsed = new URL(baseUrl);
  const rawDbName = parsed.pathname.replace(/^\//, "");
  if (!/^[a-zA-Z0-9_]+$/.test(rawDbName) || !rawDbName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL database "${rawDbName}" must end with "_test"`,
    );
  }
  const apiDbName = rawDbName.replace(/_test$/, "_api_test");
  parsed.pathname = `/${apiDbName}`;
  return parsed.toString();
}

async function ensureTestDatabaseExists(testUrl: string): Promise<void> {
  const probeClient = createDbClient({ connectionString: testUrl });
  try {
    await probeClient.pool.query("SELECT 1");
    return;
  } catch {
    // Database does not exist yet; create it via /postgres below.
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

function extractCookieHeader(
  setCookieHeader: string | string[] | undefined,
): string {
  const raw = Array.isArray(setCookieHeader)
    ? setCookieHeader[0]
    : setCookieHeader;
  if (raw === undefined) {
    throw new Error("Expected Set-Cookie header in response");
  }
  const cookiePair = raw.split(";")[0];
  if (cookiePair === undefined || !cookiePair.includes("=")) {
    throw new Error(`Malformed Set-Cookie header: "${raw}"`);
  }
  return cookiePair;
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 8_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Condition was not satisfied within ${String(timeoutMs)}ms`);
}

interface LiveSseHandle {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly getBuffer: () => string;
  readonly close: () => void;
}

function openSseConnection(params: {
  readonly port: number;
  readonly path: string;
  readonly cookie: string;
  readonly origin?: string;
}): Promise<LiveSseHandle> {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        hostname: "127.0.0.1",
        port: params.port,
        path: params.path,
        headers: {
          cookie: params.cookie,
          ...(params.origin !== undefined ? { origin: params.origin } : {}),
        },
      },
      (res: IncomingMessage) => {
        let buffer = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
        });

        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          getBuffer: (): string => buffer,
          close: (): void => {
            res.destroy();
            req.destroy();
          },
        });
      },
    );

    req.once("error", reject);
  });
}

describe("@pulsegrid/api integration suite", () => {
  let databaseUrl: string;
  let redisUrl: string;
  let redisPrefix: string;
  let dbHandle: DbClientHandle;
  let redisClient: Redis;
  let app: FastifyInstance;

  let userACookie = "";
  let userAId = "";
  let userBCookie = "";
  let createdMonitorId = "";

  beforeAll(async () => {
    loadWorkspaceEnv();
    databaseUrl = resolveApiTestDatabaseUrl();
    redisUrl = process.env["REDIS_URL"] ?? "redis://localhost:6379";
    redisPrefix = `pgapi-${randomUUID().slice(0, 8)}`;

    await ensureTestDatabaseExists(databaseUrl);
    dbHandle = createDbClient({ connectionString: databaseUrl });
    await runMigrations(dbHandle.pool);

    await dbHandle.db.delete(usersTable);

    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
    });

    app = await buildApp({
      configOverrides: {
        databaseUrl,
        redisUrl,
        redisPrefix,
        loggerEnabled: false,
        allowLocalTargets: false,
        sseHeartbeatMs: 120,
        webOrigins: ["http://localhost:3000"],
      },
    });
  }, 30_000);

  afterAll(async () => {
    if (app !== undefined) {
      await app.close();
    }
    if (redisClient !== undefined) {
      const keys = await redisClient.keys(`${redisPrefix}:*`);
      if (keys.length > 0) {
        await redisClient.del(...keys);
      }
      await redisClient.quit();
    }
    if (dbHandle !== undefined) {
      await dbHandle.close();
    }
  });

  it("serves live /health dependency checks and OpenAPI docs at /docs and /docs/json", async () => {
    const healthRes = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(healthRes.statusCode).toBe(200);
    const healthPayload = apiHealthResponseSchema.parse(healthRes.json());
    expect(healthPayload.status).toBe("ok");
    expect(healthPayload.checks).toEqual({
      postgres: "ok",
      redis: "ok",
    });

    const openApiRes = await app.inject({
      method: "GET",
      url: "/docs/json",
    });
    expect(openApiRes.statusCode).toBe(200);
    const openApiDoc = openApiRes.json() as {
      openapi?: string;
      paths?: Record<string, unknown>;
    };
    expect(openApiDoc.openapi?.startsWith("3.")).toBe(true);
    expect(openApiDoc.paths?.["/api/monitors"]).toBeDefined();
    expect(openApiDoc.paths?.["/api/auth/login"]).toBeDefined();
    expect(openApiDoc.paths?.["/api/public/status/{slug}"]).toBeDefined();

    const swaggerUiRes = await app.inject({
      method: "GET",
      url: "/docs",
    });
    expect([200, 302]).toContain(swaggerUiRes.statusCode);
  });

  it("enforces scrypt cookie JWT auth lifecycle (register, me, duplicate 409, invalid login, logout)", async () => {
    const unauthMe = await app.inject({
      method: "GET",
      url: "/api/auth/me",
    });
    expect(unauthMe.statusCode).toBe(401);

    const regARes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: "alice@pulsegrid.dev",
        password: "super-secure-password-1",
      },
    });
    expect(regARes.statusCode).toBe(201);
    const setCookieA = regARes.headers["set-cookie"];
    const setCookieText = Array.isArray(setCookieA)
      ? setCookieA.join("; ")
      : (setCookieA ?? "");
    expect(setCookieText).toContain(`${AUTH_COOKIE_NAME}=`);
    expect(setCookieText).toContain("HttpOnly");
    expect(setCookieText).toContain("SameSite=Lax");

    userACookie = extractCookieHeader(setCookieA);
    const regAPayload = regARes.json() as {
      user: { id: string; email: string };
    };
    userAId = regAPayload.user.id;
    expect(regAPayload.user.email).toBe("alice@pulsegrid.dev");

    const dupReg = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: "ALICE@pulsegrid.dev",
        password: "super-secure-password-1",
      },
    });
    expect(dupReg.statusCode).toBe(409);

    const wrongLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        email: "alice@pulsegrid.dev",
        password: "wrong-password",
      },
    });
    expect(wrongLogin.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        email: "alice@pulsegrid.dev",
        password: "super-secure-password-1",
      },
    });
    expect(loginRes.statusCode).toBe(200);
    userACookie = extractCookieHeader(loginRes.headers["set-cookie"]);

    const meRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: userACookie },
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { user: { id: string } }).user.id).toBe(userAId);

    const regBRes = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: "bob@pulsegrid.dev",
        password: "super-secure-password-2",
      },
    });
    expect(regBRes.statusCode).toBe(201);
    userBCookie = extractCookieHeader(regBRes.headers["set-cookie"]);

    const logoutRes = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie: userBCookie },
    });
    expect(logoutRes.statusCode).toBe(200);
    const clearedCookie = String(logoutRes.headers["set-cookie"] ?? "");
    expect(clearedCookie).toContain(`${AUTH_COOKIE_NAME}=;`);

    const loginBRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        email: "bob@pulsegrid.dev",
        password: "super-secure-password-2",
      },
    });
    expect(loginBRes.statusCode).toBe(200);
    userBCookie = extractCookieHeader(loginBRes.headers["set-cookie"]);
  });

  it("blocks SSRF private/loopback/metadata targets on monitor create/update and alert creation", async () => {
    const blockedUrls = [
      "http://127.0.0.1:8080/health",
      "http://10.0.0.5/internal",
      "http://169.254.169.254/latest/meta-data/",
    ];

    for (const url of blockedUrls) {
      const monitorRes = await app.inject({
        method: "POST",
        url: "/api/monitors",
        headers: { cookie: userACookie },
        payload: {
          name: "SSRF Probe Test",
          url,
        },
      });
      expect(monitorRes.statusCode).toBe(400);
      expect((monitorRes.json() as { error: { code: string } }).error.code).toBe(
        "SSRF_BLOCKED",
      );

      const alertRes = await app.inject({
        method: "POST",
        url: "/api/alerts",
        headers: { cookie: userACookie },
        payload: {
          type: "WEBHOOK",
          targetUrl: url,
        },
      });
      expect(alertRes.statusCode).toBe(400);
      expect((alertRes.json() as { error: { code: string } }).error.code).toBe(
        "SSRF_BLOCKED",
      );
    }
  });

  it("creates, updates, pauses, deletes monitors and immediately syncs BullMQ Job Schedulers", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/monitors",
      headers: { cookie: userACookie },
      payload: {
        name: "Public Edge Status",
        url: "https://1.1.1.1/dns-query",
        method: "GET",
        headersJson: { "X-Secret-Header": "internal-token-value" },
        intervalSeconds: 45,
        timeoutMs: 6_000,
        regions: ["ap-south-1", "us-east-1"],
        failureThreshold: 3,
        slug: "edge-status-public",
        isPublic: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = monitorResponseSchema.parse(createRes.json());
    createdMonitorId = created.id;
    expect(created.status).toBe("UNKNOWN");

    const apSouthSchedulers = await app.probeQueues["ap-south-1"].getJobSchedulers(0, -1);
    const usEastSchedulers = await app.probeQueues["us-east-1"].getJobSchedulers(0, -1);
    const euSchedulers = await app.probeQueues["eu-central-1"].getJobSchedulers(0, -1);

    expect(
      apSouthSchedulers.some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "ap-south-1"),
      ),
    ).toBe(true);
    expect(
      usEastSchedulers.some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "us-east-1"),
      ),
    ).toBe(true);
    expect(
      euSchedulers.some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "eu-central-1"),
      ),
    ).toBe(false);

    // Reject SSRF on PATCH as well
    const ssrfPatch = await app.inject({
      method: "PATCH",
      url: `/api/monitors/${createdMonitorId}`,
      headers: { cookie: userACookie },
      payload: { url: "http://169.254.169.254/latest/meta-data/" },
    });
    expect(ssrfPatch.statusCode).toBe(400);

    // Switch regions to ["eu-central-1"] only
    const patchRegionsRes = await app.inject({
      method: "PATCH",
      url: `/api/monitors/${createdMonitorId}`,
      headers: { cookie: userACookie },
      payload: {
        regions: ["eu-central-1"],
        intervalSeconds: 30,
      },
    });
    expect(patchRegionsRes.statusCode).toBe(200);

    expect(
      (await app.probeQueues["ap-south-1"].getJobSchedulers(0, -1)).some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "ap-south-1"),
      ),
    ).toBe(false);
    expect(
      (await app.probeQueues["eu-central-1"].getJobSchedulers(0, -1)).some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "eu-central-1"),
      ),
    ).toBe(true);

    // Pause removes all schedulers
    const pauseRes = await app.inject({
      method: "PATCH",
      url: `/api/monitors/${createdMonitorId}`,
      headers: { cookie: userACookie },
      payload: { isPaused: true },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(monitorResponseSchema.parse(pauseRes.json()).status).toBe("PAUSED");
    expect(
      (await app.probeQueues["eu-central-1"].getJobSchedulers(0, -1)).some(
        (s) => s.key === getProbeSchedulerId(createdMonitorId, "eu-central-1"),
      ),
    ).toBe(false);

    // Unpause & restore multi-region for subsequent tests
    const unpauseRes = await app.inject({
      method: "PATCH",
      url: `/api/monitors/${createdMonitorId}`,
      headers: { cookie: userACookie },
      payload: {
        isPaused: false,
        regions: ["ap-south-1", "us-east-1"],
      },
    });
    expect(unpauseRes.statusCode).toBe(200);

    // Create and delete a disposable monitor verifying cleanup
    const disposableRes = await app.inject({
      method: "POST",
      url: "/api/monitors",
      headers: { cookie: userACookie },
      payload: {
        name: "Private Monitor",
        url: "https://8.8.8.8/dns-query",
        regions: ["ap-south-1"],
        slug: "private-monitor-only",
        isPublic: false,
      },
    });
    expect(disposableRes.statusCode).toBe(201);
    const disposableId = (disposableRes.json() as { id: string }).id;
    await redisClient.set(getMonitorFailureKey(disposableId), "2");

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/monitors/${disposableId}`,
      headers: { cookie: userACookie },
    });
    expect(delRes.statusCode).toBe(200);
    expect(await redisClient.get(getMonitorFailureKey(disposableId))).toBeNull();
    expect(
      (await app.probeQueues["ap-south-1"].getJobSchedulers(0, -1)).some(
        (s) => s.key === getProbeSchedulerId(disposableId, "ap-south-1"),
      ),
    ).toBe(false);
  });

  it("enforces strict tenant isolation (IDOR -> 404) across monitors, telemetry, incidents, alerts, and SSE", async () => {
    const [openIncident] = await dbHandle.db
      .insert(incidentsTable)
      .values({
        monitorId: createdMonitorId,
        status: "OPEN",
        startedAt: new Date(Date.now() - 10 * 60_000),
        resolvedAt: null,
        causeSummary: "Upstream 502 spike",
        affectedRegions: ["ap-south-1"],
      })
      .returning();
    expect(openIncident).toBeDefined();
    const incidentId = openIncident?.id ?? "";

    const alertRes = await app.inject({
      method: "POST",
      url: "/api/alerts",
      headers: { cookie: userACookie },
      payload: {
        type: "WEBHOOK",
        targetUrl: "https://1.1.1.1/webhook",
        secret: "my-custom-signing-secret-123",
      },
    });
    expect(alertRes.statusCode).toBe(201);
    const alertChannelId = (alertRes.json() as { id: string }).id;

    // User B gets 404 on every User A resource
    const userBMoves = [
      { method: "GET" as const, url: `/api/monitors/${createdMonitorId}` },
      {
        method: "PATCH" as const,
        url: `/api/monitors/${createdMonitorId}`,
        payload: { name: "Hacked" },
      },
      { method: "DELETE" as const, url: `/api/monitors/${createdMonitorId}` },
      {
        method: "GET" as const,
        url: `/api/monitors/${createdMonitorId}/telemetry?range=24h`,
      },
      {
        method: "GET" as const,
        url: `/api/monitors/${createdMonitorId}/incidents`,
      },
      {
        method: "POST" as const,
        url: `/api/incidents/${incidentId}/acknowledge`,
      },
      { method: "DELETE" as const, url: `/api/alerts/${alertChannelId}` },
      { method: "POST" as const, url: `/api/alerts/${alertChannelId}/test` },
      {
        method: "GET" as const,
        url: `/api/stream?monitorId=${createdMonitorId}`,
      },
    ];

    for (const req of userBMoves) {
      const res = await app.inject({
        method: req.method,
        url: req.url,
        headers: { cookie: userBCookie },
        ...(req.payload !== undefined ? { payload: req.payload } : {}),
      });
      expect(res.statusCode).toBe(404);
    }

    // User B's monitor list is empty and User B cannot attach User A's alert channel
    const listB = monitorListResponseSchema.parse(
      (
        await app.inject({
          method: "GET",
          url: "/api/monitors",
          headers: { cookie: userBCookie },
        })
      ).json(),
    );
    expect(listB.monitors).toHaveLength(0);

    const crossAttach = await app.inject({
      method: "POST",
      url: "/api/monitors",
      headers: { cookie: userBCookie },
      payload: {
        name: "Cross Tenant",
        url: "https://8.8.8.8/",
        alertChannelIds: [alertChannelId],
      },
    });
    expect(crossAttach.statusCode).toBe(400);
  });

  it("computes accurate telemetry aggregations (1h, 24h, 7d, 30d), percentiles, waterfall, regions, and latest 50 checks", async () => {
    const nowMs = Date.now();
    const checks: NewTelemetryCheck[] = [];

    // Insert 55 checks within last 50 minutes (covers 1h, 24h, 7d, 30d)
    for (let i = 0; i < 55; i += 1) {
      const region = i % 2 === 0 ? "ap-south-1" : "us-east-1";
      const totalMs = 100 + i * 2;
      const isUp = i !== 10; // 54/55 up
      checks.push({
        checkedAt: new Date(nowMs - (55 - i) * 45_000),
        monitorId: createdMonitorId,
        region,
        statusCode: isUp ? 200 : 503,
        isUp,
        dnsMs: 10,
        tcpMs: 20,
        tlsMs: 30,
        ttfbMs: totalMs - 60,
        totalMs,
        errorCode: isUp ? null : "HTTP_503",
        errorMessage: isUp ? null : "Transient failure",
      });
    }

    // Plus 5 checks 3 days ago (included in 7d/30d, excluded in 1h/24h)
    for (let j = 0; j < 5; j += 1) {
      checks.push({
        checkedAt: new Date(nowMs - (3 * 24 * 3_600_000 + j * 600_000)),
        monitorId: createdMonitorId,
        region: "ap-south-1",
        statusCode: 200,
        isUp: true,
        dnsMs: 10,
        tcpMs: 20,
        tlsMs: 30,
        ttfbMs: 40,
        totalMs: 100,
        errorCode: null,
        errorMessage: null,
      });
    }

    await insertTelemetryChecks(dbHandle.db, checks);
    await refreshHourlyRollup(
      dbHandle.pool,
      new Date(nowMs - 4 * 24 * 3_600_000),
      new Date(nowMs + 3_600_000),
    );

    const res1h = await app.inject({
      method: "GET",
      url: `/api/monitors/${createdMonitorId}/telemetry?range=1h`,
      headers: { cookie: userACookie },
    });
    expect(res1h.statusCode).toBe(200);
    const body1h = monitorTelemetryResponseSchema.parse(res1h.json());
    expect(body1h.summary.sampleCount).toBe(55);
    expect(body1h.summary.upCount).toBe(54);
    expect(body1h.summary.p50Ms).toBeCloseTo(154, 1);
    expect(body1h.waterfall.avgDnsMs).toBeCloseTo(10, 1);
    expect(body1h.waterfall.avgTcpMs).toBeCloseTo(20, 1);
    expect(body1h.waterfall.avgTlsMs).toBeCloseTo(30, 1);
    expect(body1h.regions).toHaveLength(2);
    expect(body1h.series.length).toBeGreaterThan(0);
    expect(body1h.recentChecks).toHaveLength(50);

    for (const range of ["24h", "7d", "30d"] as const) {
      const res = await app.inject({
        method: "GET",
        url: `/api/monitors/${createdMonitorId}/telemetry?range=${range}`,
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = monitorTelemetryResponseSchema.parse(res.json());
      if (range === "24h") {
        expect(parsed.summary.sampleCount).toBe(55);
      } else {
        expect(parsed.summary.sampleCount).toBe(60);
      }
      expect(parsed.series.length).toBeGreaterThan(0);
    }
  });

  it("acknowledges open incidents, rejects resolved ones with 409, and delivers HMAC-signed test alerts", async () => {
    const incListRes = await app.inject({
      method: "GET",
      url: `/api/monitors/${createdMonitorId}/incidents`,
      headers: { cookie: userACookie },
    });
    expect(incListRes.statusCode).toBe(200);
    const listBody = incListRes.json() as { incidents: Array<{ id: string; status: string }> };
    const openInc = listBody.incidents.find((i) => i.status === "OPEN");
    expect(openInc).toBeDefined();

    const ackRes = await app.inject({
      method: "POST",
      url: `/api/incidents/${openInc?.id ?? ""}/acknowledge`,
      headers: { cookie: userACookie },
    });
    expect(ackRes.statusCode).toBe(200);
    expect(incidentResponseSchema.parse(ackRes.json()).status).toBe(
      "ACKNOWLEDGED",
    );

    const [resolvedInc] = await dbHandle.db
      .insert(incidentsTable)
      .values({
        monitorId: createdMonitorId,
        status: "RESOLVED",
        startedAt: new Date(Date.now() - 3_600_000),
        resolvedAt: new Date(Date.now() - 3_000_000),
        causeSummary: "Resolved past blip",
        affectedRegions: ["us-east-1"],
      })
      .returning();

    const ackResolvedRes = await app.inject({
      method: "POST",
      url: `/api/incidents/${resolvedInc?.id ?? ""}/acknowledge`,
      headers: { cookie: userACookie },
    });
    expect(ackResolvedRes.statusCode).toBe(409);

    // Local mock webhook server + dedicated allowLocalTargets test app
    let capturedRawBody = "";
    let capturedHeaders: http.IncomingHttpHeaders = {};
    const mockServer: Server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        capturedRawBody = Buffer.concat(chunks).toString("utf8");
        capturedHeaders = req.headers;
        res.writeHead(204);
        res.end();
      });
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = mockServer.address() as AddressInfo;

    const testApp = await buildApp({
      configOverrides: {
        databaseUrl,
        redisUrl,
        redisPrefix: `${redisPrefix}-alerttest`,
        loggerEnabled: false,
        allowLocalTargets: true,
      },
    });

    try {
      const secret = "whsec_integration_hmac_key_999";
      const createLocalAlert = await testApp.inject({
        method: "POST",
        url: "/api/alerts",
        headers: { cookie: userACookie },
        payload: {
          type: "WEBHOOK",
          targetUrl: `http://127.0.0.1:${String(addr.port)}/hook`,
          secret,
        },
      });
      expect(createLocalAlert.statusCode).toBe(201);
      const localAlertId = (createLocalAlert.json() as { id: string }).id;

      const testDeliveryRes = await testApp.inject({
        method: "POST",
        url: `/api/alerts/${localAlertId}/test`,
        headers: { cookie: userACookie },
      });
      expect(testDeliveryRes.statusCode).toBe(200);
      expect(
        (testDeliveryRes.json() as { statusCode: number; signed: boolean }),
      ).toMatchObject({ statusCode: 204, signed: true });

      const sigHeader = String(capturedHeaders["x-pulsegrid-signature"] ?? "");
      const expectedSig = `sha256=${createHmac("sha256", secret).update(capturedRawBody, "utf8").digest("hex")}`;
      expect(
        timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expectedSig)),
      ).toBe(true);
    } finally {
      await testApp.close();
      await new Promise<void>((resolve, reject) => {
        mockServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("exposes sanitized public status pages with 90-day buckets and enforces Redis rate limiting", async () => {
    const publicRes = await app.inject({
      method: "GET",
      url: "/api/public/status/edge-status-public",
    });
    expect(publicRes.statusCode).toBe(200);

    const rawText = publicRes.body;
    expect(rawText).not.toContain("X-Secret-Header");
    expect(rawText).not.toContain("internal-token-value");
    expect(rawText).not.toContain(userAId);

    const publicParsed = publicStatusResponseSchema.parse(publicRes.json());
    expect(publicParsed.dailyUptime).toHaveLength(90);
    expect(publicParsed.incidents.length).toBeGreaterThanOrEqual(2);

    // Private monitor returns 404 on public status
    const privateMonitorRes = await app.inject({
      method: "POST",
      url: "/api/monitors",
      headers: { cookie: userACookie },
      payload: {
        name: "Hidden Internal Service",
        url: "https://8.8.4.4/",
        slug: "hidden-internal-svc",
        isPublic: false,
      },
    });
    expect(privateMonitorRes.statusCode).toBe(201);

    const privateStatusRes = await app.inject({
      method: "GET",
      url: "/api/public/status/hidden-internal-svc",
    });
    expect(privateStatusRes.statusCode).toBe(404);

    // Verify Redis-backed rate limiting triggers 429
    const rlApp = await buildApp({
      configOverrides: {
        databaseUrl,
        redisUrl,
        redisPrefix: `${redisPrefix}-rl`,
        loggerEnabled: false,
        publicStatusRateLimitMax: 2,
        publicStatusRateLimitTimeWindowMs: 30_000,
      },
    });

    try {
      const r1 = await rlApp.inject({
        method: "GET",
        url: "/api/public/status/edge-status-public",
      });
      const r2 = await rlApp.inject({
        method: "GET",
        url: "/api/public/status/edge-status-public",
      });
      const r3 = await rlApp.inject({
        method: "GET",
        url: "/api/public/status/edge-status-public",
      });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r3.statusCode).toBe(429);
      expect((r3.json() as { error: { code: string } }).error.code).toBe(
        "RATE_LIMITED",
      );
    } finally {
      await rlApp.close();
    }
  });

  it("streams real-time telemetry over SSE with single Redis PSUBSCRIBE, owner isolation, heartbeat, and clean teardown", async () => {
    // Rejects unauthenticated SSE connections
    const unauthSse = await app.inject({
      method: "GET",
      url: "/api/stream",
    });
    expect(unauthSse.statusCode).toBe(401);

    expect(app.sseHub.getSubscriptionCount()).toBe(1);

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address() as AddressInfo;

    const streamA = await openSseConnection({
      port: address.port,
      path: `/api/stream?monitorId=${createdMonitorId}`,
      cookie: userACookie,
      origin: "http://localhost:3000",
    });
    const streamB = await openSseConnection({
      port: address.port,
      path: "/api/stream",
      cookie: userBCookie,
      origin: "http://localhost:3000",
    });

    try {
      expect(streamA.statusCode).toBe(200);
      expect(streamA.headers["content-type"]).toContain("text/event-stream");
      expect(streamA.headers["access-control-allow-origin"]).toBe(
        "http://localhost:3000",
      );
      expect(streamA.headers["access-control-allow-credentials"]).toBe("true");
      expect(app.sseHub.getActiveConnectionCount()).toBe(2);

      // Verify heartbeat comment arrives
      await waitForCondition(() => streamA.getBuffer().includes(": keep-alive"));

      // Publish live event for User A's monitor
      const liveEvent: LiveTelemetryCheckEvent = {
        type: "check",
        monitorId: createdMonitorId,
        region: "ap-south-1",
        checkedAt: new Date().toISOString(),
        statusCode: 200,
        isUp: true,
        dnsMs: 4,
        tcpMs: 9,
        tlsMs: 14,
        ttfbMs: 22,
        totalMs: 49,
        errorCode: null,
        errorMessage: null,
        consecutiveFailures: 0,
      };

      await redisClient.publish(
        getMonitorLiveChannel(createdMonitorId),
        JSON.stringify(liveEvent),
      );

      await waitForCondition(
        () =>
          streamA.getBuffer().includes("event: check") &&
          streamA.getBuffer().includes(createdMonitorId),
      );

      // Wait briefly to confirm User B never receives User A's telemetry event
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(streamB.getBuffer()).not.toContain(createdMonitorId);
      expect(streamB.getBuffer()).not.toContain("event: check");
    } finally {
      streamA.close();
      streamB.close();
    }

    await waitForCondition(() => app.sseHub.getActiveConnectionCount() === 0);
    expect(app.sseHub.getSubscriptionCount()).toBe(1);
  });
});
