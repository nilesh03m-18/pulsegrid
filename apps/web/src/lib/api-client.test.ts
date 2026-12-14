import { authResponseSchema, monitorResponseSchema } from "@pulsegrid/shared";
import { describe, expect, it, vi } from "vitest";
import { ApiClientError, apiRequest, getErrorMessage } from "./api-client";

describe("apiRequest", () => {
  it("sends credentials: include and validates successful JSON response", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          user: {
            id: "10000000-0000-4000-8000-000000000001",
            email: "demo@pulsegrid.dev",
            createdAt: "2026-12-14T00:00:00.000Z",
          },
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const result = await apiRequest("/api/auth/me", authResponseSchema, {
      baseUrl: "http://localhost:4000",
      fetchImpl: mockFetch,
    });

    expect(result.user.email).toBe("demo@pulsegrid.dev");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const callArgs = mockFetch.mock.calls[0];
    expect(callArgs?.[0]).toBe("http://localhost:4000/api/auth/me");
    expect(callArgs?.[1]?.credentials).toBe("include");
  });

  it("maps HTTP 400 SSRF_BLOCKED error payload into ApiClientError", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "SSRF_BLOCKED",
            message: "Blocked private or link-local IP address 169.254.169.254",
          },
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    let captured: unknown = null;
    try {
      await apiRequest("/api/monitors", monitorResponseSchema, {
        method: "POST",
        baseUrl: "http://localhost:4000",
        body: { name: "Meta", url: "http://169.254.169.254/latest/meta-data/" },
        fetchImpl: mockFetch,
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(ApiClientError);
    const err = captured as ApiClientError;
    expect(err.status).toBe(400);
    expect(err.code).toBe("SSRF_BLOCKED");
    expect(err.message).toContain("169.254.169.254");
    expect(getErrorMessage(err)).toEqual({
      code: "SSRF_BLOCKED",
      message: "Blocked private or link-local IP address 169.254.169.254",
    });
  });

  it("handles 401 and 404 responses cleanly even without standard JSON body", async () => {
    const mock401 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "UNAUTHORIZED",
            message: "Authentication required",
          },
        }),
        { status: 401 },
      ),
    );

    await expect(
      apiRequest("/api/auth/me", authResponseSchema, {
        baseUrl: "http://localhost:4000",
        fetchImpl: mock401,
      }),
    ).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
    });

    const mock404 = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("Not found", { status: 404 }),
    );

    await expect(
      apiRequest("/api/monitors/missing", monitorResponseSchema, {
        baseUrl: "http://localhost:4000",
        fetchImpl: mock404,
      }),
    ).rejects.toMatchObject({
      status: 404,
      code: "HTTP_404",
    });
  });
});
