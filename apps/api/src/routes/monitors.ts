import { randomBytes } from "node:crypto";
import {
  createMonitorForUser,
  deleteMonitorForUser,
  getLatestCheckPerMonitor,
  getMonitorByIdForUser,
  listMonitorsByUser,
  updateMonitorForUser,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  apiErrorResponseSchema,
  createMonitorBodySchema,
  deletedResponseSchema,
  getMonitorFailureKey,
  monitorListResponseSchema,
  monitorResponseSchema,
  updateMonitorBodySchema,
  uuidParamSchema,
} from "@pulsegrid/shared";
import { validateTargetUrl } from "@pulsegrid/shared/ssrf";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import type { ApiConfig } from "../config.js";
import { badRequest, notFound } from "../errors.js";
import { mapMonitorToDto } from "../lib/mappers.js";
import {
  removeSingleMonitorSchedulers,
  syncSingleMonitorSchedulers,
  type ProbeQueueMap,
} from "../lib/queues.js";
import type { SseHub } from "../lib/sse-hub.js";

export interface MonitorRouteDeps {
  readonly db: PulseGridDb;
  readonly redis: Redis;
  readonly probeQueues: ProbeQueueMap;
  readonly sseHub: SseHub;
  readonly config: Pick<ApiConfig, "allowLocalTargets">;
}

function generateMonitorSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const prefix = base.length >= 2 ? base : "monitor";
  const suffix = randomBytes(3).toString("hex");
  return `${prefix}-${suffix}`;
}

export function registerMonitorRoutes(
  app: FastifyInstance,
  deps: MonitorRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/monitors",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Monitors"],
        summary: "List all monitors belonging to the authenticated user",
        response: {
          200: monitorListResponseSchema,
          401: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const entries = await listMonitorsByUser(deps.db, request.user.sub);
      const latestByMonitor = await getLatestCheckPerMonitor(
        deps.db,
        entries.map((entry) => entry.monitor.id),
      );

      return reply.code(200).send({
        monitors: entries.map((entry) =>
          mapMonitorToDto(entry, latestByMonitor.get(entry.monitor.id)),
        ),
      });
    },
  );

  typedApp.post(
    "/api/monitors",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Monitors"],
        summary: "Create a new HTTP/HTTPS monitor and sync BullMQ schedulers",
        body: createMonitorBodySchema,
        response: {
          201: monitorResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      await validateTargetUrl(body.url, {
        allowLocalTargets: deps.config.allowLocalTargets,
      });

      const slug = body.slug ?? generateMonitorSlug(body.name);
      const createdResult = await createMonitorForUser(deps.db, {
        userId: request.user.sub,
        name: body.name,
        url: body.url,
        method: body.method,
        headersJson: body.headersJson,
        expectedStatus: body.expectedStatus,
        intervalSeconds: body.intervalSeconds,
        timeoutMs: body.timeoutMs,
        regions: [...body.regions],
        failureThreshold: body.failureThreshold,
        isPaused: body.isPaused,
        slug,
        isPublic: body.isPublic,
        alertChannelIds: body.alertChannelIds,
      });

      if (!createdResult.ok) {
        throw badRequest(
          "INVALID_ALERT_CHANNELS",
          "One or more alertChannelIds do not belong to the authenticated user",
        );
      }

      deps.sseHub.setMonitorOwner(
        createdResult.data.monitor.id,
        request.user.sub,
      );
      await syncSingleMonitorSchedulers(
        deps.probeQueues,
        createdResult.data.monitor,
      );

      return reply.code(201).send(mapMonitorToDto(createdResult.data, undefined));
    },
  );

  typedApp.get(
    "/api/monitors/:id",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Monitors"],
        summary: "Get monitor details by ID (tenant-scoped)",
        params: uuidParamSchema,
        response: {
          200: monitorResponseSchema,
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

      const latestByMonitor = await getLatestCheckPerMonitor(deps.db, [
        entry.monitor.id,
      ]);

      return reply
        .code(200)
        .send(mapMonitorToDto(entry, latestByMonitor.get(entry.monitor.id)));
    },
  );

  typedApp.patch(
    "/api/monitors/:id",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Monitors"],
        summary: "Update monitor configuration or pause state and resync BullMQ schedulers",
        params: uuidParamSchema,
        body: updateMonitorBodySchema,
        response: {
          200: monitorResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      if (body.url !== undefined) {
        await validateTargetUrl(body.url, {
          allowLocalTargets: deps.config.allowLocalTargets,
        });
      }

      const updatedResult = await updateMonitorForUser(deps.db, {
        userId: request.user.sub,
        monitorId: request.params.id,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.url !== undefined ? { url: body.url } : {}),
        ...(body.method !== undefined ? { method: body.method } : {}),
        ...(body.headersJson !== undefined
          ? { headersJson: body.headersJson }
          : {}),
        ...(body.expectedStatus !== undefined
          ? { expectedStatus: body.expectedStatus }
          : {}),
        ...(body.intervalSeconds !== undefined
          ? { intervalSeconds: body.intervalSeconds }
          : {}),
        ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
        ...(body.regions !== undefined ? { regions: [...body.regions] } : {}),
        ...(body.failureThreshold !== undefined
          ? { failureThreshold: body.failureThreshold }
          : {}),
        ...(body.isPaused !== undefined ? { isPaused: body.isPaused } : {}),
        ...(body.slug !== undefined ? { slug: body.slug } : {}),
        ...(body.isPublic !== undefined ? { isPublic: body.isPublic } : {}),
        ...(body.alertChannelIds !== undefined
          ? { alertChannelIds: body.alertChannelIds }
          : {}),
      });

      if (!updatedResult.ok) {
        if (updatedResult.reason === "INVALID_ALERT_CHANNELS") {
          throw badRequest(
            "INVALID_ALERT_CHANNELS",
            "One or more alertChannelIds do not belong to the authenticated user",
          );
        }
        throw notFound("Monitor not found");
      }

      await syncSingleMonitorSchedulers(
        deps.probeQueues,
        updatedResult.data.monitor,
      );

      const latestByMonitor = await getLatestCheckPerMonitor(deps.db, [
        updatedResult.data.monitor.id,
      ]);

      return reply
        .code(200)
        .send(
          mapMonitorToDto(
            updatedResult.data,
            latestByMonitor.get(updatedResult.data.monitor.id),
          ),
        );
    },
  );

  typedApp.delete(
    "/api/monitors/:id",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Monitors"],
        summary: "Delete a monitor and remove its BullMQ schedulers",
        params: uuidParamSchema,
        response: {
          200: deletedResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const deletedId = await deleteMonitorForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );
      if (deletedId === null) {
        throw notFound("Monitor not found");
      }

      deps.sseHub.deleteMonitorOwner(deletedId);
      await Promise.all([
        removeSingleMonitorSchedulers(deps.probeQueues, deletedId),
        deps.redis.del(getMonitorFailureKey(deletedId)),
      ]);

      return reply.code(200).send({
        deleted: true as const,
        id: deletedId,
      });
    },
  );
}
