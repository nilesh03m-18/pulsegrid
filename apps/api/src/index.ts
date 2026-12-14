import { loadWorkspaceEnv } from "@pulsegrid/db";
import { buildApp } from "./app.js";
import { loadApiConfig } from "./config.js";

async function start(): Promise<void> {
  loadWorkspaceEnv();
  const config = loadApiConfig();
  const app = await buildApp();

  let shuttingDown = false;
  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down PulseGrid API server");
    try {
      await app.close();
      process.exit(0);
    } catch (error) {
      app.log.error(error, "Error during API graceful shutdown");
      process.exit(1);
    }
  };

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });

  try {
    await app.listen({
      host: config.apiHost,
      port: config.apiPort,
    });
  } catch (error: unknown) {
    app.log.error(error, "Failed to start PulseGrid API server");
    await app.close().catch(() => undefined);
    process.exit(1);
  }
}

void start();
