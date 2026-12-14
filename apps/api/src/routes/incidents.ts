import {
  acknowledgeIncidentForUser,
  getMonitorByIdForUser,
  listIncidentsForMonitor,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  apiErrorResponseSchema,
  incidentListQuerySchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  uuidParamSchema,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { conflict, notFound } from "../errors.js";
import { mapIncidentToDto } from "../lib/mappers.js";

export interface IncidentRouteDeps {
  readonly db: PulseGridDb;
}

export function registerIncidentRoutes(
  app: FastifyInstance,
  deps: IncidentRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/monitors/:id/incidents",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Incidents"],
        summary: "List incidents for a monitor owned by the authenticated user",
        params: uuidParamSchema,
        querystring: incidentListQuerySchema,
        response: {
          200: incidentListResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const monitor = await getMonitorByIdForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );
      if (monitor === null) {
        throw notFound("Monitor not found");
      }

      const incidentRows = await listIncidentsForMonitor(
        deps.db,
        monitor.monitor.id,
        request.query.limit,
      );

      return reply.code(200).send({
        incidents: incidentRows.map(mapIncidentToDto),
      });
    },
  );

  typedApp.post(
    "/api/incidents/:id/acknowledge",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Incidents"],
        summary: "Acknowledge an open incident owned by the authenticated user",
        params: uuidParamSchema,
        response: {
          200: incidentResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const outcome = await acknowledgeIncidentForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );

      if (outcome.status === "NOT_FOUND") {
        throw notFound("Incident not found");
      }

      if (outcome.status === "ALREADY_RESOLVED") {
        throw conflict(
          "Resolved incidents cannot be acknowledged",
          "INCIDENT_ALREADY_RESOLVED",
        );
      }

      return reply.code(200).send(mapIncidentToDto(outcome.incident));
    },
  );
}
