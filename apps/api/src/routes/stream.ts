import { getMonitorByIdForUser, type PulseGridDb } from "@pulsegrid/db";
import { apiErrorResponseSchema, streamQuerySchema } from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { ApiConfig } from "../config.js";
import { notFound } from "../errors.js";
import type { SseHub } from "../lib/sse-hub.js";

export interface StreamRouteDeps {
  readonly db: PulseGridDb;
  readonly sseHub: SseHub;
  readonly config: Pick<ApiConfig, "webOrigins" | "sseHeartbeatMs">;
}

function resolveAllowedCorsOrigin(
  requestOrigin: string | undefined,
  allowedOrigins: readonly string[],
): string | undefined {
  if (requestOrigin === undefined || requestOrigin.length === 0) {
    return undefined;
  }

  if (
    allowedOrigins.includes("*") ||
    allowedOrigins.includes(requestOrigin)
  ) {
    return requestOrigin;
  }

  return undefined;
}

export function registerStreamRoutes(
  app: FastifyInstance,
  deps: StreamRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/stream",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Stream"],
        summary:
          "Subscribe to real-time owner-scoped probe and incident Server-Sent Events",
        querystring: streamQuerySchema,
        response: {
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const monitorIdFilter = request.query.monitorId;
      if (monitorIdFilter !== undefined) {
        const ownedMonitor = await getMonitorByIdForUser(
          deps.db,
          monitorIdFilter,
          request.user.sub,
        );
        if (ownedMonitor === null) {
          throw notFound("Monitor not found");
        }
        deps.sseHub.setMonitorOwner(monitorIdFilter, request.user.sub);
      }

      const headers: Record<string, string> = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      };

      const corsOrigin = resolveAllowedCorsOrigin(
        request.headers.origin,
        deps.config.webOrigins,
      );
      if (corsOrigin !== undefined) {
        headers["Access-Control-Allow-Origin"] = corsOrigin;
        headers["Access-Control-Allow-Credentials"] = "true";
        headers["Vary"] = "Origin";
      }

      reply.hijack();
      reply.raw.writeHead(200, headers);
      reply.raw.flushHeaders();

      deps.sseHub.registerClient({
        userId: request.user.sub,
        req: request.raw,
        res: reply.raw,
        ...(monitorIdFilter !== undefined ? { monitorIdFilter } : {}),
        heartbeatMs: deps.config.sseHeartbeatMs,
      });
    },
  );
}
