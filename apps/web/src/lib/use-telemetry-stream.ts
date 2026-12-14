"use client";

import { liveTelemetryEventSchema, type LiveTelemetryEvent } from "@pulsegrid/shared";
import { useEffect, useRef, useState } from "react";
import { getApiBaseUrl } from "./config";

export type SseConnectionState = "CONNECTED" | "RECONNECTING" | "OFFLINE";

export interface UseTelemetryStreamOptions {
  readonly enabled?: boolean;
  readonly monitorId?: string;
  readonly onEvent?: (event: LiveTelemetryEvent) => void;
}

export interface UseTelemetryStreamResult {
  readonly connectionState: SseConnectionState;
  readonly lastEventAt: string | null;
}

const RECONNECT_DELAYS_MS = [2_000, 4_000, 8_000, 15_000] as const;

export function useTelemetryStream(
  options: UseTelemetryStreamOptions,
): UseTelemetryStreamResult {
  const enabled = options.enabled ?? true;
  const monitorId = options.monitorId;
  const [connectionState, setConnectionState] = useState<SseConnectionState>(
    enabled ? "RECONNECTING" : "OFFLINE",
  );
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  const onEventRef = useRef(options.onEvent);
  onEventRef.current = options.onEvent;

  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") {
      setConnectionState("OFFLINE");
      return;
    }

    let isDisposed = false;
    let attemptCount = 0;
    let activeSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const clearReconnectTimer = (): void => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSource = (): void => {
      if (activeSource !== null) {
        activeSource.close();
        activeSource = null;
      }
    };

    const handleFrame = (messageEvent: MessageEvent<string>): void => {
      if (isDisposed || typeof messageEvent.data !== "string") {
        return;
      }
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(messageEvent.data);
      } catch {
        return;
      }

      const parsed = liveTelemetryEventSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }

      setLastEventAt(new Date().toISOString());
      onEventRef.current?.(parsed.data);
    };

    const connect = (): void => {
      if (isDisposed) {
        return;
      }

      clearReconnectTimer();
      closeSource();

      const query =
        monitorId !== undefined && monitorId.length > 0
          ? `?monitorId=${encodeURIComponent(monitorId)}`
          : "";
      const streamUrl = `${getApiBaseUrl()}/api/stream${query}`;

      setConnectionState("RECONNECTING");
      const source = new EventSource(streamUrl, { withCredentials: true });
      activeSource = source;

      source.addEventListener("open", () => {
        if (isDisposed) {
          return;
        }
        attemptCount = 0;
        setConnectionState("CONNECTED");
      });

      source.addEventListener("check", (event) => {
        handleFrame(event as MessageEvent<string>);
      });

      source.addEventListener("incident_transition", (event) => {
        handleFrame(event as MessageEvent<string>);
      });

      source.addEventListener("error", () => {
        if (isDisposed) {
          return;
        }

        if (source.readyState === EventSource.CLOSED) {
          closeSource();
          setConnectionState("OFFLINE");
          const delayIndex = Math.min(
            attemptCount,
            RECONNECT_DELAYS_MS.length - 1,
          );
          const delayMs = RECONNECT_DELAYS_MS[delayIndex] ?? 15_000;
          attemptCount += 1;

          reconnectTimer = setTimeout(() => {
            connect();
          }, delayMs);
        } else {
          setConnectionState("RECONNECTING");
        }
      });
    };

    connect();

    return () => {
      isDisposed = true;
      clearReconnectTimer();
      closeSource();
    };
  }, [enabled, monitorId]);

  return {
    connectionState,
    lastEventAt,
  };
}
