import http from "node:http";
import https from "node:https";
import { performance } from "node:perf_hooks";
import type { MonitorHttpMethod } from "@pulsegrid/shared";
import {
  SsrfValidationError,
  validateTargetUrl,
  type DnsLookupFn,
  type SsrfValidationOptions,
  type ValidatedTarget,
} from "@pulsegrid/shared/ssrf";
import { createPinnedLookup } from "./pinned-lookup.js";

const DEFAULT_MAX_REDIRECTS = 3;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
]);

export interface ProbeRequestConfig {
  readonly url: string;
  readonly method: MonitorHttpMethod;
  readonly headers?: Readonly<Record<string, string>>;
  readonly expectedStatus: number;
  readonly timeoutMs: number;
  readonly maxRedirects?: number;
  readonly allowLocalTargets?: boolean;
  readonly dnsLookup?: DnsLookupFn;
}

export interface ProbeResult {
  readonly checkedAt: Date;
  readonly statusCode: number | null;
  readonly isUp: boolean;
  readonly dnsMs: number | null;
  readonly tcpMs: number | null;
  readonly tlsMs: number | null;
  readonly ttfbMs: number | null;
  readonly totalMs: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly resolvedIp: string | null;
  readonly redirectCount: number;
}

interface HopExecutionResult {
  readonly statusCode: number;
  readonly locationHeader: string | undefined;
  readonly dnsMs: number;
  readonly tcpMs: number | null;
  readonly tlsMs: number | null;
  readonly ttfbMs: number;
  readonly totalMs: number;
}

function sanitizeHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const sanitized: Record<string, string> = {
    "user-agent": "PulseGrid-Probe/1.0",
  };

  if (headers === undefined) {
    return sanitized;
  }

  for (const [key, value] of Object.entries(headers)) {
    const normalizedKey = key.toLowerCase();
    if (STRIPPED_REQUEST_HEADERS.has(normalizedKey)) {
      continue;
    }
    sanitized[normalizedKey] = value;
  }

  return sanitized;
}

function mapSsrfFailure(
  checkedAt: Date,
  error: SsrfValidationError,
  elapsedMs: number,
  redirectCount: number,
): ProbeResult {
  const errorCode =
    error.code === "BLOCKED_IP" ? "SSRF_BLOCKED" : error.code;

  return {
    checkedAt,
    statusCode: null,
    isUp: false,
    dnsMs: null,
    tcpMs: null,
    tlsMs: null,
    ttfbMs: null,
    totalMs: Math.max(0, Math.round(elapsedMs)),
    errorCode,
    errorMessage: error.message,
    resolvedIp: null,
    redirectCount,
  };
}

function extractNodeErrorCode(error: unknown): string {
  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return "PROBE_ERROR";
}

function executeSingleHop(params: {
  readonly target: ValidatedTarget;
  readonly method: MonitorHttpMethod;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly ssrfDnsMs: number;
  readonly probeStartMs: number;
}): Promise<HopExecutionResult> {
  return new Promise((resolve, reject) => {
    const isHttps = params.target.url.protocol === "https:";
    const tReqStart = performance.now();

    let tLookup: number | null = null;
    let tConnect: number | null = null;
    let tSecureConnect: number | null = null;
    let tResponse: number | null = null;
    let settled = false;

    const finishError = (err: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err);
    };

    const defaultPort = isHttps ? 443 : 80;
    const port =
      params.target.url.port.length > 0
        ? Number(params.target.url.port)
        : defaultPort;

    const requestOptions: https.RequestOptions = {
      protocol: params.target.url.protocol,
      hostname: params.target.hostname,
      port,
      family: params.target.family,
      path: `${params.target.url.pathname}${params.target.url.search}`,
      method: params.method,
      headers: params.headers,
      agent: false,
      lookup: createPinnedLookup(params.target),
      signal: params.signal,
    };

    const req = isHttps
      ? https.request(requestOptions)
      : http.request(requestOptions);

    req.on("socket", (socket) => {
      socket.once("lookup", () => {
        tLookup = performance.now();
      });
      socket.once("connect", () => {
        tConnect = performance.now();
      });
      if (isHttps) {
        socket.once("secureConnect", () => {
          tSecureConnect = performance.now();
        });
      }
    });

    req.once("response", (res) => {
      tResponse = performance.now();
      const statusCode = res.statusCode ?? 0;
      const rawLocation = res.headers["location"];
      const locationHeader = Array.isArray(rawLocation)
        ? rawLocation[0]
        : rawLocation;

      const isRedirect =
        REDIRECT_STATUS_CODES.has(statusCode) &&
        locationHeader !== undefined &&
        locationHeader.length > 0;

      const computeMetrics = (endMs: number): HopExecutionResult => {
        const lookupDelta =
          tLookup !== null ? Math.max(0, tLookup - tReqStart) : 0;
        const dnsMs = Math.max(0, Math.round(params.ssrfDnsMs + lookupDelta));
        const tcpBase = tLookup ?? tReqStart;
        const tcpMs =
          tConnect !== null
            ? Math.max(0, Math.round(tConnect - tcpBase))
            : null;
        const tlsMs =
          isHttps && tSecureConnect !== null && tConnect !== null
            ? Math.max(0, Math.round(tSecureConnect - tConnect))
            : null;
        const firstByteTime = tResponse ?? endMs;
        const ttfbMs = Math.max(
          0,
          Math.round(firstByteTime - params.probeStartMs),
        );
        const totalMs = Math.max(
          ttfbMs,
          Math.round(endMs - params.probeStartMs),
        );

        return {
          statusCode,
          locationHeader,
          dnsMs,
          tcpMs,
          tlsMs,
          ttfbMs,
          totalMs,
        };
      };

      if (isRedirect) {
        res.destroy();
        if (!settled) {
          settled = true;
          resolve(computeMetrics(tResponse));
        }
        return;
      }

      res.once("error", (err) => {
        finishError(err);
      });

      res.once("end", () => {
        if (!settled) {
          settled = true;
          resolve(computeMetrics(performance.now()));
        }
      });

      res.resume();
    });

    req.once("error", (err) => {
      finishError(err);
    });

    req.end();
  });
}

