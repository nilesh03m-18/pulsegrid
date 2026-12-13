import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const postgresUrlSchema = z
  .string()
  .min(1, "DATABASE_URL is required")
  .refine(
    (value) =>
      value.startsWith("postgres://") || value.startsWith("postgresql://"),
    "DATABASE_URL must use a postgres:// or postgresql:// scheme",
  );

const dbEnvSchema = z.object({
  DATABASE_URL: postgresUrlSchema,
});

export const DEFAULT_DEV_DATABASE_URL =
  "postgresql://pulsegrid:pulsegrid_dev_password@localhost:5432/pulsegrid";

export const DEFAULT_TEST_DATABASE_URL =
  "postgresql://pulsegrid:pulsegrid_dev_password@localhost:5432/pulsegrid_test";

export function parseDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const parsed = dbEnvSchema.parse(env);
  return parsed.DATABASE_URL;
}

export function loadWorkspaceEnv(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../.env"),
    path.resolve(process.cwd(), ".env"),
  ];

  for (const envPath of candidates) {
    if (!existsSync(envPath)) {
      continue;
    }

    const content = readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length === 0 || line.startsWith("#")) {
        continue;
      }

      const eqIndex = line.indexOf("=");
      if (eqIndex <= 0) {
        continue;
      }

      const key = line.slice(0, eqIndex).trim();
      let value = line.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
    break;
  }
}

export function resolveCliDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  loadWorkspaceEnv();
  const candidate = env["DATABASE_URL"] ?? DEFAULT_DEV_DATABASE_URL;
  return postgresUrlSchema.parse(candidate);
}
