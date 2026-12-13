import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    conditions: ["@pulsegrid/source", "import", "node", "default"],
  },
  ssr: {
    resolve: {
      conditions: ["@pulsegrid/source", "import", "node", "default"],
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
