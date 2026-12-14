import type * as dns from "node:dns";
import { lookup as dnsLookupDefault } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";

export type SsrfErrorCode =
  | "INVALID_URL"
  | "INVALID_PROTOCOL"
  | "EMBEDDED_CREDENTIALS"
  | "INVALID_HOSTNAME"
  | "DNS_RESOLUTION_FAILED"
  | "BLOCKED_IP";

export class SsrfValidationError extends Error {
  public readonly code: SsrfErrorCode;

  public constructor(code: SsrfErrorCode, message: string) {
    super(message);
    this.name = "SsrfValidationError";
    this.code = code;
  }
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<readonly ResolvedAddress[]>;

export interface SsrfValidationOptions {
  readonly allowLocalTargets?: boolean;
  readonly dnsLookup?: DnsLookupFn;
}

export interface ValidatedTarget {
  readonly url: URL;
  readonly hostname: string;
  readonly ip: string;
  readonly family: 4 | 6;
  readonly isIpLiteral: boolean;
  readonly resolvedAddresses: readonly ResolvedAddress[];
}

export interface IpBlockCheckResult {
  readonly blocked: boolean;
  readonly reason?: string;
}

interface Ipv4CidrRule {
  readonly network: number;
  readonly mask: number;
  readonly label: string;
}

function ipv4OctetsToUint32(
  a: number,
  b: number,
  c: number,
  d: number,
): number {
  return (((a & 0xff) << 24) | ((b & 0xff) << 16) | ((c & 0xff) << 8) | (d & 0xff)) >>> 0;
}

function buildIpv4CidrMask(prefixLength: number): number {
  if (prefixLength <= 0) {
    return 0;
  }
  if (prefixLength >= 32) {
    return 0xffffffff;
  }
  return (0xffffffff << (32 - prefixLength)) >>> 0;
}

const BLOCKED_IPV4_CIDRS: readonly Ipv4CidrRule[] = [
  {
    network: ipv4OctetsToUint32(0, 0, 0, 0),
    mask: buildIpv4CidrMask(8),
    label: "unspecified (0.0.0.0/8)",
  },
  {
    network: ipv4OctetsToUint32(10, 0, 0, 0),
    mask: buildIpv4CidrMask(8),
    label: "private RFC 1918 (10.0.0.0/8)",
  },
  {
    network: ipv4OctetsToUint32(100, 64, 0, 0),
    mask: buildIpv4CidrMask(10),
    label: "shared CGNAT (100.64.0.0/10)",
  },
  {
    network: ipv4OctetsToUint32(127, 0, 0, 0),
    mask: buildIpv4CidrMask(8),
    label: "loopback (127.0.0.0/8)",
  },
  {
    network: ipv4OctetsToUint32(169, 254, 0, 0),
    mask: buildIpv4CidrMask(16),
    label: "link-local / cloud metadata (169.254.0.0/16)",
  },
  {
    network: ipv4OctetsToUint32(172, 16, 0, 0),
    mask: buildIpv4CidrMask(12),
    label: "private RFC 1918 (172.16.0.0/12)",
  },
  {
    network: ipv4OctetsToUint32(192, 168, 0, 0),
    mask: buildIpv4CidrMask(16),
    label: "private RFC 1918 (192.168.0.0/16)",
  },
  {
    network: ipv4OctetsToUint32(224, 0, 0, 0),
    mask: buildIpv4CidrMask(4),
    label: "multicast (224.0.0.0/4)",
  },
  {
    network: ipv4OctetsToUint32(240, 0, 0, 0),
    mask: buildIpv4CidrMask(4),
    label: "reserved / broadcast (240.0.0.0/4)",
  },
];

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) {
    return null;
  }

  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) {
      return null;
    }
    octets.push(num);
  }

  const [a, b, c, d] = octets;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined
  ) {
    return null;
  }

  return ipv4OctetsToUint32(a, b, c, d);
}

function checkBlockedIpv4Uint32(value: number): IpBlockCheckResult {
  const unsigned = value >>> 0;
  for (const rule of BLOCKED_IPV4_CIDRS) {
    if ((unsigned & rule.mask) >>> 0 === rule.network) {
      return { blocked: true, reason: rule.label };
    }
  }
  return { blocked: false };
}

