import { randomBytes } from "node:crypto";
import {
  createAlertChannelForUser,
  deleteAlertChannelForUser,
  getAlertChannelByIdForUser,
  listAlertChannelsByUser,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  alertChannelListResponseSchema,
  alertChannelResponseSchema,
  alertTestResponseSchema,
  apiErrorResponseSchema,
  createAlertChannelBodySchema,
  deletedResponseSchema,
  uuidParamSchema,
} from "@pulsegrid/shared";
import { SsrfValidationError, validateTargetUrl } from "@pulsegrid/shared/ssrf";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { ApiConfig } from "../config.js";
import { badGateway, notFound } from "../errors.js";
import { sendTestAlert } from "../lib/alert-delivery.js";
import { mapAlertChannelToDto } from "../lib/mappers.js";

export interface AlertRouteDeps {
  readonly db: PulseGridDb;
  readonly config: Pick<ApiConfig, "allowLocalTargets">;
}

function generateSigningSecret(): string {
  return `whsec_${randomBytes(16).toString("hex")}`;
}

export function registerAlertRoutes(
  app: FastifyInstance,
  deps: AlertRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    "/api/alerts",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Alerts"],
        summary: "List alert channels owned by the authenticated user",
        response: {
          200: alertChannelListResponseSchema,
          401: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const channels = await listAlertChannelsByUser(deps.db, request.user.sub);
      return reply.code(200).send({
        channels: channels.map(mapAlertChannelToDto),
      });
    },
  );

  typedApp.post(
    "/api/alerts",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Alerts"],
        summary: "Create a webhook, Discord, or Slack alert channel with SSRF validation",
        body: createAlertChannelBodySchema,
        response: {
          201: alertChannelResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      await validateTargetUrl(request.body.targetUrl, {
        allowLocalTargets: deps.config.allowLocalTargets,
      });

      const secret = request.body.secret ?? generateSigningSecret();
      const created = await createAlertChannelForUser(deps.db, {
        userId: request.user.sub,
        type: request.body.type,
        targetUrl: request.body.targetUrl,
        secret,
        isEnabled: request.body.isEnabled,
      });

      return reply.code(201).send(mapAlertChannelToDto(created));
    },
  );

  typedApp.delete(
    "/api/alerts/:id",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Alerts"],
        summary: "Delete an alert channel owned by the authenticated user",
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
      const deletedId = await deleteAlertChannelForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );
      if (deletedId === null) {
        throw notFound("Alert channel not found");
      }

      return reply.code(200).send({
        deleted: true as const,
        id: deletedId,
      });
    },
  );

  typedApp.post(
    "/api/alerts/:id/test",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Alerts"],
        summary: "Deliver a signed HMAC-SHA256 test payload to an alert channel",
        params: uuidParamSchema,
        response: {
          200: alertTestResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          502: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const channel = await getAlertChannelByIdForUser(
        deps.db,
        request.params.id,
        request.user.sub,
      );
      if (channel === null) {
        throw notFound("Alert channel not found");
      }

      try {
        const result = await sendTestAlert({
          channel,
          allowLocalTargets: deps.config.allowLocalTargets,
        });

        if (result.statusCode < 200 || result.statusCode >= 300) {
          throw badGateway(
            "ALERT_DELIVERY_FAILED",
            `Alert endpoint responded with HTTP ${String(result.statusCode)}`,
            { statusCode: result.statusCode },
          );
        }

        return reply.code(200).send({
          delivered: true as const,
          statusCode: result.statusCode,
          durationMs: result.durationMs,
          signed: result.signed,
        });
      } catch (error) {
        if (
          error instanceof SsrfValidationError ||
          (error instanceof Error && error.name === "SsrfValidationError")
        ) {
          throw error;
        }
        if (error instanceof Error && error.name === "ApiError") {
          throw error;
        }
        const detail = error instanceof Error ? error.message : String(error);
        throw badGateway(
          "ALERT_DELIVERY_FAILED",
          `Test alert delivery failed: ${detail}`,
        );
      }
    },
  );
}
