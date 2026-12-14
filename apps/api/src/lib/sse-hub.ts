import type { IncomingMessage, ServerResponse } from "node:http";
import { getMonitorOwnerId, type PulseGridDb } from "@pulsegrid/db";
import {
  MONITOR_LIVE_CHANNEL_PATTERN,
  MONITOR_LIVE_CHANNEL_PREFIX,
  liveTelemetryEventSchema,
} from "@pulsegrid/shared";
import type { FastifyBaseLogger } from "fastify";
import { Redis } from "ioredis";

const OWNER_CACHE_TTL_MS = 60_000;

interface OwnerCacheEntry {
  readonly userId: string | null;
  readonly expiresAt: number;
}

interface SseClient {
  readonly userId: string;
  readonly monitorIdFilter?: string;
  readonly res: ServerResponse;
  readonly heartbeatTimer: ReturnType<typeof setInterval>;
  readonly cleanup: () => void;
}

export interface RegisterSseClientParams {
  readonly userId: string;
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly monitorIdFilter?: string;
  readonly heartbeatMs: number;
}

export interface SseHubOptions {
  readonly redisUrl: string;
  readonly db: PulseGridDb;
  readonly logger: FastifyBaseLogger;
}

export class SseHub {
  private readonly subscriberRedis: Redis;
  private readonly db: PulseGridDb;
  private readonly logger: FastifyBaseLogger;
  private readonly clientsByUserId = new Map<string, Set<SseClient>>();
  private readonly ownerCache = new Map<string, OwnerCacheEntry>();
  private subscribedCount = 0;
  private isClosing = false;

  public constructor(options: SseHubOptions) {
    this.subscriberRedis = new Redis(options.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    this.db = options.db;
    this.logger = options.logger;

    this.subscriberRedis.on("pmessage", (_pattern, channel, rawMessage) => {
      void this.handleRedisMessage(channel, rawMessage);
    });

    this.subscriberRedis.on("error", (error) => {
      if (!this.isClosing) {
        this.logger.error(error, "SSE Redis subscriber error");
      }
    });
  }

  public async start(): Promise<void> {
    if (this.subscribedCount > 0) {
      return;
    }

    const count = await this.subscriberRedis.psubscribe(
      MONITOR_LIVE_CHANNEL_PATTERN,
    );
    this.subscribedCount = typeof count === "number" ? count : 1;
  }

  public setMonitorOwner(monitorId: string, userId: string): void {
    this.ownerCache.set(monitorId, {
      userId,
      expiresAt: Date.now() + OWNER_CACHE_TTL_MS,
    });
  }

  public deleteMonitorOwner(monitorId: string): void {
    this.ownerCache.delete(monitorId);
  }

  public getActiveConnectionCount(): number {
    let total = 0;
    for (const clients of this.clientsByUserId.values()) {
      total += clients.size;
    }
    return total;
  }

  public getSubscriptionCount(): number {
    return this.subscribedCount;
  }

  public registerClient(params: RegisterSseClientParams): () => void {
    if (this.isClosing) {
      params.res.end();
      return () => undefined;
    }

    if (!params.res.writableEnded) {
      params.res.write(": connected\n\n");
    }

    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      clearInterval(client.heartbeatTimer);

      const userClients = this.clientsByUserId.get(params.userId);
      if (userClients !== undefined) {
        userClients.delete(client);
        if (userClients.size === 0) {
          this.clientsByUserId.delete(params.userId);
        }
      }

      if (!params.res.writableEnded) {
        params.res.end();
      }
    };

    const heartbeatTimer = setInterval(() => {
      if (params.res.writableEnded || params.res.destroyed) {
        cleanup();
        return;
      }
      params.res.write(": keep-alive\n\n");
    }, params.heartbeatMs);

    const client: SseClient = {
      userId: params.userId,
      ...(params.monitorIdFilter !== undefined
        ? { monitorIdFilter: params.monitorIdFilter }
        : {}),
      res: params.res,
      heartbeatTimer,
      cleanup,
    };

    let userClients = this.clientsByUserId.get(params.userId);
    if (userClients === undefined) {
      userClients = new Set<SseClient>();
      this.clientsByUserId.set(params.userId, userClients);
    }
    userClients.add(client);

    params.res.once("close", cleanup);
    params.res.once("error", cleanup);
    params.req.once("close", cleanup);

    return cleanup;
  }

  public async close(): Promise<void> {
    this.isClosing = true;

    const allClients: SseClient[] = [];
    for (const userClients of this.clientsByUserId.values()) {
      for (const client of userClients) {
        allClients.push(client);
      }
    }

    for (const client of allClients) {
      client.cleanup();
    }
    this.clientsByUserId.clear();
    this.ownerCache.clear();

    try {
      if (this.subscribedCount > 0) {
        await this.subscriberRedis.punsubscribe(MONITOR_LIVE_CHANNEL_PATTERN);
        this.subscribedCount = 0;
      }
    } catch {
      // Ignore unsubscribe errors if Redis already closed.
    }

    try {
      await this.subscriberRedis.quit();
    } catch {
      this.subscriberRedis.disconnect();
    }
  }

  private async resolveOwnerUserId(monitorId: string): Promise<string | null> {
    const now = Date.now();
    const cached = this.ownerCache.get(monitorId);
    if (cached !== undefined && cached.expiresAt > now) {
      return cached.userId;
    }

    const ownerId = await getMonitorOwnerId(this.db, monitorId);
    this.ownerCache.set(monitorId, {
      userId: ownerId,
      expiresAt: now + OWNER_CACHE_TTL_MS,
    });
    return ownerId;
  }

  private async handleRedisMessage(
    channel: string,
    rawMessage: string,
  ): Promise<void> {
    if (this.isClosing || this.clientsByUserId.size === 0) {
      return;
    }

    if (!channel.startsWith(MONITOR_LIVE_CHANNEL_PREFIX)) {
      return;
    }

    const monitorId = channel.slice(MONITOR_LIVE_CHANNEL_PREFIX.length);
    if (monitorId.length === 0) {
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawMessage);
    } catch {
      return;
    }

    const parsedEvent = liveTelemetryEventSchema.safeParse(parsedJson);
    if (!parsedEvent.success) {
      return;
    }

    let ownerUserId: string | null;
    try {
      ownerUserId = await this.resolveOwnerUserId(monitorId);
    } catch (error) {
      this.logger.warn(error, "Failed to resolve monitor owner for SSE event");
      return;
    }

    if (ownerUserId === null) {
      return;
    }

    const ownerClients = this.clientsByUserId.get(ownerUserId);
    if (ownerClients === undefined || ownerClients.size === 0) {
      return;
    }

    const frame = `event: ${parsedEvent.data.type}\ndata: ${JSON.stringify(parsedEvent.data)}\n\n`;
    for (const client of ownerClients) {
      if (
        client.monitorIdFilter !== undefined &&
        client.monitorIdFilter !== parsedEvent.data.monitorId
      ) {
        continue;
      }

      if (client.res.writableEnded || client.res.destroyed) {
        client.cleanup();
        continue;
      }

      client.res.write(frame);
    }
  }
}