function parseHextets(segmentList: string): number[] | null {
  if (segmentList.length === 0) {
    return [];
  }

  const parts = segmentList.split(":");
  const hextets: number[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined || part.length === 0) {
      return null;
    }

    if (part.includes(".")) {
      if (i !== parts.length - 1) {
        return null;
      }
      const ipv4 = parseIpv4ToUint32(part);
      if (ipv4 === null) {
        return null;
      }
      hextets.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      continue;
    }

    if (!/^[0-9a-fA-F]{1,4}$/.test(part)) {
      return null;
    }
    hextets.push(Number.parseInt(part, 16));
  }

  return hextets;
}

function parseIpv6ToBigInt(rawIp: string): bigint | null {
  if (rawIp.includes("%")) {
    return null;
  }

  const doubleColonParts = rawIp.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  let fullHextets: number[];
  if (doubleColonParts.length === 2) {
    const leftRaw = doubleColonParts[0] ?? "";
    const rightRaw = doubleColonParts[1] ?? "";
    const left = parseHextets(leftRaw);
    const right = parseHextets(rightRaw);
    if (left === null || right === null) {
      return null;
    }
    const zeroFillCount = 8 - (left.length + right.length);
    if (zeroFillCount < 1) {
      return null;
    }
    fullHextets = [
      ...left,
      ...Array<number>(zeroFillCount).fill(0),
      ...right,
    ];
  } else {
    const parsed = parseHextets(rawIp);
    if (parsed === null || parsed.length !== 8) {
      return null;
    }
    fullHextets = parsed;
  }

  let result = 0n;
  for (const hextet of fullHextets) {
    result = (result << 16n) | BigInt(hextet & 0xffff);
  }
  return result;
}

