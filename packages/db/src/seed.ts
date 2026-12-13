import { scryptSync } from "node:crypto";
import { MONITOR_REGIONS, type MonitorRegion } from "@pulsegrid/shared";
import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import type { PulseGridDb } from "./client.js";
import {
  insertTelemetryChecks,
  refreshHourlyRollup,
} from "./queries/telemetry.js";
import {
  alertChannels,
  incidents,
  monitorAlerts,
  monitors,
  telemetryChecks,
  users,
  type NewMonitor,
  type NewTelemetryCheck,
} from "./schema/index.js";

export const SEED_USER_ID = "10000000-0000-4000-8000-000000000001";
export const SEED_USER_EMAIL = "demo@pulsegrid.dev";

export const SEED_MONITOR_IDS = {
  githubApi: "20000000-0000-4000-8000-000000000001",
  cloudflareDns: "20000000-0000-4000-8000-000000000002",
  flakyCheckout: "20000000-0000-4000-8000-000000000003",
  healthyWebhook: "20000000-0000-4000-8000-000000000004",
} as const;

export const SEED_INCIDENT_IDS = {
  resolvedOutage: "30000000-0000-4000-8000-000000000001",
  openDegradation: "30000000-0000-4000-8000-000000000002",
} as const;

export const SEED_ALERT_CHANNEL_ID = "40000000-0000-4000-8000-000000000001";

const SEED_HOURS = 48;
const SAMPLE_INTERVAL_MINUTES = 5;
const SAMPLES_PER_SERIES = (SEED_HOURS * 60) / SAMPLE_INTERVAL_MINUTES;

export interface SeedOptions {
  referenceTime?: Date;
}

export interface SeedResult {
  userId: string;
  monitorsSeeded: number;
  incidentsSeeded: number;
  alertChannelsSeeded: number;
  telemetryChecksInserted: number;
  rollupRefreshed: boolean;
}

interface RegionLatencyProfile {
  dnsBase: number;
  tcpBase: number;
  tlsBase: number;
  ttfbBase: number;
  jitter: number;
}

type MonitorKey = keyof typeof SEED_MONITOR_IDS;

const REGION_PROFILES: Record<
  MonitorKey,
  Record<MonitorRegion, RegionLatencyProfile>
> = {
  githubApi: {
    "us-east-1": {
      dnsBase: 8,
      tcpBase: 14,
      tlsBase: 24,
      ttfbBase: 62,
      jitter: 18,
    },
    "eu-central-1": {
      dnsBase: 12,
      tcpBase: 32,
      tlsBase: 46,
      ttfbBase: 88,
      jitter: 24,
    },
    "ap-south-1": {
      dnsBase: 16,
      tcpBase: 58,
      tlsBase: 76,
      ttfbBase: 118,
      jitter: 32,
    },
  },
  cloudflareDns: {
    "us-east-1": {
      dnsBase: 3,
      tcpBase: 6,
      tlsBase: 11,
      ttfbBase: 14,
      jitter: 5,
    },
    "eu-central-1": {
      dnsBase: 4,
      tcpBase: 7,
      tlsBase: 12,
      ttfbBase: 16,
      jitter: 6,
    },
    "ap-south-1": {
      dnsBase: 5,
      tcpBase: 9,
      tlsBase: 15,
      ttfbBase: 19,
      jitter: 7,
    },
  },
  flakyCheckout: {
    "us-east-1": {
      dnsBase: 10,
      tcpBase: 22,
      tlsBase: 34,
      ttfbBase: 145,
      jitter: 48,
    },
    "eu-central-1": {
      dnsBase: 14,
      tcpBase: 40,
      tlsBase: 56,
      ttfbBase: 185,
      jitter: 62,
    },
    "ap-south-1": {
      dnsBase: 18,
      tcpBase: 64,
      tlsBase: 84,
      ttfbBase: 230,
      jitter: 75,
    },
  },
  healthyWebhook: {
    "us-east-1": {
      dnsBase: 7,
      tcpBase: 15,
      tlsBase: 22,
      ttfbBase: 48,
      jitter: 14,
    },
    "eu-central-1": {
      dnsBase: 10,
      tcpBase: 26,
      tlsBase: 36,
      ttfbBase: 64,
      jitter: 18,
    },
    "ap-south-1": {
      dnsBase: 13,
      tcpBase: 44,
      tlsBase: 58,
      ttfbBase: 86,
      jitter: 24,
    },
  },
};

