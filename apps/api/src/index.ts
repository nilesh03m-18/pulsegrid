import { buildServer } from "./server.js";

async function start(): Promise<void> {
  const server = buildServer();
  const host = process.env["API_HOST"] ?? "0.0.0.0";
  const port = Number(process.env["API_PORT"] ?? 4000);

  try {
    await server.listen({ host, port });
  } catch (error: unknown) {
    server.log.error(error);
    process.exit(1);
  }
}

void start();
