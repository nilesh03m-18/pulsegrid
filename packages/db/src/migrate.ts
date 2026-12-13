import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "pg";

const NO_TRANSACTION_DIRECTIVE = "-- @pulsegrid:no-transaction";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export interface RunMigrationsOptions {
  migrationsDir?: string;
}

export function resolveDefaultMigrationsDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "../migrations");
}

export function splitSqlStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag: string | null = null;

  let index = 0;
  while (index < sqlText.length) {
    const ch = sqlText[index] ?? "";
    const next = sqlText[index + 1] ?? "";

    if (inLineComment) {
      current += ch;
      if (ch === "\n") {
        inLineComment = false;
      }
      index += 1;
      continue;
    }

    if (inBlockComment) {
      current += ch;
      if (ch === "*" && next === "/") {
        current += next;
        inBlockComment = false;
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }

    if (dollarTag !== null) {
      if (sqlText.startsWith(dollarTag, index)) {
        current += dollarTag;
        index += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      index += 1;
      continue;
    }

    if (inSingleQuote) {
      current += ch;
      if (ch === "'" && next === "'") {
        current += next;
        index += 2;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      index += 1;
      continue;
    }

    if (inDoubleQuote) {
      current += ch;
      if (ch === '"' && next === '"') {
        current += next;
        index += 2;
        continue;
      }
      if (ch === '"') {
        inDoubleQuote = false;
      }
      index += 1;
      continue;
    }

    if (ch === "-" && next === "-") {
      inLineComment = true;
      current += ch + next;
      index += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      current += ch + next;
      index += 2;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
      index += 1;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = true;
      current += ch;
      index += 1;
      continue;
    }

    if (ch === "$") {
      const tagMatch = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(
        sqlText.slice(index),
      );
      if (tagMatch !== null) {
        dollarTag = tagMatch[0];
        current += dollarTag;
        index += dollarTag.length;
        continue;
      }
    }

    if (ch === ";") {
      const trimmed = stripLeadingSqlComments(current).trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
      current = "";
      index += 1;
      continue;
    }

    current += ch;
    index += 1;
  }

  const trailing = stripLeadingSqlComments(current).trim();
  if (trailing.length > 0) {
    statements.push(trailing);
  }

  return statements;
}

function stripLeadingSqlComments(statement: string): string {
  let rest = statement.trimStart();
  while (rest.length > 0) {
    if (rest.startsWith("--")) {
      const newlineIndex = rest.indexOf("\n");
      if (newlineIndex === -1) {
        return "";
      }
      rest = rest.slice(newlineIndex + 1).trimStart();
      continue;
    }
    if (rest.startsWith("/*")) {
      const endIndex = rest.indexOf("*/");
      if (endIndex === -1) {
        return "";
      }
      rest = rest.slice(endIndex + 2).trimStart();
      continue;
    }
    break;
  }
  return rest;
}

function computeChecksum(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function ensureMigrationsTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS _pulsegrid_migrations (
      name TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function runMigrations(
  pool: Pool,
  options: RunMigrationsOptions = {},
): Promise<MigrationResult> {
  const migrationsDir = options.migrationsDir ?? resolveDefaultMigrationsDir();
  const files = readdirSync(migrationsDir)
    .filter((entry) => entry.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await ensureMigrationsTable(client);

    const existingResult = await client.query<{
      name: string;
      checksum: string;
    }>("SELECT name, checksum FROM _pulsegrid_migrations");
    const existingByName = new Map<string, string>(
      existingResult.rows.map((row) => [row.name, row.checksum]),
    );

    for (const fileName of files) {
      const fullPath = path.join(migrationsDir, fileName);
      const sqlText = readFileSync(fullPath, "utf8");
      const checksum = computeChecksum(sqlText);
      const existingChecksum = existingByName.get(fileName);

      if (existingChecksum !== undefined) {
        if (existingChecksum !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${fileName}: expected ${existingChecksum}, found ${checksum}`,
          );
        }
        skipped.push(fileName);
        continue;
      }

      const statements = splitSqlStatements(sqlText);
      const nonTransactional = sqlText
        .trimStart()
        .startsWith(NO_TRANSACTION_DIRECTIVE);

      if (nonTransactional) {
        for (const statement of statements) {
          await client.query(statement);
        }
        await client.query(
          "INSERT INTO _pulsegrid_migrations (name, checksum) VALUES ($1, $2)",
          [fileName, checksum],
        );
      } else {
        await client.query("BEGIN");
        try {
          for (const statement of statements) {
            await client.query(statement);
          }
          await client.query(
            "INSERT INTO _pulsegrid_migrations (name, checksum) VALUES ($1, $2)",
            [fileName, checksum],
          );
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      }

      applied.push(fileName);
    }
  } finally {
    client.release();
  }

  return { applied, skipped };
}
