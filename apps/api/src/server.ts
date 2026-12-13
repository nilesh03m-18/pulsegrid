import Fastify, { type FastifyInstance } from "fastify";
import { healthResponseSchema, type HealthResponse } from "@pulsegrid/shared";

export function buildServer(): FastifyInstance {
  const app = Fastify({
    logger: process.env["NODE_ENV"] !== "test",
  });

  app.get("/health", async (): Promise<HealthResponse> => {
    return healthResponseSchema.parse({
      status: "ok",
      service: "api",
    });
  });

  return app;
}
