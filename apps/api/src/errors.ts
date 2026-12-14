import { SsrfValidationError } from "@pulsegrid/shared/ssrf";
import type { FastifyError, FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from "fastify-type-provider-zod";
import { ZodError } from "zod";

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  public constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function badRequest(
  code: string,
  message: string,
  details?: unknown,
): ApiError {
  return new ApiError(400, code, message, details);
}

export function unauthorized(
  message: string = "Authentication required",
  code: string = "UNAUTHORIZED",
): ApiError {
  return new ApiError(401, code, message);
}

export function notFound(
  message: string = "Resource not found",
  code: string = "NOT_FOUND",
): ApiError {
  return new ApiError(404, code, message);
}

export function conflict(
  message: string,
  code: string = "CONFLICT",
): ApiError {
  return new ApiError(409, code, message);
}

export function badGateway(
  code: string,
  message: string,
  details?: unknown,
): ApiError {
  return new ApiError(502, code, message, details);
}

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }

  if (
    "cause" in error &&
    typeof error.cause === "object" &&
    error.cause !== null &&
    "code" in error.cause &&
    typeof error.cause.code === "string"
  ) {
    return error.cause.code;
  }

  return undefined;
}

function isSsrfError(
  error: unknown,
): error is Error & { readonly code: string } {
  if (error instanceof SsrfValidationError) {
    return true;
  }

  return (
    error instanceof Error &&
    error.name === "SsrfValidationError" &&
    "code" in error &&
    typeof error.code === "string"
  );
}

function formatErrorBody(
  code: string,
  message: string,
  details?: unknown,
): {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
} {
  return {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    return reply
      .code(404)
      .send(
        formatErrorBody(
          "NOT_FOUND",
          `Route ${request.method} ${request.url} not found`,
        ),
      );
  });

  app.setErrorHandler((error: FastifyError | Error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .code(error.statusCode)
        .send(formatErrorBody(error.code, error.message, error.details));
    }

    if (isSsrfError(error)) {
      return reply
        .code(400)
        .send(
          formatErrorBody("SSRF_BLOCKED", error.message, {
            reasonCode: error.code,
          }),
        );
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send(
        formatErrorBody("VALIDATION_ERROR", "Request validation failed", {
          issues: error.validation,
        }),
      );
    }

    if (isResponseSerializationError(error)) {
      app.log.error(error, "Response serialization validation error");
      return reply
        .code(500)
        .send(formatErrorBody("INTERNAL_ERROR", "Response serialization failed"));
    }

    if (error instanceof ZodError) {
      return reply.code(400).send(
        formatErrorBody("VALIDATION_ERROR", "Request validation failed", {
          issues: error.issues,
        }),
      );
    }

    const fastifyError = error as Partial<FastifyError>;
    if (
      fastifyError.statusCode === 401 ||
      (typeof fastifyError.code === "string" &&
        fastifyError.code.startsWith("FST_JWT_"))
    ) {
      return reply
        .code(401)
        .send(formatErrorBody("UNAUTHORIZED", "Invalid or missing session"));
    }

    if (fastifyError.statusCode === 429) {
      return reply
        .code(429)
        .send(
          formatErrorBody(
            "RATE_LIMITED",
            error.message || "Too many requests, please retry later",
          ),
        );
    }

    if (fastifyError.statusCode === 400 || fastifyError.validation !== undefined) {
      return reply
        .code(400)
        .send(
          formatErrorBody(
            "BAD_REQUEST",
            error.message || "Invalid request payload",
          ),
        );
    }

    const pgCode = extractPgErrorCode(error);
    if (pgCode === "23505") {
      return reply
        .code(409)
        .send(
          formatErrorBody(
            "CONFLICT",
            "A resource with the provided unique identifier already exists",
          ),
        );
    }

    app.log.error(error, "Unhandled API error");
    return reply
      .code(500)
      .send(formatErrorBody("INTERNAL_ERROR", "An unexpected internal error occurred"));
  });
}