function checkBlockedIpv6BigInt(value: bigint): IpBlockCheckResult {
  if (value === 0n) {
    return { blocked: true, reason: "IPv6 unspecified (::/128)" };
  }

  if (value === 1n) {
    return { blocked: true, reason: "IPv6 loopback (::1/128)" };
  }

  // fc00::/7 (Unique Local Addresses)
  if ((value >> 121n) === 0x7en) {
    return { blocked: true, reason: "IPv6 unique local (fc00::/7)" };
  }

  // fe80::/10 (Link-local unicast)
  if ((value >> 118n) === 0x3fan) {
    return { blocked: true, reason: "IPv6 link-local (fe80::/10)" };
  }

  // ff00::/8 (Multicast)
  if ((value >> 120n) === 0xffn) {
    return { blocked: true, reason: "IPv6 multicast (ff00::/8)" };
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6 addresses)
  if ((value >> 32n) === 0xffffn) {
    const embeddedV4 = Number(value & 0xffffffffn);
    const v4Check = checkBlockedIpv4Uint32(embeddedV4);
    if (v4Check.blocked) {
      return {
        blocked: true,
        reason: `IPv4-mapped IPv6 ${v4Check.reason ?? "blocked range"}`,
      };
    }
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if ((value >> 32n) === 0x0064ff9b0000000000000000n) {
    const embeddedV4 = Number(value & 0xffffffffn);
    const v4Check = checkBlockedIpv4Uint32(embeddedV4);
    if (v4Check.blocked) {
      return {
        blocked: true,
        reason: `NAT64 embedded ${v4Check.reason ?? "blocked range"}`,
      };
    }
  }

  // 2002::/16 (6to4 addresses embed IPv4 in bits 16..47)
  if ((value >> 112n) === 0x2002n) {
    const embeddedV4 = Number((value >> 80n) & 0xffffffffn);
    const v4Check = checkBlockedIpv4Uint32(embeddedV4);
    if (v4Check.blocked) {
      return {
        blocked: true,
        reason: `6to4 embedded ${v4Check.reason ?? "blocked range"}`,
      };
    }
  }

  // Deprecated IPv4-compatible IPv6 addresses (::/96, excluding :: and ::1 handled above)
  if ((value >> 32n) === 0n) {
    const embeddedV4 = Number(value & 0xffffffffn);
    const v4Check = checkBlockedIpv4Uint32(embeddedV4);
    if (v4Check.blocked) {
      return {
        blocked: true,
        reason: `IPv4-compatible IPv6 ${v4Check.reason ?? "blocked range"}`,
      };
    }
  }

  return { blocked: false };
}

export function isBlockedIp(ip: string): IpBlockCheckResult {
  const normalized = ip.trim();
  const v4 = parseIpv4ToUint32(normalized);
  if (v4 !== null) {
    return checkBlockedIpv4Uint32(v4);
  }

  if (normalized.includes("%")) {
    return { blocked: true, reason: "IPv6 zone identifier not allowed" };
  }

  const v6 = parseIpv6ToBigInt(normalized);
  if (v6 !== null) {
    return checkBlockedIpv6BigInt(v6);
  }

  return { blocked: true, reason: "malformed or unrecognized IP address" };
}

async function defaultDnsLookup(
  hostname: string,
): Promise<readonly ResolvedAddress[]> {
  const records = await dnsLookupDefault(hostname, {
    all: true,
    verbatim: true,
  });

  return records.map((record) => ({
    address: record.address,
    family: record.family === 6 ? 6 : 4,
  }));
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

export async function validateTargetUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {},
): Promise<ValidatedTarget> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new SsrfValidationError(
      "INVALID_URL",
      `Invalid target URL: "${rawUrl}"`,
    );
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new SsrfValidationError(
      "INVALID_PROTOCOL",
      `Unsupported protocol "${parsedUrl.protocol}". Only http: and https: are allowed`,
    );
  }

  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    throw new SsrfValidationError(
      "EMBEDDED_CREDENTIALS",
      "Target URL must not contain embedded username or password credentials",
    );
  }

  const bareHostname = stripIpv6Brackets(parsedUrl.hostname);
  if (bareHostname.length === 0 || bareHostname.includes("%")) {
    throw new SsrfValidationError(
      "INVALID_HOSTNAME",
      `Invalid target hostname: "${parsedUrl.hostname}"`,
    );
  }

  const allowLocalTargets =
    options.allowLocalTargets ?? process.env["ALLOW_LOCAL_TARGETS"] === "true";

  const ipFamily = isIP(bareHostname);
  if (ipFamily === 4 || ipFamily === 6) {
    if (!allowLocalTargets) {
      const check = isBlockedIp(bareHostname);
      if (check.blocked) {
        throw new SsrfValidationError(
          "BLOCKED_IP",
          `Blocked target IP "${bareHostname}": ${check.reason ?? "disallowed range"}`,
        );
      }
    }

    const family: 4 | 6 = ipFamily === 6 ? 6 : 4;
    return {
      url: parsedUrl,
      hostname: bareHostname,
      ip: bareHostname,
      family,
      isIpLiteral: true,
      resolvedAddresses: [{ address: bareHostname, family }],
    };
  }

  const lookupFn = options.dnsLookup ?? defaultDnsLookup;
  let resolvedAddresses: readonly ResolvedAddress[];
  try {
    resolvedAddresses = await lookupFn(bareHostname);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SsrfValidationError(
      "DNS_RESOLUTION_FAILED",
      `DNS lookup failed for "${bareHostname}": ${detail}`,
    );
  }

  if (resolvedAddresses.length === 0) {
    throw new SsrfValidationError(
      "DNS_RESOLUTION_FAILED",
      `DNS lookup returned no addresses for "${bareHostname}"`,
    );
  }

  if (!allowLocalTargets) {
    for (const record of resolvedAddresses) {
      const check = isBlockedIp(record.address);
      if (check.blocked) {
        throw new SsrfValidationError(
          "BLOCKED_IP",
          `Hostname "${bareHostname}" resolved to blocked IP "${record.address}": ${check.reason ?? "disallowed range"}`,
        );
      }
    }
  }

  const preferredAddress =
    resolvedAddresses.find((record) => record.family === 4) ??
    resolvedAddresses[0];

  if (preferredAddress === undefined) {
    throw new SsrfValidationError(
      "DNS_RESOLUTION_FAILED",
      `DNS lookup returned no usable addresses for "${bareHostname}"`,
    );
  }

  return {
    url: parsedUrl,
    hostname: bareHostname,
    ip: preferredAddress.address,
    family: preferredAddress.family,
    isIpLiteral: false,
    resolvedAddresses,
  };
}

export function createPinnedLookup(validated: ValidatedTarget): LookupFunction {
  return (
    _hostname: string,
    options: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    process.nextTick(() => {
      if (options.all === true) {
        callback(null, [
          {
            address: validated.ip,
            family: validated.family,
          },
        ]);
        return;
      }

      callback(null, validated.ip, validated.family);
    });
  };
}