export async function executeHttpProbe(
  config: ProbeRequestConfig,
): Promise<ProbeResult> {
  const checkedAt = new Date();
  const probeStartMs = performance.now();
  const maxRedirects = config.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const headers = sanitizeHeaders(config.headers);

  const abortController = new AbortController();
  let timedOut = false;
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, config.timeoutMs);

  let currentUrl = config.url;
  let currentMethod = config.method;
  let redirectCount = 0;

  let totalDnsMs = 0;
  let totalTcpMs = 0;
  let sawTcp = false;
  let totalTlsMs = 0;
  let sawTls = false;
  let lastResolvedIp: string | null = null;

  const ssrfOptions: SsrfValidationOptions = {
    ...(config.allowLocalTargets !== undefined
      ? { allowLocalTargets: config.allowLocalTargets }
      : {}),
    ...(config.dnsLookup !== undefined ? { dnsLookup: config.dnsLookup } : {}),
  };

  try {
    while (true) {
      const dnsStartMs = performance.now();
      let validated: ValidatedTarget;
      try {
        validated = await validateTargetUrl(currentUrl, ssrfOptions);
      } catch (error) {
        if (error instanceof SsrfValidationError) {
          return mapSsrfFailure(
            checkedAt,
            error,
            performance.now() - probeStartMs,
            redirectCount,
          );
        }
        throw error;
      }

      const ssrfDnsMs = validated.isIpLiteral
        ? 0
        : Math.max(0, performance.now() - dnsStartMs);
      lastResolvedIp = validated.ip;

      const hop = await executeSingleHop({
        target: validated,
        method: currentMethod,
        headers,
        signal: abortController.signal,
        ssrfDnsMs,
        probeStartMs,
      });

      totalDnsMs += hop.dnsMs;
      if (hop.tcpMs !== null) {
        totalTcpMs += hop.tcpMs;
        sawTcp = true;
      }
      if (hop.tlsMs !== null) {
        totalTlsMs += hop.tlsMs;
        sawTls = true;
      }

      if (
        REDIRECT_STATUS_CODES.has(hop.statusCode) &&
        hop.locationHeader !== undefined
      ) {
        if (redirectCount >= maxRedirects) {
          return {
            checkedAt,
            statusCode: hop.statusCode,
            isUp: false,
            dnsMs: totalDnsMs,
            tcpMs: sawTcp ? totalTcpMs : null,
            tlsMs: sawTls ? totalTlsMs : null,
            ttfbMs: hop.ttfbMs,
            totalMs: hop.totalMs,
            errorCode: "TOO_MANY_REDIRECTS",
            errorMessage: `Exceeded maximum redirect limit (${String(maxRedirects)})`,
            resolvedIp: lastResolvedIp,
            redirectCount,
          };
        }

        redirectCount += 1;
        currentUrl = new URL(hop.locationHeader, currentUrl).toString();
        if (
          hop.statusCode === 303 ||
          ((hop.statusCode === 301 || hop.statusCode === 302) &&
            currentMethod === "POST")
        ) {
          currentMethod = "GET";
        }
        continue;
      }

      const isUp = hop.statusCode === config.expectedStatus;
      return {
        checkedAt,
        statusCode: hop.statusCode,
        isUp,
        dnsMs: totalDnsMs,
        tcpMs: sawTcp ? totalTcpMs : null,
        tlsMs: sawTls ? totalTlsMs : null,
        ttfbMs: hop.ttfbMs,
        totalMs: hop.totalMs,
        errorCode: isUp ? null : `HTTP_${String(hop.statusCode)}`,
        errorMessage: isUp
          ? null
          : `Expected HTTP ${String(config.expectedStatus)} but received ${String(hop.statusCode)}`,
        resolvedIp: lastResolvedIp,
        redirectCount,
      };
    }
  } catch (error) {
    const elapsedMs = Math.max(0, Math.round(performance.now() - probeStartMs));
    if (timedOut || abortController.signal.aborted) {
      return {
        checkedAt,
        statusCode: null,
        isUp: false,
        dnsMs: totalDnsMs > 0 ? totalDnsMs : null,
        tcpMs: sawTcp ? totalTcpMs : null,
        tlsMs: sawTls ? totalTlsMs : null,
        ttfbMs: null,
        totalMs: elapsedMs,
        errorCode: "ETIMEDOUT",
        errorMessage: `Probe timed out after ${String(config.timeoutMs)}ms`,
        resolvedIp: lastResolvedIp,
        redirectCount,
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    return {
      checkedAt,
      statusCode: null,
      isUp: false,
      dnsMs: totalDnsMs > 0 ? totalDnsMs : null,
      tcpMs: sawTcp ? totalTcpMs : null,
      tlsMs: sawTls ? totalTlsMs : null,
      ttfbMs: null,
      totalMs: elapsedMs,
      errorCode: extractNodeErrorCode(error),
      errorMessage: message,
      resolvedIp: lastResolvedIp,
      redirectCount,
    };
  } finally {
    clearTimeout(timeoutTimer);
  }
}
