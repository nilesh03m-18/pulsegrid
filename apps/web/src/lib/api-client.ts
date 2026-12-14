import {
  alertChannelListResponseSchema,
  alertChannelResponseSchema,
  alertTestResponseSchema,
  apiErrorResponseSchema,
  authResponseSchema,
  deletedResponseSchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  logoutResponseSchema,
  monitorListResponseSchema,
  monitorResponseSchema,
  monitorTelemetryResponseSchema,
  publicStatusResponseSchema,
  type AlertChannelListResponse,
  type AlertChannelResponse,
  type AlertTestResponse,
  type AuthResponse,
  type CreateAlertChannelBody,
  type CreateMonitorBody,
  type DeletedResponse,
  type IncidentListResponse,
  type IncidentResponse,
  type LoginBody,
  type LogoutResponse,
  type MonitorListResponse,
  type MonitorResponse,
  type MonitorTelemetryResponse,
  type PublicStatusResponse,
  type RegisterBody,
  type TelemetryRange,
  type UpdateMonitorBody,
} from "@pulsegrid/shared";
import type { z } from "zod";
import { getApiBaseUrl } from "./config";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details: unknown;

  public constructor(params: {
    readonly status: number;
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
  }
}

export interface ApiRequestOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly baseUrl?: string;
}

export async function apiRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = options.baseUrl ?? getApiBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  const fetchFn = options.fetchImpl ?? fetch;

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const requestInit: RequestInit = {
    method: options.method ?? "GET",
    credentials: "include",
    headers,
    cache: "no-store",
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  };

  let response: Response;
  try {
    response = await fetchFn(url, requestInit);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiClientError({
      status: 0,
      code: "NETWORK_ERROR",
      message: `Unable to reach PulseGrid API (${detail})`,
    });
  }

  const rawText = await response.text();
  let parsedJson: unknown = null;
  if (rawText.length > 0) {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      parsedJson = null;
    }
  }

  if (!response.ok) {
    const parsedError = apiErrorResponseSchema.safeParse(parsedJson);
    if (parsedError.success) {
      throw new ApiClientError({
        status: response.status,
        code: parsedError.data.error.code,
        message: parsedError.data.error.message,
        details: parsedError.data.error.details,
      });
    }

    throw new ApiClientError({
      status: response.status,
      code: `HTTP_${String(response.status)}`,
      message: `API request failed with status ${String(response.status)}`,
      details: parsedJson,
    });
  }

  return schema.parse(parsedJson);
}

export function getErrorMessage(error: unknown): {
  readonly code: string | null;
  readonly message: string;
} {
  if (error instanceof ApiClientError) {
    return {
      code: error.code,
      message: error.message,
    };
  }
  if (error instanceof Error) {
    return {
      code: null,
      message: error.message,
    };
  }
  return {
    code: null,
    message: "An unexpected error occurred",
  };
}

// --- Auth ---

export function getCurrentUser(signal?: AbortSignal): Promise<AuthResponse> {
  return apiRequest("/api/auth/me", authResponseSchema, { signal });
}

export function loginUser(body: LoginBody): Promise<AuthResponse> {
  return apiRequest("/api/auth/login", authResponseSchema, {
    method: "POST",
    body,
  });
}

export function registerUser(body: RegisterBody): Promise<AuthResponse> {
  return apiRequest("/api/auth/register", authResponseSchema, {
    method: "POST",
    body,
  });
}

export function logoutUser(): Promise<LogoutResponse> {
  return apiRequest("/api/auth/logout", logoutResponseSchema, {
    method: "POST",
  });
}

// --- Monitors ---

export function listMonitors(signal?: AbortSignal): Promise<MonitorListResponse> {
  return apiRequest("/api/monitors", monitorListResponseSchema, { signal });
}

export function getMonitor(
  monitorId: string,
  signal?: AbortSignal,
): Promise<MonitorResponse> {
  return apiRequest(
    `/api/monitors/${encodeURIComponent(monitorId)}`,
    monitorResponseSchema,
    { signal },
  );
}

export function createMonitor(body: CreateMonitorBody): Promise<MonitorResponse> {
  return apiRequest("/api/monitors", monitorResponseSchema, {
    method: "POST",
    body,
  });
}

export function updateMonitor(
  monitorId: string,
  body: UpdateMonitorBody,
): Promise<MonitorResponse> {
  return apiRequest(
    `/api/monitors/${encodeURIComponent(monitorId)}`,
    monitorResponseSchema,
    {
      method: "PATCH",
      body,
    },
  );
}

export function deleteMonitor(monitorId: string): Promise<DeletedResponse> {
  return apiRequest(
    `/api/monitors/${encodeURIComponent(monitorId)}`,
    deletedResponseSchema,
    {
      method: "DELETE",
    },
  );
}

// --- Telemetry ---

export function getMonitorTelemetry(
  monitorId: string,
  range: TelemetryRange,
  signal?: AbortSignal,
): Promise<MonitorTelemetryResponse> {
  return apiRequest(
    `/api/monitors/${encodeURIComponent(monitorId)}/telemetry?range=${encodeURIComponent(range)}`,
    monitorTelemetryResponseSchema,
    { signal },
  );
}

// --- Incidents ---

export function listMonitorIncidents(
  monitorId: string,
  limit = 50,
  signal?: AbortSignal,
): Promise<IncidentListResponse> {
  return apiRequest(
    `/api/monitors/${encodeURIComponent(monitorId)}/incidents?limit=${String(limit)}`,
    incidentListResponseSchema,
    { signal },
  );
}

export function acknowledgeIncident(
  incidentId: string,
): Promise<IncidentResponse> {
  return apiRequest(
    `/api/incidents/${encodeURIComponent(incidentId)}/acknowledge`,
    incidentResponseSchema,
    { method: "POST" },
  );
}

// --- Alerts ---

export function listAlertChannels(
  signal?: AbortSignal,
): Promise<AlertChannelListResponse> {
  return apiRequest("/api/alerts", alertChannelListResponseSchema, { signal });
}

export function createAlertChannel(
  body: CreateAlertChannelBody,
): Promise<AlertChannelResponse> {
  return apiRequest("/api/alerts", alertChannelResponseSchema, {
    method: "POST",
    body,
  });
}

export function deleteAlertChannel(channelId: string): Promise<DeletedResponse> {
  return apiRequest(
    `/api/alerts/${encodeURIComponent(channelId)}`,
    deletedResponseSchema,
    { method: "DELETE" },
  );
}

export function sendTestAlertChannel(
  channelId: string,
): Promise<AlertTestResponse> {
  return apiRequest(
    `/api/alerts/${encodeURIComponent(channelId)}/test`,
    alertTestResponseSchema,
    { method: "POST" },
  );
}

// --- Public Status ---

export function getPublicStatus(
  slug: string,
  signal?: AbortSignal,
): Promise<PublicStatusResponse> {
  return apiRequest(
    `/api/public/status/${encodeURIComponent(slug)}`,
    publicStatusResponseSchema,
    { signal },
  );
}
