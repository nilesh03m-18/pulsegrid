import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { AlertChannel } from "@pulsegrid/db";
import type { AlertChannelType } from "@pulsegrid/shared";
import {
  createPinnedLookup,
  validateTargetUrl,
  type ValidatedTarget,
} from "@pulsegrid/shared/ssrf";

const DEFAULT_ALERT_TEST_TIMEOUT_MS = 10_000;

export interface SendTestAlertParams {
  readonly channel: AlertChannel;
  readonly allowLocalTargets: boolean;
  readonly timeoutMs?: number;
}

export interface SendTestAlertResult {
  readonly statusCode: number;
  readonly durationMs: number;
  readonly signed: boolean;
}

export function signAlertPayload(rawBody: string, secret: string): string {
  const digest = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function formatTestAlertPayload(params: {
  readonly channelType: AlertChannelType;
  readonly channelId: string;
  readonly eventId: string;
  readonly occurredAt: string;
}): Record<string, unknown> {
  switch (params.channelType) {
    case "WEBHOOK":
      return {
        event: "alert.test",
        eventId: params.eventId,
        occurredAt: params.occurredAt,
        channelId: params.channelId,
        message: "PulseGrid synthetic test alert delivery",
      };

    case "DISCORD":
      return {
        content: `[PulseGrid] Test alert delivery verified for channel ${params.channelId}`,
        embeds: [
          {
            title: "PulseGrid Test Alert",
            color: 0x10b981,
            description: "Synthetic test alert verification from PulseGrid API",
            timestamp: params.occurredAt,
          },
        ],
      };

    case "SLACK":
      return {
        text: `[PulseGrid] Test alert delivery verified for channel ${params.channelId}`,
        blocks: [
          {
            type: "header",
            text: {
              type: "plain_text",
              text: "PulseGrid Test Alert",
            },
          },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `Synthetic test alert delivery (${params.occurredAt})`,
            },
          },
        ],
      };
  }
}

function postSignedPayload(params: {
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
    const finish = (error: Error | null, statusCode?: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(statusCode ?? 0);
    };

    req.once("response", (res) => {
      res.resume();
      res.once("end", () => {
        finish(null, res.statusCode ?? 0);
      });
      res.once("error", (error) => {
        finish(error);
      });
    });

    req.once("error", (error) => {
      finish(error);
    });

    req.write(params.body, "utf8");
    req.end();
  });
}

export async function sendTestAlert(
  params: SendTestAlertParams,
): Promise<SendTestAlertResult> {
  const validatedTarget = await validateTargetUrl(params.channel.targetUrl, {
    allowLocalTargets: params.allowLocalTargets,
  });

  const eventId = randomUUID();
  const occurredAt = new Date().toISOString();
  const body = JSON.stringify(
    formatTestAlertPayload({
      channelType: params.channel.type,
      channelId: params.channel.id,
      eventId,
      occurredAt,
    }),
  );

  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "PulseGrid-AlertTester/1.0",
    "x-pulsegrid-event": "alert.test",
    "x-pulsegrid-delivery": eventId,
  };

  let signed = false;
  if (params.channel.secret !== null && params.channel.secret.length > 0) {
    headers["x-pulsegrid-signature"] = signAlertPayload(
      body,
      params.channel.secret,
    );
    signed = true;
  }

  const startedAt = performance.now();
  const statusCode = await postSignedPayload({
    target: validatedTarget,
    body,
    headers,
    timeoutMs: params.timeoutMs ?? DEFAULT_ALERT_TEST_TIMEOUT_MS,
  });
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

  return {
    statusCode,
    durationMs,
    signed,
  };
}
