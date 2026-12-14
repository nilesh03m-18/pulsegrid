import { DEFAULT_DEV_DATABASE_URL } from "@pulsegrid/db";
import { z } from "zod";

const DEV_JWT_FALLBACK =
  "pulsegrid_dev_jwt_secret_change_me_in_production_32chars";

const logLevelSchema = z.enum([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);

export type LogLevel = z.infer<typeof logLevelSchema>;

const rawEnvSchema = z.object({
  NODE_ENV: z.string().optional(),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),
  API_HOST: z.string().min(1).optional(),
  API_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  LOG_LEVEL: logLevelSchema.optional(),
  WEB_ORIGIN: z.string().min(1).optional(),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().min(1).optional(),
  COOKIE_SECURE: z.string().optional(),
  ALLOW_LOCAL_TARGETS: z.string().optional(),
});

export interface ApiConfig {
  readonly nodeEnv: string;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly apiHost: string;
  readonly apiPort: number;
  readonly logLevel: LogLevel;
  readonly loggerEnabled: boolean;
  readonly webOrigins: readonly string[];
  readonly jwtSecret: string;
  readonly jwtExpiresIn: string;
  readonly cookieSecure: boolean;
  readonly allowLocalTargets: boolean;
  readonly sseHeartbeatMs: number;
  readonly redisPrefix: string;
  readonly authRateLimitMax: number;
  readonly authRateLimitTimeWindowMs: number;
  readonly publicStatusRateLimitMax: number;
  readonly publicStatusRateLimitTimeWindowMs: number;
}

export interface ApiConfigOverrides {
  readonly databaseUrl?: string;
  readonly redisUrl?: string;
  readonly apiHost?: string;
  readonly apiPort?: number;
  readonly logLevel?: LogLevel;
  readonly loggerEnabled?: boolean;
  readonly webOrigins?: readonly string[];
  readonly jwtSecret?: string;
  readonly jwtExpiresIn?: string;
  readonly cookieSecure?: boolean;
  readonly allowLocalTargets?: boolean;
  readonly sseHeartbeatMs?: number;
  readonly redisPrefix?: string;
  readonly authRateLimitMax?: number;
  readonly authRateLimitTimeWindowMs?: number;
  readonly publicStatusRateLimitMax?: number;
  readonly publicStatusRateLimitTimeWindowMs?: number;
}

function parseOrigins(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim().length === 0) {
    return ["http://localhost:3000"];
  }

  const parsed = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  return parsed.length > 0 ? parsed : ["http://localhost:3000"];
}

function resolveJwtSecret(
  nodeEnv: string,
  envSecret: string | undefined,
  overrideSecret: string | undefined,
): string {
  const candidate = overrideSecret ?? envSecret;
  if (candidate !== undefined && candidate.length > 0) {
    if (nodeEnv === "production" && candidate.length < 32) {
      throw new Error(
        "JWT_SECRET must be at least 32 characters when NODE_ENV=production",
      );
    }
    return candidate;
  }

  if (nodeEnv === "production") {
    throw new Error("JWT_SECRET environment variable is required in production");
  }

  return DEV_JWT_FALLBACK;
}

export function loadApiConfig(
  overrides: ApiConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): ApiConfig {
  const parsed = rawEnvSchema.parse(env);
  const nodeEnv = parsed.NODE_ENV ?? "development";

  return {
    nodeEnv,
    databaseUrl:
      overrides.databaseUrl ?? parsed.DATABASE_URL ?? DEFAULT_DEV_DATABASE_URL,
    redisUrl: overrides.redisUrl ?? parsed.REDIS_URL ?? "redis://localhost:6379",
    apiHost: overrides.apiHost ?? parsed.API_HOST ?? "0.0.0.0",
    apiPort: overrides.apiPort ?? parsed.API_PORT ?? 4000,
    logLevel: overrides.logLevel ?? parsed.LOG_LEVEL ?? "info",
    loggerEnabled: overrides.loggerEnabled ?? nodeEnv !== "test",
    webOrigins: overrides.webOrigins ?? parseOrigins(parsed.WEB_ORIGIN),
    jwtSecret: resolveJwtSecret(
      nodeEnv,
      parsed.JWT_SECRET,
      overrides.jwtSecret,
    ),
    jwtExpiresIn: overrides.jwtExpiresIn ?? parsed.JWT_EXPIRES_IN ?? "7d",
    cookieSecure:
      overrides.cookieSecure ??
      (parsed.COOKIE_SECURE !== undefined
        ? parsed.COOKIE_SECURE === "true"
        : nodeEnv === "production"),
    allowLocalTargets:
      overrides.allowLocalTargets ?? parsed.ALLOW_LOCAL_TARGETS === "true",
    sseHeartbeatMs: overrides.sseHeartbeatMs ?? 15_000,
    redisPrefix: overrides.redisPrefix ?? "bull",
    authRateLimitMax: overrides.authRateLimitMax ?? 30,
    authRateLimitTimeWindowMs: overrides.authRateLimitTimeWindowMs ?? 60_000,
    publicStatusRateLimitMax: overrides.publicStatusRateLimitMax ?? 120,
    publicStatusRateLimitTimeWindowMs:
      overrides.publicStatusRateLimitTimeWindowMs ?? 60_000,
  };
}
