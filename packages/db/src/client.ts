import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import { parseDatabaseUrl } from "./env.js";
import * as schema from "./schema/index.js";

export type PulseGridSchema = typeof schema;
export type PulseGridDb = NodePgDatabase<PulseGridSchema>;

export interface DbClientOptions {
  connectionString?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

export interface DbClientHandle {
  db: PulseGridDb;
  pool: Pool;
  close: () => Promise<void>;
}

export function createDbPool(options: DbClientOptions = {}): Pool {
  const connectionString = options.connectionString ?? parseDatabaseUrl();
  const poolConfig: PoolConfig = {
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
  };

  return new Pool(poolConfig);
}

export function createDbClient(options: DbClientOptions = {}): DbClientHandle {
  const pool = createDbPool(options);
  const db: PulseGridDb = drizzle(pool, { schema });

  return {
    db,
    pool,
    close: async (): Promise<void> => {
      await pool.end();
    },
  };
}

export async function pingDatabase(pool: Pool): Promise<void> {
  await pool.query("SELECT 1");
}
