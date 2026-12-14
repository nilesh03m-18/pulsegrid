import fastifyCors from "@fastify/cors";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import { createDbClient, type DbClientHandle } from "@pulsegrid/db";
import Fastify, { type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { Redis } from "ioredis";
import {
  loadApiConfig,
  type ApiConfig,
  type ApiConfigOverrides,
} from "./config.js";
import { registerErrorHandlers } from "./errors.js";
import {
  createApiProbeQueues,
  createBullmqRedis,
  type ApiProbeQueuesHandle,
} from "./lib/queues.js";
import { SseHub } from "./lib/sse-hub.js";
import { AUTH_COOKIE_NAME, registerAuthPlugin } from "./plugins/auth.js";
import { registerAlertRoutes } from "./routes/alerts.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerIncidentRoutes } from "./routes/incidents.js";
import { registerMonitorRoutes } from "./routes/monitors.js";
import { registerPublicStatusRoutes } from "./routes/public-status.js";
import { registerStreamRoutes } from "./routes/stream.js";
import { registerTelemetryRoutes } from "./routes/telemetry.js";

export interface BuildAppOptions {
  readonly configOverrides?: ApiConfigOverrides;
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const config: ApiConfig = loadApiConfig(options.configOverrides);

  const app = Fastify({
    logger: config.loggerEnabled
      ? { level: config.logLevel }
      : false,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const dbHandle: DbClientHandle = createDbClient({
    connectionString: config.databaseUrl,
  });
  const commandRedis = new Redis(config.redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });
  const rateLimitRedis = new Redis(config.redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
  });
  const bullmqRedis = createBullmqRedis(config.redisUrl);
  const probeQueuesHandle: ApiProbeQueuesHandle = createApiProbeQueues({
    connection: bullmqRedis,
    prefix: config.redisPrefix,
  });
  const sseHub = new SseHub({
    redisUrl: config.redisUrl,
    db: dbHandle.db,
    logger: app.log,
  });

  app.decorate("probeQueues", probeQueuesHandle.probeQueues);
  app.decorate("sseHub", sseHub);

  app.addHook("onClose", async () => {
    await sseHub.close();
    await probeQueuesHandle.close();
    await Promise.allSettled([
      commandRedis.quit(),
      rateLimitRedis.quit(),
      bullmqRedis.quit(),
    ]);
    await dbHandle.close();
  });

  try {
    await app.register(fastifySwagger, {
      openapi: {
        openapi: "3.1.0",
        info: {
          title: "PulseGrid API",
          description:
            "Distributed Uptime & API Telemetry Control Plane (Fastify v5 + TimescaleDB + BullMQ)",
          version: "0.1.0",
        },
        components: {
          securitySchemes: {
            cookieAuth: {
              type: "apiKey",
              in: "cookie",
              name: AUTH_COOKIE_NAME,
            },
          },
        },
      },
      transform: jsonSchemaTransform,
    });

    await app.register(fastifySwaggerUi, {
      routePrefix: "/docs",
      uiConfig: {
        docExpansion: "list",
        deepLinking: true,
      },
    });

    await app.register(fastifyCors, {
      origin: [...config.webOrigins],
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    });

    await app.register(fastifyRateLimit, {
      global: false,
      redis: rateLimitRedis,
      nameSpace: `${config.redisPrefix}:rl:`,
      keyGenerator: (request) => request.ip,
    });

    await registerAuthPlugin(app, config);
    registerErrorHandlers(app);

    await sseHub.start();

    registerHealthRoutes(app, {
      dbHandle,
      redis: commandRedis,
    });
    registerAuthRoutes(app, {
      db: dbHandle.db,
      config,
    });
    registerMonitorRoutes(app, {
      db: dbHandle.db,
      redis: commandRedis,
      probeQueues: probeQueuesHandle.probeQueues,
      sseHub,
      config,
    });
    registerTelemetryRoutes(app, {
      db: dbHandle.db,
    });
    registerIncidentRoutes(app, {
      db: dbHandle.db,
    });
    registerAlertRoutes(app, {
      db: dbHandle.db,
      config,
    });
    registerPublicStatusRoutes(app, {
      db: dbHandle.db,
      config,
    });
    registerStreamRoutes(app, {
      db: dbHandle.db,
      sseHub,
      config,
    });

    await app.ready();
    return app;
  } catch (error) {
    await app.close().catch(() => undefined);
    throw error;
  }
}
