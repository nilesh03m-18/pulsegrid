import {
  getLatestCheckPerMonitor,
  getMonitorDailyUptimeBuckets,
  getPublicMonitorBySlug,
  listIncidentsForMonitor,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  apiErrorResponseSchema,
  monitorHttpMethodSchema,
  monitorRegionSchema,
  publicStatusResponseSchema,
  slugParamSchema,
  type PublicMonitorStatus,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { ApiConfig } from "../config.js";
import { notFound } from "../errors.js";
import {
  derivePublicOperationalStatus,
  mapPublicIncidentToDto,
} from "../lib/mappers.js";

export interface PublicStatusRouteDeps {
  readonly db: PulseGridDb;
  readonly config: Pick<
    ApiConfig,
    "publicStatusRateLimitMax" | "publicStatusRateLimitTimeWindowMs"
  >;
}

export function registerPublicStatusRoutes(
  app: FastifyInstance,
  deps: PublicStatusRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/public/status/:slug",
    {
      config: {
        rateLimit: {
          max: deps.config.publicStatusRateLimitMax,
          timeWindow: deps.config.publicStatusRateLimitTimeWindowMs,
        },
      },
      schema: {
        tags: ["Public Status"],
        summary:
          "Fetch sanitized unauthenticated status page metrics and 90-day uptime history by monitor slug",
        params: slugParamSchema,
        response: {
          200: publicStatusResponseSchema,
          404: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const found = await getPublicMonitorBySlug(deps.db, request.params.slug);
      if (found === null) {
        throw notFound("Public status page not found");
      }

      const [latestByMonitor, dailyUptime, incidentRows] = await Promise.all([
        getLatestCheckPerMonitor(deps.db, [found.monitor.id]),
        getMonitorDailyUptimeBuckets(deps.db, {
          monitorId: found.monitor.id,
          days: 90,
        }),
        listIncidentsForMonitor(deps.db, found.monitor.id, 30),
      ]);

      const latestCheck = latestByMonitor.get(found.monitor.id);
      const operationalStatus = derivePublicOperationalStatus({
        isPaused: found.monitor.isPaused,
        activeIncidentId: found.activeIncidentId,
        latestCheck,
      });

      let total90d = 0;
      let up90d = 0;
      for (const bucket of dailyUptime) {
        total90d += bucket.totalChecks;
        up90d += bucket.upChecks;
      }
      const uptime90dPercent =
        total90d > 0 ? (up90d / total90d) * 100 : null;

      const parsedRegions = found.monitor.regions
        .map((region) => monitorRegionSchema.safeParse(region))
        .filter((res) => res.success)
        .map((res) => res.data);

      const methodParsed = monitorHttpMethodSchema.safeParse(
        found.monitor.method,
      );

      const monitorSummary: PublicMonitorStatus = {
        id: found.monitor.id,
        name: found.monitor.name,
        slug: found.monitor.slug,
        method: methodParsed.success ? methodParsed.data : "GET",
        regions: parsedRegions,
        intervalSeconds: found.monitor.intervalSeconds,
        isPaused: found.monitor.isPaused,
        operationalStatus,
        uptime90dPercent,
        lastCheckedAt:
          latestCheck !== undefined ? latestCheck.checkedAt.toISOString() : null,
        lastLatencyMs: latestCheck !== undefined ? latestCheck.totalMs : null,
      };

      return reply.code(200).send({
        slug: found.monitor.slug,
        overallStatus: operationalStatus,
        updatedAt: new Date().toISOString(),
        monitor: monitorSummary,
        monitors: [monitorSummary],
        dailyUptime,
        incidents: incidentRows.map(mapPublicIncidentToDto),
      });
    },
  );
}
