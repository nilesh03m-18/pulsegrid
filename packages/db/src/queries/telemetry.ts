import {
  monitorRegionSchema,
  type MonitorRegion,
  type PublicDailyUptimeBucket,
  type PublicOperationalStatus,
  type TelemetryRange,
} from "@pulsegrid/shared";
import { desc, eq, sql } from "drizzle-orm";
import type { Pool } from "pg";
import { z } from "zod";
import type { PulseGridDb } from "../client.js";
import {
  telemetryChecks,
  type NewTelemetryCheck,
  type TelemetryCheck,
} from "../schema/index.js";

const DEFAULT_INSERT_BATCH_SIZE = 500;

const pgNumberSchema = z
  .union([z.number(), z.string()])
  .transform((value, ctx) => {
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isNaN(num)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Expected numeric PostgreSQL value, received "${String(value)}"`,
      });
      return z.NEVER;
    }
    return num;
  });

const nullablePgNumberSchema = z
  .union([z.null(), z.number(), z.string()])
  .transform((value, ctx) => {
    if (value === null) {
      return null;
    }
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isNaN(num)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Expected numeric PostgreSQL value or null, received "${String(value)}"`,
      });
      return z.NEVER;
    }
    return num;
  });

const pgDateSchema = z
  .union([z.date(), z.string()])
  .transform((value, ctx) => {
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Expected valid timestamp, received "${String(value)}"`,
      });
      return z.NEVER;
    }
    return parsed;
  });

const latencyPercentileRowSchema = z.object({
  sample_count: pgNumberSchema,
  up_count: pgNumberSchema,
  avg_ms: nullablePgNumberSchema,
  min_ms: nullablePgNumberSchema,
  max_ms: nullablePgNumberSchema,
  p50_ms: nullablePgNumberSchema,
  p95_ms: nullablePgNumberSchema,
  p99_ms: nullablePgNumberSchema,
});

const hourlyRollupRowSchema = z.object({
  bucket: pgDateSchema,
  monitor_id: z.string().uuid(),
  region: z.string(),
  total_checks: pgNumberSchema,
  up_checks: pgNumberSchema,
  avg_total_ms: pgNumberSchema,
  min_total_ms: pgNumberSchema,
  max_total_ms: pgNumberSchema,
});

const waterfallRowSchema = z.object({
  avg_dns_ms: nullablePgNumberSchema,
  avg_tcp_ms: nullablePgNumberSchema,
  avg_tls_ms: nullablePgNumberSchema,
  avg_ttfb_ms: nullablePgNumberSchema,
  avg_total_ms: nullablePgNumberSchema,
});

const regionalBreakdownRowSchema = z.object({
  region: monitorRegionSchema,
  sample_count: pgNumberSchema,
  up_count: pgNumberSchema,
  avg_ms: nullablePgNumberSchema,
  p50_ms: nullablePgNumberSchema,
  p95_ms: nullablePgNumberSchema,
  p99_ms: nullablePgNumberSchema,
});

const timeBucketSeriesRowSchema = z.object({
  bucket: pgDateSchema,
  total_checks: pgNumberSchema,
  up_checks: pgNumberSchema,
  avg_total_ms: nullablePgNumberSchema,
  min_total_ms: nullablePgNumberSchema,
  max_total_ms: nullablePgNumberSchema,
});

const latestCheckRowSchema = z.object({
  checked_at: pgDateSchema,
  monitor_id: z.string().uuid(),
  region: z.string(),
  status_code: z.number().int().nullable(),
  is_up: z.boolean(),
  dns_ms: z.number().int().nullable(),
  tcp_ms: z.number().int().nullable(),
  tls_ms: z.number().int().nullable(),
  ttfb_ms: z.number().int().nullable(),
  total_ms: z.number().int(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
});

const dailyUptimeRowSchema = z.object({
  day_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  total_checks: pgNumberSchema,
  up_checks: pgNumberSchema,
});

export interface LatencyPercentileQueryParams {
  monitorId: string;
  from: Date;
  to: Date;
  region?: string;
}

export interface LatencyPercentilesResult {
  sampleCount: number;
  upCount: number;
  uptimePercent: number | null;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}

export interface HourlyRollupQueryParams {
  monitorId: string;
  from: Date;
  to: Date;
  region?: string;
}

export interface HourlyRollupPoint {
  bucket: Date;
  monitorId: string;
  region: string;
  totalChecks: number;
  upChecks: number;
  avgTotalMs: number;
  minTotalMs: number;
  maxTotalMs: number;
}

export interface MonitorWindowParams {
  monitorId: string;
  from: Date;
  to: Date;
}

export interface WaterfallAveragesResult {
  avgDnsMs: number | null;
  avgTcpMs: number | null;
  avgTlsMs: number | null;
  avgTtfbMs: number | null;
  avgTotalMs: number | null;
}

export interface RegionalBreakdownPoint {
  region: MonitorRegion;
  sampleCount: number;
  upCount: number;
  uptimePercent: number | null;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}

export interface TimeBucketSeriesQueryParams extends MonitorWindowParams {
  range: TelemetryRange;
}

export interface TimeBucketSeriesPoint {
  bucket: Date;
  totalChecks: number;
  upChecks: number;
  uptimePercent: number | null;
  avgTotalMs: number | null;
  minTotalMs: number | null;
  maxTotalMs: number | null;
}

export async function insertTelemetryChecks(
  db: PulseGridDb,
  checks: readonly NewTelemetryCheck[],
  batchSize: number = DEFAULT_INSERT_BATCH_SIZE,
): Promise<number> {
  if (checks.length === 0) {
    return 0;
  }

  let inserted = 0;
  for (let offset = 0; offset < checks.length; offset += batchSize) {
    const chunk = checks.slice(offset, offset + batchSize);
    await db.insert(telemetryChecks).values(chunk);
    inserted += chunk.length;
  }

  return inserted;
}

export async function getMonitorLatencyPercentiles(
  db: PulseGridDb,
  params: LatencyPercentileQueryParams,
): Promise<LatencyPercentilesResult> {
  const regionFilter =
    params.region !== undefined ? sql`AND region = ${params.region}` : sql``;

  const result = await db.execute(sql`
    SELECT
      COUNT(*)::INT AS sample_count,
      COALESCE(SUM(CASE WHEN is_up THEN 1 ELSE 0 END), 0)::INT AS up_count,
      AVG(total_ms)::DOUBLE PRECISION AS avg_ms,
      MIN(total_ms)::INT AS min_ms,
      MAX(total_ms)::INT AS max_ms,
      PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p50_ms,
      PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p95_ms,
      PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p99_ms
    FROM telemetry_checks
    WHERE monitor_id = ${params.monitorId}::uuid
      AND checked_at >= ${params.from}
      AND checked_at <= ${params.to}
      ${regionFilter}
  `);

  const rawRow = result.rows[0];
  if (rawRow === undefined) {
    return {
      sampleCount: 0,
      upCount: 0,
      uptimePercent: null,
      avgMs: null,
      minMs: null,
      maxMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
    };
  }

  const parsed = latencyPercentileRowSchema.parse(rawRow);
  const uptimePercent =
    parsed.sample_count > 0
      ? (parsed.up_count / parsed.sample_count) * 100
      : null;

  return {
    sampleCount: parsed.sample_count,
    upCount: parsed.up_count,
    uptimePercent,
    avgMs: parsed.avg_ms,
    minMs: parsed.min_ms,
    maxMs: parsed.max_ms,
    p50Ms: parsed.p50_ms,
    p95Ms: parsed.p95_ms,
    p99Ms: parsed.p99_ms,
  };
}

export async function getMonitorHourlyRollup(
  db: PulseGridDb,
  params: HourlyRollupQueryParams,
): Promise<HourlyRollupPoint[]> {
  const regionFilter =
    params.region !== undefined ? sql`AND region = ${params.region}` : sql``;

  const result = await db.execute(sql`
    SELECT
      bucket,
      monitor_id,
      region,
      total_checks,
      up_checks,
      avg_total_ms,
      min_total_ms,
      max_total_ms
    FROM telemetry_hourly_rollup
    WHERE monitor_id = ${params.monitorId}::uuid
      AND bucket >= ${params.from}
      AND bucket <= ${params.to}
      ${regionFilter}
    ORDER BY bucket ASC, region ASC
  `);

  return result.rows.map((rawRow) => {
    const parsed = hourlyRollupRowSchema.parse(rawRow);
    return {
      bucket: parsed.bucket,
      monitorId: parsed.monitor_id,
      region: parsed.region,
      totalChecks: parsed.total_checks,
      upChecks: parsed.up_checks,
      avgTotalMs: parsed.avg_total_ms,
      minTotalMs: parsed.min_total_ms,
      maxTotalMs: parsed.max_total_ms,
    };
  });
}

export async function refreshHourlyRollup(
  pool: Pool,
  from: Date,
  to: Date,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(
      "CALL refresh_continuous_aggregate('telemetry_hourly_rollup', $1::timestamptz, $2::timestamptz)",
      [from.toISOString(), to.toISOString()],
    );
  } finally {
    client.release();
  }
}

export async function getMonitorWaterfallAverages(
  db: PulseGridDb,
  params: MonitorWindowParams,
): Promise<WaterfallAveragesResult> {
  const result = await db.execute(sql`
    SELECT
      AVG(dns_ms)::DOUBLE PRECISION AS avg_dns_ms,
      AVG(tcp_ms)::DOUBLE PRECISION AS avg_tcp_ms,
      AVG(tls_ms)::DOUBLE PRECISION AS avg_tls_ms,
      AVG(ttfb_ms)::DOUBLE PRECISION AS avg_ttfb_ms,
      AVG(total_ms)::DOUBLE PRECISION AS avg_total_ms
    FROM telemetry_checks
    WHERE monitor_id = ${params.monitorId}::uuid
      AND checked_at >= ${params.from}
      AND checked_at <= ${params.to}
  `);

  const rawRow = result.rows[0];
  if (rawRow === undefined) {
    return {
      avgDnsMs: null,
      avgTcpMs: null,
      avgTlsMs: null,
      avgTtfbMs: null,
      avgTotalMs: null,
    };
  }

  const parsed = waterfallRowSchema.parse(rawRow);
  return {
    avgDnsMs: parsed.avg_dns_ms,
    avgTcpMs: parsed.avg_tcp_ms,
    avgTlsMs: parsed.avg_tls_ms,
    avgTtfbMs: parsed.avg_ttfb_ms,
    avgTotalMs: parsed.avg_total_ms,
  };
}

export async function getMonitorRegionalBreakdown(
  db: PulseGridDb,
  params: MonitorWindowParams,
): Promise<RegionalBreakdownPoint[]> {
  const result = await db.execute(sql`
    SELECT
      region,
      COUNT(*)::INT AS sample_count,
      COALESCE(SUM(CASE WHEN is_up THEN 1 ELSE 0 END), 0)::INT AS up_count,
      AVG(total_ms)::DOUBLE PRECISION AS avg_ms,
      PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p50_ms,
      PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p95_ms,
      PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY total_ms)::DOUBLE PRECISION AS p99_ms
    FROM telemetry_checks
    WHERE monitor_id = ${params.monitorId}::uuid
      AND checked_at >= ${params.from}
      AND checked_at <= ${params.to}
    GROUP BY region
    ORDER BY region ASC
  `);

  return result.rows.map((rawRow) => {
    const parsed = regionalBreakdownRowSchema.parse(rawRow);
    const uptimePercent =
      parsed.sample_count > 0
        ? (parsed.up_count / parsed.sample_count) * 100
        : null;

    return {
      region: parsed.region,
      sampleCount: parsed.sample_count,
      upCount: parsed.up_count,
      uptimePercent,
      avgMs: parsed.avg_ms,
      p50Ms: parsed.p50_ms,
      p95Ms: parsed.p95_ms,
      p99Ms: parsed.p99_ms,
    };
  });
}

function mapTimeBucketRows(
  rows: readonly Record<string, unknown>[],
): TimeBucketSeriesPoint[] {
  return rows.map((rawRow) => {
    const parsed = timeBucketSeriesRowSchema.parse(rawRow);
    const uptimePercent =
      parsed.total_checks > 0
        ? (parsed.up_checks / parsed.total_checks) * 100
        : null;

    return {
      bucket: parsed.bucket,
      totalChecks: parsed.total_checks,
      upChecks: parsed.up_checks,
      uptimePercent,
      avgTotalMs: parsed.avg_total_ms,
      minTotalMs:
        parsed.min_total_ms !== null ? Math.round(parsed.min_total_ms) : null,
      maxTotalMs:
        parsed.max_total_ms !== null ? Math.round(parsed.max_total_ms) : null,
    };
  });
}

export async function getMonitorTimeBucketSeries(
  db: PulseGridDb,
  params: TimeBucketSeriesQueryParams,
): Promise<TimeBucketSeriesPoint[]> {
  switch (params.range) {
    case "1h": {
      const result = await db.execute(sql`
        SELECT
          time_bucket('1 minute', checked_at) AS bucket,
          COUNT(*)::INT AS total_checks,
          COALESCE(SUM(CASE WHEN is_up THEN 1 ELSE 0 END), 0)::INT AS up_checks,
          AVG(total_ms)::DOUBLE PRECISION AS avg_total_ms,
          MIN(total_ms)::INT AS min_total_ms,
          MAX(total_ms)::INT AS max_total_ms
        FROM telemetry_checks
        WHERE monitor_id = ${params.monitorId}::uuid
          AND checked_at >= ${params.from}
          AND checked_at <= ${params.to}
        GROUP BY bucket
        ORDER BY bucket ASC
      `);
      return mapTimeBucketRows(result.rows);
    }

    case "24h": {
      const result = await db.execute(sql`
        SELECT
          time_bucket('15 minutes', checked_at) AS bucket,
          COUNT(*)::INT AS total_checks,
          COALESCE(SUM(CASE WHEN is_up THEN 1 ELSE 0 END), 0)::INT AS up_checks,
          AVG(total_ms)::DOUBLE PRECISION AS avg_total_ms,
          MIN(total_ms)::INT AS min_total_ms,
          MAX(total_ms)::INT AS max_total_ms
        FROM telemetry_checks
        WHERE monitor_id = ${params.monitorId}::uuid
          AND checked_at >= ${params.from}
          AND checked_at <= ${params.to}
        GROUP BY bucket
        ORDER BY bucket ASC
      `);
      return mapTimeBucketRows(result.rows);
    }

    case "7d": {
      const result = await db.execute(sql`
        SELECT
          time_bucket('1 hour', bucket) AS bucket,
          COALESCE(SUM(total_checks), 0)::INT AS total_checks,
          COALESCE(SUM(up_checks), 0)::INT AS up_checks,
          CASE
            WHEN SUM(total_checks) > 0
              THEN (SUM(avg_total_ms * total_checks) / SUM(total_checks))::DOUBLE PRECISION
            ELSE NULL
          END AS avg_total_ms,
          MIN(min_total_ms)::INT AS min_total_ms,
          MAX(max_total_ms)::INT AS max_total_ms
        FROM telemetry_hourly_rollup
        WHERE monitor_id = ${params.monitorId}::uuid
          AND bucket >= ${params.from}
          AND bucket <= ${params.to}
        GROUP BY 1
        ORDER BY 1 ASC
      `);
      return mapTimeBucketRows(result.rows);
    }

    case "30d": {
      const result = await db.execute(sql`
        SELECT
          time_bucket('6 hours', bucket) AS bucket,
          COALESCE(SUM(total_checks), 0)::INT AS total_checks,
          COALESCE(SUM(up_checks), 0)::INT AS up_checks,
          CASE
            WHEN SUM(total_checks) > 0
              THEN (SUM(avg_total_ms * total_checks) / SUM(total_checks))::DOUBLE PRECISION
            ELSE NULL
          END AS avg_total_ms,
          MIN(min_total_ms)::INT AS min_total_ms,
          MAX(max_total_ms)::INT AS max_total_ms
        FROM telemetry_hourly_rollup
        WHERE monitor_id = ${params.monitorId}::uuid
          AND bucket >= ${params.from}
          AND bucket <= ${params.to}
        GROUP BY 1
        ORDER BY 1 ASC
      `);
      return mapTimeBucketRows(result.rows);
    }
  }
}

export async function getLatestMonitorChecks(
  db: PulseGridDb,
  params: { readonly monitorId: string; readonly limit?: number },
): Promise<TelemetryCheck[]> {
  const limit = params.limit ?? 50;
  return db
    .select()
    .from(telemetryChecks)
    .where(eq(telemetryChecks.monitorId, params.monitorId))
    .orderBy(desc(telemetryChecks.checkedAt))
    .limit(limit);
}

export async function getLatestCheckPerMonitor(
  db: PulseGridDb,
  monitorIds: readonly string[],
): Promise<Map<string, TelemetryCheck>> {
  const result = new Map<string, TelemetryCheck>();
  if (monitorIds.length === 0) {
    return result;
  }

  const rows = await db.execute(sql`
    SELECT DISTINCT ON (monitor_id)
      checked_at,
      monitor_id,
      region,
      status_code,
      is_up,
      dns_ms,
      tcp_ms,
      tls_ms,
      ttfb_ms,
      total_ms,
      error_code,
      error_message
    FROM telemetry_checks
    WHERE monitor_id IN (${sql.join(monitorIds.map((id) => sql`${id}::uuid`), sql`, `)})
    ORDER BY monitor_id, checked_at DESC
  `);

  for (const rawRow of rows.rows) {
    const parsed = latestCheckRowSchema.parse(rawRow);
    result.set(parsed.monitor_id, {
      checkedAt: parsed.checked_at,
      monitorId: parsed.monitor_id,
      region: parsed.region,
      statusCode: parsed.status_code,
      isUp: parsed.is_up,
      dnsMs: parsed.dns_ms,
      tcpMs: parsed.tcp_ms,
      tlsMs: parsed.tls_ms,
      ttfbMs: parsed.ttfb_ms,
      totalMs: parsed.total_ms,
      errorCode: parsed.error_code,
      errorMessage: parsed.error_message,
    });
  }

  return result;
}

function classifyUptimeStatus(
  totalChecks: number,
  uptimePercent: number | null,
): PublicOperationalStatus {
  if (totalChecks === 0 || uptimePercent === null) {
    return "NO_DATA";
  }
  if (uptimePercent >= 99.5) {
    return "OPERATIONAL";
  }
  if (uptimePercent >= 95.0) {
    return "DEGRADED";
  }
  return "MAJOR_OUTAGE";
}

export async function getMonitorDailyUptimeBuckets(
  db: PulseGridDb,
  params: { readonly monitorId: string; readonly days?: number; readonly now?: Date },
): Promise<PublicDailyUptimeBucket[]> {
  const days = params.days ?? 90;
  const now = params.now ?? new Date();

  const endUtcMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const startUtcMidnight = endUtcMidnight - (days - 1) * 86_400_000;
  const startDate = new Date(startUtcMidnight);

  const result = await db.execute(sql`
    SELECT
      to_char(bucket AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day_date,
      COALESCE(SUM(total_checks), 0)::INT AS total_checks,
      COALESCE(SUM(up_checks), 0)::INT AS up_checks
    FROM telemetry_hourly_rollup
    WHERE monitor_id = ${params.monitorId}::uuid
      AND bucket >= ${startDate}
    GROUP BY day_date
    ORDER BY day_date ASC
  `);

  const byDate = new Map<
    string,
    { readonly totalChecks: number; readonly upChecks: number }
  >();
  for (const rawRow of result.rows) {
    const parsed = dailyUptimeRowSchema.parse(rawRow);
    byDate.set(parsed.day_date, {
      totalChecks: parsed.total_checks,
      upChecks: parsed.up_checks,
    });
  }

  const buckets: PublicDailyUptimeBucket[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const dayDate = new Date(startUtcMidnight + offset * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const counts = byDate.get(dayDate);
    const totalChecks = counts?.totalChecks ?? 0;
    const upChecks = counts?.upChecks ?? 0;
    const uptimePercent =
      totalChecks > 0 ? (upChecks / totalChecks) * 100 : null;

    buckets.push({
      date: dayDate,
      totalChecks,
      upChecks,
      uptimePercent,
      status: classifyUptimeStatus(totalChecks, uptimePercent),
    });
  }

  return buckets;
}
