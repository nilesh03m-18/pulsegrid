import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { z } from "zod";
import type { PulseGridDb } from "../client.js";
import { telemetryChecks, type NewTelemetryCheck } from "../schema/index.js";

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
