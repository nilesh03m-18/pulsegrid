import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeHttpProbe } from "./probe.js";

describe("@pulsegrid/worker granular HTTP probe", () => {
  let server: Server;
  let baseUrl = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? "/";

      if (url === "/ok") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (url === "/echo") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            method: req.method,
            customHeader: req.headers["x-pulsegrid-test"] ?? null,
          }),
        );
        return;
      }

      if (url === "/error") {
        res.statusCode = 503;
        res.end("Service Unavailable");
        return;
      }

      if (url === "/slow") {
        setTimeout(() => {
          if (!res.destroyed) {
            res.statusCode = 200;
            res.end("late");
          }
        }, 600);
        return;
      }

      if (url === "/redirect-1") {
        res.statusCode = 302;
        res.setHeader("Location", "/redirect-2");
        res.end();
        return;
      }

      if (url === "/redirect-2") {
        res.statusCode = 302;
        res.setHeader("Location", "/ok");
        res.end();
        return;
      }

      if (url.startsWith("/loop/")) {
        const currentHop = Number(url.slice("/loop/".length));
        const nextHop = Number.isFinite(currentHop) ? currentHop + 1 : 1;
        res.statusCode = 302;
        res.setHeader("Location", `/loop/${String(nextHop)}`);
        res.end();
        return;
      }

      if (url === "/redirect-file") {
        res.statusCode = 302;
        res.setHeader("Location", "file:///etc/passwd");
        res.end();
        return;
      }

      res.statusCode = 404;
      res.end("Not Found");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(address.port)}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err !== undefined && err !== null) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  });

  it("measures granular socket timings on a healthy HTTP 200 response", async () => {
    const result = await executeHttpProbe({
      url: `${baseUrl}/ok`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: true,
    });

    expect(result.isUp).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(result.dnsMs).toBeTypeOf("number");
    expect(result.tcpMs).toBeTypeOf("number");
    expect(result.tlsMs).toBeNull();
    expect(result.ttfbMs).toBeTypeOf("number");
    expect(result.totalMs).toBeGreaterThanOrEqual(result.ttfbMs ?? 0);
    expect(result.errorCode).toBeNull();
    expect(result.errorMessage).toBeNull();
    expect(result.resolvedIp).toBe("127.0.0.1");
    expect(result.redirectCount).toBe(0);
  });

  it("supports custom methods and headers and flags unexpected status codes", async () => {
    const echoOk = await executeHttpProbe({
      url: `${baseUrl}/echo`,
      method: "POST",
      headers: { "X-PulseGrid-Test": "phase3" },
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: true,
    });
    expect(echoOk.isUp).toBe(true);

    const statusMismatch = await executeHttpProbe({
      url: `${baseUrl}/error`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: true,
    });

    expect(statusMismatch.isUp).toBe(false);
    expect(statusMismatch.statusCode).toBe(503);
    expect(statusMismatch.errorCode).toBe("HTTP_503");
    expect(statusMismatch.errorMessage).toContain("Expected HTTP 200");
  });

  it("aborts and reports ETIMEDOUT when response exceeds timeoutMs", async () => {
    const timedOut = await executeHttpProbe({
      url: `${baseUrl}/slow`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 120,
      allowLocalTargets: true,
    });

    expect(timedOut.isUp).toBe(false);
    expect(timedOut.statusCode).toBeNull();
    expect(timedOut.errorCode).toBe("ETIMEDOUT");
    expect(timedOut.totalMs).toBeGreaterThanOrEqual(100);
  });

  it("follows valid redirects up to maxRedirects and rejects redirect loops", async () => {
    const redirected = await executeHttpProbe({
      url: `${baseUrl}/redirect-1`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: true,
    });

    expect(redirected.isUp).toBe(true);
    expect(redirected.statusCode).toBe(200);
    expect(redirected.redirectCount).toBe(2);

    const tooMany = await executeHttpProbe({
      url: `${baseUrl}/loop/0`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      maxRedirects: 3,
      allowLocalTargets: true,
    });

    expect(tooMany.isUp).toBe(false);
    expect(tooMany.errorCode).toBe("TOO_MANY_REDIRECTS");
    expect(tooMany.redirectCount).toBe(3);
  });

  it("blocks internal IP targets and SSRF redirect hops when allowLocalTargets is false", async () => {
    const directBlocked = await executeHttpProbe({
      url: `${baseUrl}/ok`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: false,
    });

    expect(directBlocked.isUp).toBe(false);
    expect(directBlocked.statusCode).toBeNull();
    expect(directBlocked.errorCode).toBe("SSRF_BLOCKED");

    const redirectBlocked = await executeHttpProbe({
      url: `${baseUrl}/redirect-file`,
      method: "GET",
      expectedStatus: 200,
      timeoutMs: 3_000,
      allowLocalTargets: true,
    });

    expect(redirectBlocked.isUp).toBe(false);
    expect(redirectBlocked.statusCode).toBeNull();
    expect(redirectBlocked.errorCode).toBe("INVALID_PROTOCOL");
    expect(redirectBlocked.redirectCount).toBe(1);
  });
});
