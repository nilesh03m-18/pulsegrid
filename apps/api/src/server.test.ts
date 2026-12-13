import { afterEach, describe, expect, it } from "vitest";
import { parseHealthResponse } from "@pulsegrid/shared";
import { buildServer } from "./server.js";

describe("@pulsegrid/api starter server", () => {
  const app = buildServer();

  afterEach(async () => {
    await app.close();
  });

  it("responds to GET /health with a valid shared health schema", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(response.statusCode).toBe(200);
    const payload = parseHealthResponse(response.json());
    expect(payload).toEqual({
      status: "ok",
      service: "api",
    });
  });
});