function createDeterministicPrng(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashDemoPassword(password: string): string {
  const salt = "pulsegrid_demo_salt_v1";
  const derived = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function buildDemoMonitors(userId: string): NewMonitor[] {
  const regions = [...MONITOR_REGIONS];

  return [
    {
      id: SEED_MONITOR_IDS.githubApi,
      userId,
      name: "GitHub API",
      url: "https://api.github.com/status",
      method: "GET",
      headersJson: { Accept: "application/vnd.github+json" },
      expectedStatus: 200,
      intervalSeconds: 60,
      timeoutMs: 8_000,
      regions,
      failureThreshold: 3,
      isPaused: false,
      slug: "github-api",
      isPublic: true,
    },
    {
      id: SEED_MONITOR_IDS.cloudflareDns,
      userId,
      name: "Cloudflare DNS",
      url: "https://1.1.1.1/dns-query",
      method: "HEAD",
      headersJson: {},
      expectedStatus: 200,
      intervalSeconds: 30,
      timeoutMs: 5_000,
      regions,
      failureThreshold: 3,
      isPaused: false,
      slug: "cloudflare-dns",
      isPublic: true,
    },
    {
      id: SEED_MONITOR_IDS.flakyCheckout,
      userId,
      name: "Checkout API (Flaky)",
      url: "https://checkout.demo.pulsegrid.dev/v1/health",
      method: "POST",
      headersJson: { "Content-Type": "application/json" },
      expectedStatus: 200,
      intervalSeconds: 60,
      timeoutMs: 10_000,
      regions,
      failureThreshold: 2,
      isPaused: false,
      slug: "flaky-checkout-api",
      isPublic: true,
    },
    {
      id: SEED_MONITOR_IDS.healthyWebhook,
      userId,
      name: "Webhook Receiver",
      url: "https://hooks.demo.pulsegrid.dev/ingest",
      method: "POST",
      headersJson: { "X-PulseGrid-Source": "synthetic-probe" },
      expectedStatus: 202,
      intervalSeconds: 60,
      timeoutMs: 10_000,
      regions,
      failureThreshold: 3,
      isPaused: false,
      slug: "healthy-webhook-target",
      isPublic: false,
    },
  ];
}

function generateTelemetrySeries(
  monitorKey: MonitorKey,
  monitorId: string,
  expectedStatus: number,
  anchorMs: number,
  resolvedOutageStartMs: number,
  resolvedOutageEndMs: number,
  openIncidentStartMs: number,
): NewTelemetryCheck[] {
  const rng = createDeterministicPrng(
    monitorKey
      .split("")
      .reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 1337),
  );
  const rows: NewTelemetryCheck[] = [];
  const stepMs = SAMPLE_INTERVAL_MINUTES * 60_000;
  const startMs = anchorMs - SAMPLES_PER_SERIES * stepMs;

  for (const region of MONITOR_REGIONS) {
    const profile = REGION_PROFILES[monitorKey][region];

    for (let i = 1; i <= SAMPLES_PER_SERIES; i += 1) {
      const checkedAtMs = startMs + i * stepMs;
      const checkedAt = new Date(checkedAtMs);

      const inResolvedOutage =
        monitorKey === "flakyCheckout" &&
        checkedAtMs >= resolvedOutageStartMs &&
        checkedAtMs <= resolvedOutageEndMs &&
        (region === "ap-south-1" || region === "eu-central-1");

      const inOpenOutage =
        monitorKey === "flakyCheckout" &&
        checkedAtMs >= openIncidentStartMs &&
        (region === "ap-south-1" || region === "us-east-1");

      const randomTransientBlip =
        monitorKey === "flakyCheckout" && rng() < 0.025;

      const dnsMs = Math.max(
        1,
        Math.round(profile.dnsBase + (rng() - 0.35) * profile.dnsBase * 0.5),
      );
      const tcpMs = Math.max(
        2,
        Math.round(profile.tcpBase + (rng() - 0.35) * profile.tcpBase * 0.45),
      );
      const tlsMs = Math.max(
        3,
        Math.round(profile.tlsBase + (rng() - 0.35) * profile.tlsBase * 0.4),
      );

      if (inOpenOutage && rng() < 0.55) {
        const isTimeout = rng() < 0.45;
        if (isTimeout) {
          const timeoutTotal = 4_200 + Math.round(rng() * 1_600);
          rows.push({
            checkedAt,
            monitorId,
            region,
            statusCode: null,
            isUp: false,
            dnsMs,
            tcpMs,
            tlsMs: null,
            ttfbMs: null,
            totalMs: timeoutTotal,
            errorCode: "ETLS_TIMEOUT",
            errorMessage: "TLS handshake timed out awaiting upstream gateway",
          });
        } else {
          const ttfbMs = Math.round(
            profile.ttfbBase * 2.4 + rng() * profile.jitter * 3,
          );
          rows.push({
            checkedAt,
            monitorId,
            region,
            statusCode: 502,
            isUp: false,
            dnsMs,
            tcpMs,
            tlsMs,
            ttfbMs,
            totalMs: dnsMs + tcpMs + tlsMs + ttfbMs,
            errorCode: "HTTP_502",
            errorMessage: "Bad Gateway from checkout edge proxy",
          });
        }
        continue;
      }

      if (inResolvedOutage && rng() < 0.8) {
        const ttfbMs = Math.round(
          profile.ttfbBase * 3.1 + rng() * profile.jitter * 4,
        );
        rows.push({
          checkedAt,
          monitorId,
          region,
          statusCode: 503,
          isUp: false,
          dnsMs,
          tcpMs,
          tlsMs,
          ttfbMs,
          totalMs: dnsMs + tcpMs + tlsMs + ttfbMs,
          errorCode: "HTTP_503",
          errorMessage: "Upstream payment gateway 503 Service Unavailable",
        });
        continue;
      }

      if (randomTransientBlip) {
        const ttfbMs = Math.round(
          profile.ttfbBase * 2.8 + rng() * profile.jitter * 4,
        );
        rows.push({
          checkedAt,
          monitorId,
          region,
          statusCode: 504,
          isUp: false,
          dnsMs,
          tcpMs,
          tlsMs,
          ttfbMs,
          totalMs: dnsMs + tcpMs + tlsMs + ttfbMs,
          errorCode: "HTTP_504",
          errorMessage: "Transient upstream gateway timeout",
        });
        continue;
      }

      const tailSpike = rng() > 0.96 ? 1.85 + rng() * 0.9 : 1;
      const ttfbMs = Math.max(
        4,
        Math.round(
          (profile.ttfbBase + (rng() - 0.35) * profile.jitter) * tailSpike,
        ),
      );
      const totalMs = dnsMs + tcpMs + tlsMs + ttfbMs;

      rows.push({
        checkedAt,
        monitorId,
        region,
        statusCode: expectedStatus,
        isUp: true,
        dnsMs,
        tcpMs,
        tlsMs,
        ttfbMs,
        totalMs,
        errorCode: null,
        errorMessage: null,
      });
    }
  }

  return rows;
}

export async function seedDatabase(
  pool: Pool,
  db: PulseGridDb,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const referenceDate = options.referenceTime ?? new Date();
  const anchorMs =
    Math.floor(referenceDate.getTime() / (SAMPLE_INTERVAL_MINUTES * 60_000)) *
    (SAMPLE_INTERVAL_MINUTES * 60_000);

  await db
    .insert(users)
    .values({
      id: SEED_USER_ID,
      email: SEED_USER_EMAIL,
      passwordHash: hashDemoPassword("pulsegrid-demo-password"),
    })
    .onConflictDoNothing({ target: users.email });

  const [demoUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, SEED_USER_EMAIL))
    .limit(1);

  if (demoUser === undefined) {
    throw new Error(`Failed to resolve demo user ${SEED_USER_EMAIL}`);
  }

  const demoMonitors = buildDemoMonitors(demoUser.id);
  await db
    .insert(monitors)
    .values(demoMonitors)
    .onConflictDoNothing({ target: monitors.slug });

  const resolvedMonitors = await db
    .select({
      id: monitors.id,
      slug: monitors.slug,
      expectedStatus: monitors.expectedStatus,
    })
    .from(monitors)
    .where(eq(monitors.userId, demoUser.id));

  const monitorBySlug = new Map(
    resolvedMonitors.map((monitor) => [monitor.slug, monitor]),
  );

  const flakyMonitor = monitorBySlug.get("flaky-checkout-api");
  if (flakyMonitor === undefined) {
    throw new Error("Failed to resolve seeded flaky-checkout-api monitor");
  }

  const resolvedOutageStartMs = anchorMs - 20 * 3_600_000;
  const resolvedOutageEndMs = anchorMs - 18.5 * 3_600_000;
  const openIncidentStartMs = anchorMs - 45 * 60_000;

  await db
    .insert(incidents)
    .values([
      {
        id: SEED_INCIDENT_IDS.resolvedOutage,
        monitorId: flakyMonitor.id,
        status: "RESOLVED",
        startedAt: new Date(resolvedOutageStartMs),
        resolvedAt: new Date(resolvedOutageEndMs),
        causeSummary:
          "Upstream 503 Service Unavailable spike on checkout payment gateway",
        affectedRegions: ["ap-south-1", "eu-central-1"],
      },
      {
        id: SEED_INCIDENT_IDS.openDegradation,
        monitorId: flakyMonitor.id,
        status: "OPEN",
        startedAt: new Date(openIncidentStartMs),
        resolvedAt: null,
        causeSummary:
          "Consecutive HTTP 502 Bad Gateway responses and TLS handshake timeouts",
        affectedRegions: ["ap-south-1", "us-east-1"],
      },
    ])
    .onConflictDoNothing({ target: incidents.id });

  await db
    .insert(alertChannels)
    .values({
      id: SEED_ALERT_CHANNEL_ID,
      userId: demoUser.id,
      type: "WEBHOOK",
      targetUrl: "https://alerts.demo.pulsegrid.dev/hooks/oncall",
      secret: "whsec_pulsegrid_demo_signing_key",
      isEnabled: true,
    })
    .onConflictDoNothing({ target: alertChannels.id });

  await db
    .insert(monitorAlerts)
    .values({
      monitorId: flakyMonitor.id,
      alertChannelId: SEED_ALERT_CHANNEL_ID,
    })
    .onConflictDoNothing();

  const monitorKeyBySlug: Record<string, MonitorKey> = {
    "github-api": "githubApi",
    "cloudflare-dns": "cloudflareDns",
    "flaky-checkout-api": "flakyCheckout",
    "healthy-webhook-target": "healthyWebhook",
  };

  let telemetryChecksInserted = 0;

  for (const [slug, monitorKey] of Object.entries(monitorKeyBySlug)) {
    const monitor = monitorBySlug.get(slug);
    if (monitor === undefined) {
      continue;
    }

    const existingCheck = await db
      .select({ monitorId: telemetryChecks.monitorId })
      .from(telemetryChecks)
      .where(eq(telemetryChecks.monitorId, monitor.id))
      .limit(1);

    if (existingCheck.length > 0) {
      continue;
    }

    const rows = generateTelemetrySeries(
      monitorKey,
      monitor.id,
      monitor.expectedStatus,
      anchorMs,
      resolvedOutageStartMs,
      resolvedOutageEndMs,
      openIncidentStartMs,
    );

    telemetryChecksInserted += await insertTelemetryChecks(db, rows);
  }

  const rollupStart = new Date(anchorMs - (SEED_HOURS + 1) * 3_600_000);
  const rollupEnd = new Date(anchorMs + 3_600_000);
  await refreshHourlyRollup(pool, rollupStart, rollupEnd);

  return {
    userId: demoUser.id,
    monitorsSeeded: demoMonitors.length,
    incidentsSeeded: 2,
    alertChannelsSeeded: 1,
    telemetryChecksInserted,
    rollupRefreshed: true,
  };
}
