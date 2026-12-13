import { createHmac } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { getAlertChannelById, type PulseGridDb } from "@pulsegrid/db";
import {
  alertJobPayloadSchema,
  type AlertChannelType,
  type AlertJobPayload,
} from "@pulsegrid/shared";
import {
  SsrfValidationError,
  validateTargetUrl,
  type ValidatedTarget,
} from "@pulsegrid/shared/ssrf";
import { UnrecoverableError, Worker, type WorkerOptions } from "bullmq";
import type { Redis } from "ioredis";
import { createPinnedLookup } from "./pinned-lookup.js";
import { ALERT_QUEUE_NAME } from "@pulsegrid/shared";

const DEFAULT_ALERT_DELIVERY_TIMEOUT_MS = 10_000;

export interface AlertWorkerDeps {
  readonly db: PulseGridDb;
  readonly allowLocalTargets?: boolean;
  readonly deliveryTimeoutMs?: number;
}

export interface AlertDeliveryResult {
  readonly delivered: boolean;
  readonly skipped: boolean;
  readonly statusCode: number | null;
}

export interface CreateAlertWorkerOptions {
  readonly connection: Redis;
  readonly db: PulseGridDb;
  readonly concurrency: number;
  readonly allowLocalTargets?: boolean;
  readonly deliveryTimeoutMs?: number;
  readonly prefix?: string;
}

export function signAlertPayload(rawBody: string, secret: string): string {
  const digest = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function formatAlertPayload(
  channelType: AlertChannelType,
  payload: AlertJobPayload,
): Record<string, unknown> {
  const isOpen = payload.transition === "OPEN";
  const statusLabel = isOpen ? "INCIDENT OPENED" : "INCIDENT RESOLVED";
  const eventName = isOpen ? "incident.opened" : "incident.resolved";

  switch (channelType) {
    case "WEBHOOK":
      return {
        event: eventName,
        eventId: payload.eventId,
        occurredAt: payload.occurredAt,
        incident: {
          id: payload.incidentId,
          status: payload.transition,
          causeSummary: payload.causeSummary,
          affectedRegions: payload.affectedRegions,
          startedAt: payload.startedAt,
          resolvedAt: payload.resolvedAt,
        },
        monitor: {
          id: payload.monitorId,
          name: payload.monitorName,
          url: payload.monitorUrl,
          region: payload.region,
        },
      };

    case "DISCORD":
      return {
        content: `[PulseGrid] ${statusLabel}: ${payload.monitorName}`,
        embeds: [
          {
            title: `${statusLabel}: ${payload.monitorName}`,
            url: payload.monitorUrl,
            color: isOpen ? 0xef4444 : 0x10b981,
            description: payload.causeSummary,
            fields: [
              { name: "Region", value: payload.region, inline: true },
              {
                name: "Affected Regions",
                value: payload.affectedRegions.join(", "),
                inline: true,
              },
              { name: "Incident ID", value: payload.incidentId, inline: false },
            ],
            timestamp: payload.occurredAt,
          },
        ],
      };

    case "SLACK":
      return {
        text: `[PulseGrid] ${statusLabel}: ${payload.monitorName} (${payload.region}) — ${payload.causeSummary}`,
        blocks: [
          {
            type: "header",
            text: {
              type: "plain_text",
              text: `[PulseGrid] ${statusLabel}: ${payload.monitorName}`,
            },
          },
          {
            type: "section",
            fields: [
              { type: "mrkdwn", text: `*Target:*\n${payload.monitorUrl}` },
              {
                type: "mrkdwn",
                text: `*Affected Regions:*\n${payload.affectedRegions.join(", ")}`,
              },
              { type: "mrkdwn", text: `*Reason:*\n${payload.causeSummary}` },
              { type: "mrkdwn", text: `*Incident ID:*\n${payload.incidentId}` },
            ],
          },
        ],
      };
  }
}

function sendSignedHttpPost(params: {
  readonly target: ValidatedTarget;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}): Promise<number> {
  return new Promise((resolve, reject) => {
    const isHttps = params.target.url.protocol === "https:";
    const defaultPort = isHttps ? 443 : 80;
    const port =
      params.target.url.port.length > 0
        ? Number(params.target.url.port)
        : defaultPort;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, params.timeoutMs);

    const requestOptions: https.RequestOptions = {
      protocol: params.target.url.protocol,
      hostname: params.target.hostname,
      port,
      family: params.target.family,
      path: `${params.target.url.pathname}${params.target.url.search}`,
      method: "POST",
      headers: {
        ...params.headers,
        "content-length": String(Buffer.byteLength(params.body, "utf8")),
      },
      agent: false,
      lookup: createPinnedLookup(params.target),
      signal: controller.signal,
    };

    const req = isHttps
      ? https.request(requestOptions)
      : http.request(requestOptions);

    let settled = false;
    const finish = (err: Error | null, statusCode?: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (err !== null) {
        reject(err);
        return;
      }
      resolve(statusCode ?? 0);
    };

    req.once("response", (res) => {
      res.resume();
      res.once("end", () => {
        finish(null, res.statusCode ?? 0);
      });
      res.once("error", (err) => {
        finish(err);
      });
    });

    req.once("error", (err) => {
      finish(err);
    });

    req.write(params.body, "utf8");
    req.end();
  });
}

