import { pingDatabase, type DbClientHandle } from "@pulsegrid/db";
import {
  apiHealthResponseSchema,
  type DependencyStatus,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";

export interface HealthRouteDeps {
  readonly dbHandle: DbClientHandle;
  readonly redis: Redis;
}

const HEALTH_TIMEOUT_MS = 2_000;

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error("Health check timed out"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/health",
    {
      schema: {
        tags: ["Health"],
        summary: "Check API, PostgreSQL/TimescaleDB, and Redis health",
        response: {
          200: apiHealthResponseSchema,
          503: apiHealthResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const [pgStatus, redisStatus] = await Promise.all([
        withTimeout(pingDatabase(deps.dbHandle.pool), HEALTH_TIMEOUT_MS)
          .then((): DependencyStatus => "ok")
          .catch((): DependencyStatus => "error"),
        withTimeout(deps.redis.ping(), HEALTH_TIMEOUT_MS)
          .then((res): DependencyStatus => (res === "PONG" ? "ok" : "error"))
          .catch((): DependencyStatus => "error"),
      ]);

      const healthy = pgStatus === "ok" && redisStatus === "ok";
      const payload = {
        status: healthy ? ("ok" as const) : ("degraded" as const),
        service: "api" as const,
        timestamp: new Date().toISOString(),
        checks: {
          postgres: pgStatus,
          redis: redisStatus,
        },
      };

      return reply.code(healthy ? 200 : 503).send(payload);
    },
  );
}
