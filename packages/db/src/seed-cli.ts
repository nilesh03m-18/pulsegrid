import { createDbClient } from "./client.js";
import { resolveCliDatabaseUrl } from "./env.js";
import { seedDatabase } from "./seed.js";

async function main(): Promise<void> {
  const connectionString = resolveCliDatabaseUrl();
  const handle = createDbClient({ connectionString });

  try {
    const result = await seedDatabase(handle.pool, handle.db);
    console.log(
      `[pulsegrid/db] seed complete: user=${result.userId} monitors=${String(result.monitorsSeeded)} incidents=${String(result.incidentsSeeded)} telemetryInserted=${String(result.telemetryChecksInserted)} rollupRefreshed=${String(result.rollupRefreshed)}`,
    );
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error("[pulsegrid/db] seed failed:", error);
  process.exitCode = 1;
});