export async function deliverAlertJob(
  deps: AlertWorkerDeps,
  rawPayload: unknown,
): Promise<AlertDeliveryResult> {
  const payload = alertJobPayloadSchema.parse(rawPayload);
  const channel = await getAlertChannelById(deps.db, payload.alertChannelId);

  if (channel === null || !channel.isEnabled) {
    return {
      delivered: false,
      skipped: true,
      statusCode: null,
    };
  }

  let validatedTarget: ValidatedTarget;
  try {
    validatedTarget = await validateTargetUrl(channel.targetUrl, {
      ...(deps.allowLocalTargets !== undefined
        ? { allowLocalTargets: deps.allowLocalTargets }
        : {}),
    });
  } catch (error) {
    if (error instanceof SsrfValidationError) {
      throw new UnrecoverableError(
        `SSRF blocked alert channel ${channel.id}: ${error.message}`,
      );
    }
    throw error;
  }

  const formattedBody = JSON.stringify(
    formatAlertPayload(payload.channelType, payload),
  );
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "PulseGrid-AlertDispatcher/1.0",
    "x-pulsegrid-event":
      payload.transition === "OPEN" ? "incident.opened" : "incident.resolved",
    "x-pulsegrid-delivery": payload.eventId,
  };

  if (channel.secret !== null && channel.secret.length > 0) {
    headers["x-pulsegrid-signature"] = signAlertPayload(
      formattedBody,
      channel.secret,
    );
  }

  const statusCode = await sendSignedHttpPost({
    target: validatedTarget,
    body: formattedBody,
    headers,
    timeoutMs: deps.deliveryTimeoutMs ?? DEFAULT_ALERT_DELIVERY_TIMEOUT_MS,
  });

  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(
      `Alert webhook delivery failed with HTTP ${String(statusCode)} for channel ${channel.id}`,
    );
  }

  return {
    delivered: true,
    skipped: false,
    statusCode,
  };
}

export function createAlertWorker(
  options: CreateAlertWorkerOptions,
): Worker<AlertJobPayload, AlertDeliveryResult, string> {
  const workerOptions: WorkerOptions = {
    connection: options.connection,
    concurrency: options.concurrency,
    ...(options.prefix !== undefined ? { prefix: options.prefix } : {}),
  };

  const deps: AlertWorkerDeps = {
    db: options.db,
    ...(options.allowLocalTargets !== undefined
      ? { allowLocalTargets: options.allowLocalTargets }
      : {}),
    ...(options.deliveryTimeoutMs !== undefined
      ? { deliveryTimeoutMs: options.deliveryTimeoutMs }
      : {}),
  };

  return new Worker<AlertJobPayload, AlertDeliveryResult, string>(
    ALERT_QUEUE_NAME,
    async (job) => deliverAlertJob(deps, job.data),
    workerOptions,
  );
}
