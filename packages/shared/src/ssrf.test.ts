import { afterEach, describe, expect, it } from "vitest";
import {
  SsrfValidationError,
  isBlockedIp,
  validateTargetUrl,
} from "./ssrf.js";

describe("@pulsegrid/shared SSRF guard", () => {
  const originalAllowLocal = process.env["ALLOW_LOCAL_TARGETS"];

  afterEach(() => {
    if (originalAllowLocal === undefined) {
      delete process.env["ALLOW_LOCAL_TARGETS"];
    } else {
      process.env["ALLOW_LOCAL_TARGETS"] = originalAllowLocal;
    }
  });

  it("blocks private, loopback, metadata, CGNAT, unspecified, and multicast IPv4 ranges", () => {
    const blockedIpv4 = [
      "0.0.0.0",
      "0.255.255.255",
      "10.0.0.1",
      "10.255.255.254",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "169.254.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.0.1",
      "192.168.255.254",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ];

    for (const ip of blockedIpv4) {
      expect(isBlockedIp(ip).blocked, `expected ${ip} to be blocked`).toBe(
        true,
      );
    }

    const allowedPublicIpv4 = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "192.167.1.1",
    ];

    for (const ip of allowedPublicIpv4) {
      expect(isBlockedIp(ip).blocked, `expected ${ip} to be allowed`).toBe(
        false,
      );
    }
  });

  it("blocks IPv6 loopback, ULA, link-local, unspecified, and IPv4-mapped IPv6 bypasses", () => {
    const blockedIpv6 = [
      "::",
      "::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:0001",
      "::ffff:10.0.0.5",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "64:ff9b::127.0.0.1",
      "2002:7f00:0001::1",
    ];

    for (const ip of blockedIpv6) {
      expect(isBlockedIp(ip).blocked, `expected ${ip} to be blocked`).toBe(
        true,
      );
    }

    const allowedPublicIpv6 = [
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
      "::ffff:1.1.1.1",
    ];

    for (const ip of allowedPublicIpv6) {
      expect(isBlockedIp(ip).blocked, `expected ${ip} to be allowed`).toBe(
        false,
      );
    }
  });

  it("rejects non-HTTP(S) schemes and embedded credentials", async () => {
    await expect(
      validateTargetUrl("file:///etc/passwd"),
    ).rejects.toMatchObject({ code: "INVALID_PROTOCOL" });

    await expect(
      validateTargetUrl("ftp://example.com/resource"),
    ).rejects.toMatchObject({ code: "INVALID_PROTOCOL" });

    await expect(
      validateTargetUrl("gopher://127.0.0.1:6379/_INFO"),
    ).rejects.toMatchObject({ code: "INVALID_PROTOCOL" });

    await expect(
      validateTargetUrl("javascript:alert(1)"),
    ).rejects.toMatchObject({ code: "INVALID_PROTOCOL" });

    await expect(
      validateTargetUrl("https://admin:secret@example.com/health"),
    ).rejects.toMatchObject({ code: "EMBEDDED_CREDENTIALS" });
  });

  it("blocks cloud metadata, loopback, integer/hex IP literals, and IPv4-mapped URLs", async () => {
    const blockedUrls = [
      "http://169.254.169.254/latest/meta-data/",
      "http://127.0.0.1:8080/internal",
      "http://2130706433/admin",
      "http://0x7f000001/admin",
      "http://[::1]:4000/metrics",
      "http://[::ffff:127.0.0.1]/health",
      "http://[::ffff:7f00:1]/health",
      "http://10.20.30.40/secret",
      "http://192.168.1.1/",
      "http://172.16.0.10/",
      "http://0.0.0.0/",
    ];

    for (const targetUrl of blockedUrls) {
      await expect(
        validateTargetUrl(targetUrl, { allowLocalTargets: false }),
      ).rejects.toBeInstanceOf(SsrfValidationError);
    }
  });

  it("validates every DNS record returned for a hostname and rejects mixed public/private responses", async () => {
    await expect(
      validateTargetUrl("https://rebind.pulsegrid.test/health", {
        allowLocalTargets: false,
        dnsLookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "127.0.0.1", family: 4 },
        ],
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_IP" });

    await expect(
      validateTargetUrl("https://v6-mapped.pulsegrid.test/health", {
        allowLocalTargets: false,
        dnsLookup: async () => [{ address: "::ffff:127.0.0.1", family: 6 }],
      }),
    ).rejects.toMatchObject({ code: "BLOCKED_IP" });

    const validated = await validateTargetUrl(
      "https://api.example.com/status",
      {
        allowLocalTargets: false,
        dnsLookup: async () => [
          { address: "2606:4700:4700::1111", family: 6 },
          { address: "1.1.1.1", family: 4 },
        ],
      },
    );

    expect(validated.ip).toBe("1.1.1.1");
    expect(validated.family).toBe(4);
    expect(validated.isIpLiteral).toBe(false);
    expect(validated.resolvedAddresses).toHaveLength(2);
  });

  it("supports ALLOW_LOCAL_TARGETS=true for automated local tests while still enforcing scheme and credential rules", async () => {
    process.env["ALLOW_LOCAL_TARGETS"] = "true";

    const localTarget = await validateTargetUrl("http://127.0.0.1:4321/ok");
    expect(localTarget.ip).toBe("127.0.0.1");
    expect(localTarget.family).toBe(4);
    expect(localTarget.isIpLiteral).toBe(true);

    await expect(
      validateTargetUrl("http://user:pass@127.0.0.1:4321/ok"),
    ).rejects.toMatchObject({ code: "EMBEDDED_CREDENTIALS" });

    await expect(
      validateTargetUrl("file:///etc/hosts"),
    ).rejects.toMatchObject({ code: "INVALID_PROTOCOL" });
  });
});
