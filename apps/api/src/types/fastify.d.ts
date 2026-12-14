import type { preHandlerHookHandler } from "fastify";
import type { ProbeQueueMap } from "../lib/queues.js";
import type { SseHub } from "../lib/sse-hub.js";

export interface AuthTokenPayload {
  readonly sub: string;
  readonly email: string;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AuthTokenPayload;
    user: AuthTokenPayload;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: preHandlerHookHandler;
    probeQueues: ProbeQueueMap;
    sseHub: SseHub;
  }
}
