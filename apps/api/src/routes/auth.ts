import {
  createUser,
  getUserByEmail,
  getUserById,
  type PulseGridDb,
} from "@pulsegrid/db";
import {
  apiErrorResponseSchema,
  authResponseSchema,
  loginBodySchema,
  logoutResponseSchema,
  registerBodySchema,
  type AuthUser,
} from "@pulsegrid/shared";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { ApiConfig } from "../config.js";
import { conflict, unauthorized } from "../errors.js";
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "../lib/password.js";
import { clearAuthCookie, setAuthCookie } from "../plugins/auth.js";

export interface AuthRouteDeps {
  readonly db: PulseGridDb;
  readonly config: ApiConfig;
}

function toAuthUserDto(user: {
  readonly id: string;
  readonly email: string;
  readonly createdAt: Date;
}): AuthUser {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };
}

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: AuthRouteDeps,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  const authRateLimitConfig = {
    max: deps.config.authRateLimitMax,
    timeWindow: deps.config.authRateLimitTimeWindowMs,
  };

  typedApp.post(
    "/api/auth/register",
    {
      config: {
        rateLimit: authRateLimitConfig,
      },
      schema: {
        tags: ["Auth"],
        summary: "Register a new PulseGrid user account",
        body: registerBodySchema,
        response: {
          201: authResponseSchema,
          400: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const existing = await getUserByEmail(deps.db, request.body.email);
      if (existing !== null) {
        throw conflict("An account with this email already exists");
      }

      const passwordHash = await hashPassword(request.body.password);
      const user = await createUser(deps.db, {
        email: request.body.email,
        passwordHash,
      });

      const token = await reply.jwtSign({
        sub: user.id,
        email: user.email,
      });
      setAuthCookie(reply, token, deps.config);

      return reply.code(201).send({
        user: toAuthUserDto(user),
      });
    },
  );

  typedApp.post(
    "/api/auth/login",
    {
      config: {
        rateLimit: authRateLimitConfig,
      },
      schema: {
        tags: ["Auth"],
        summary: "Authenticate with email and password and issue HTTP-only JWT cookie",
        body: loginBodySchema,
        response: {
          200: authResponseSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const user = await getUserByEmail(deps.db, request.body.email);
      if (user === null) {
        await verifyDummyPassword(request.body.password);
        throw unauthorized("Invalid email or password");
      }

      const valid = await verifyPassword(
        request.body.password,
        user.passwordHash,
      );
      if (!valid) {
        throw unauthorized("Invalid email or password");
      }

      const token = await reply.jwtSign({
        sub: user.id,
        email: user.email,
      });
      setAuthCookie(reply, token, deps.config);

      return reply.code(200).send({
        user: toAuthUserDto(user),
      });
    },
  );

  typedApp.post(
    "/api/auth/logout",
    {
      schema: {
        tags: ["Auth"],
        summary: "Clear the authentication session cookie",
        response: {
          200: logoutResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      clearAuthCookie(reply, deps.config);
      return reply.code(200).send({ ok: true as const });
    },
  );

  typedApp.get(
    "/api/auth/me",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["Auth"],
        summary: "Get the currently authenticated user profile",
        response: {
          200: authResponseSchema,
          401: apiErrorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const user = await getUserById(deps.db, request.user.sub);
      if (user === null) {
        clearAuthCookie(reply, deps.config);
        throw unauthorized("Authenticated user no longer exists");
      }

      return reply.code(200).send({
        user: toAuthUserDto(user),
      });
    },
  );
}
