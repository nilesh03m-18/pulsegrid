import { defineConfig } from "drizzle-kit";

const databaseUrl =
  process.env["DATABASE_URL"] ??
  "postgresql://pulsegrid:pulsegrid_dev_password@localhost:5432/pulsegrid";

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
  strict: true,
});
