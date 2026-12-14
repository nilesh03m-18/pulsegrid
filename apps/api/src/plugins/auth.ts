import fastifyCookie from "@fastify/cookie";
import fastifyJwt from "@fastify/jwt";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ApiConfig } from "../config.js";
import { unauthorized } from "../errors.js";

export const AUTH_COOKIE_NAME = "pulsegrid_token" as const;

export function setAuthCookie(
  reply: FastifyReply,
  token: string,
  config: Pick<ApiConfig, "cookieSecure">,
): void {
  reply.setCookie(AUTH_COOKIE_NAME, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
  });
}

export function clearAuthCookie(
  reply: FastifyReply,
  config: Pick<ApiConfig, "cookieSecure">,
): void {
  reply.clearCookie(AUTH_COOKIE_NAME, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
  });
}

export async function registerAuthPlugin(
  app: FastifyInstance,
  config: ApiConfig,
): Promise<void> {
  await app.register(fastifyCookie);
  await app.register(fastifyJwt, {
    secret: config.jwtSecret,
    cookie: {
      cookieName: AUTH_COOKIE_NAME,
      signed: false,
    },
    sign: {
      expiresIn: config.jwtExpiresIn,
    },
  });

  app.decorate(
    "authenticate",
    async function authenticateHook(request: FastifyRequest): Promise<void> {
      try {
        await request.jwtVerify({ onlyCookie: true });
      } catch {
        throw unauthorized("Invalid or missing authentication cookie");
      }
    },
  );
}
