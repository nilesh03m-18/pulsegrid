import { createDbClient } from "./client.js";
import { resolveCliDatabaseUrl } from "./env.js";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const connectionString = resolveCliDatabaseUrl();
  const handle = createDbClient({ connectionString });

  try {
    const result = await runMigrations(handle.pool);
    console.log(
      `[pulsegrid/db] migrations complete: applied=${String(result.applied.length)} skipped=${String(result.skipped.length)}`,
    );
    if (result.applied.length > 0) {
      console.log(`[pulsegrid/db] applied: ${result.applied.join(", ")}`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error("[pulsegrid/db] migration failed:", error);
  process.exitCode = 1;
});
