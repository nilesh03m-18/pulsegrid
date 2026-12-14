import {
  getLatestMonitorChecks,
  getMonitorByIdForUser,
  getMonitorLatencyPercentiles,
  getMonitorRegionalBreakdown,
  getMonitorTimeBucketSeries,
  getMonitorWaterfallAverages,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  apiErrorResponseSchema,
  monitorTelemetryResponseSchema,
  telemetryQuerySchema,
  uuidParamSchema,
  type TelemetryRange,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { notFound } from "../errors.js";
import { mapTelemetryCheckToDto } from "../lib/mappers.js";

export interface TelemetryRouteDeps {
  readonly db: PulseGridDb;
}

const RANGE_DURATIONS_MS: Readonly<Record<TelemetryRange, number>> = {
  "1h": 3_600_000,
  "24h": 24 * 3_600_000,
  "7d": 7 * 24 * 3_600_000,
  "30d": 30 * 24 * 3_600_000,
};

export function registerTelemetryRoutes(
  app: FastifyInstance,
  deps: TelemetryRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/monitors/:id/telemetry",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Telemetry"],
        summary:
          "Fetch aggregated telemetry, P50/P95/P99 latency, waterfall splits, regional breakdown, and latest 50 checks",
        params: uuidParamSchema,
        querystring: telemetryQuerySchema,
        response: {
          200: monitorTelemetryResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const entry = await getMonitorByIdForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );
      if (entry === null) {
        throw notFound("Monitor not found");
      }

      const range = request.query.range;
      const to = new Date();
      const from = new Date(to.getTime() - RANGE_DURATIONS_MS[range]);

      const [summary, waterfall, regions, series, recentChecks] =
        await Promise.all([
          getMonitorLatencyPercentiles(deps.db, {
            monitorId: entry.monitor.id,
            from,
            to,
          }),
          getMonitorWaterfallAverages(deps.db, {
            monitorId: entry.monitor.id,
            from,
            to,
          }),
          getMonitorRegionalBreakdown(deps.db, {
            monitorId: entry.monitor.id,
            from,
            to,
          }),
          getMonitorTimeBucketSeries(deps.db, {
            monitorId: entry.monitor.id,
            range,
            from,
            to,
          }),
          getLatestMonitorChecks(deps.db, {
            monitorId: entry.monitor.id,
            limit: 50,
          }),
        ]);

      return reply.code(200).send({
        monitorId: entry.monitor.id,
        range,
        from: from.toISOString(),
        to: to.toISOString(),
        summary: {
          sampleCount: summary.sampleCount,
          upCount: summary.upCount,
          uptimePercent: summary.uptimePercent,
          avgMs: summary.avgMs,
          minMs: summary.minMs,
          maxMs: summary.maxMs,
          p50Ms: summary.p50Ms,
          p95Ms: summary.p95Ms,
          p99Ms: summary.p99Ms,
        },
        waterfall,
        regions,
        series: series.map((point) => ({
          bucket: point.bucket.toISOString(),
          totalChecks: point.totalChecks,
          upChecks: point.upChecks,
          uptimePercent: point.uptimePercent,
          avgTotalMs: point.avgTotalMs,
          minTotalMs: point.minTotalMs,
          maxTotalMs: point.maxTotalMs,
        })),
        recentChecks: recentChecks.map(mapTelemetryCheckToDto),
      });
    },
  );
}
