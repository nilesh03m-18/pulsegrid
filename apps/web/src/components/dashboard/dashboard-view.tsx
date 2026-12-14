"use client";

import type {
  AlertChannelResponse,
  LiveTelemetryEvent,
  MonitorResponse,
  MonitorTelemetryResponse,
} from "@pulsegrid/shared";
import { AlertTriangle, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  deleteMonitor,
  getErrorMessage,
  getMonitorTelemetry,
  listAlertChannels,
  listMonitors,
  updateMonitor,
} from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import {
  applyLiveCheckToMonitors,
  applyLiveIncidentToMonitors,
  computeFleetKpis,
  prependLiveCheckToRecent,
} from "../../lib/telemetry-math";
import { useTelemetryStream } from "../../lib/use-telemetry-stream";
import { ConsoleShell } from "../layout/console-shell";
import { MonitorDrawer } from "../monitors/monitor-drawer";
import { KpiStrip } from "./kpi-strip";
import { MonitorMatrix } from "./monitor-matrix";

export function DashboardView(): ReactNode {
  const { status } = useAuth();

  const [monitors, setMonitors] = useState<MonitorResponse[]>([]);
  const [alertChannels, setAlertChannels] = useState<AlertChannelResponse[]>([]);
  const [telemetryByMonitorId, setTelemetryByMonitorId] = useState<
    Record<string, MonitorTelemetryResponse>
  >({});
  const [loadingFleet, setLoadingFleet] = useState(true);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyMonitorId, setBusyMonitorId] = useState<string | null>(null);
  const [flashedMonitorIds, setFlashedMonitorIds] = useState<
    Record<string, number>
  >({});

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [editingMonitor, setEditingMonitor] = useState<MonitorResponse | null>(
    null,
  );

  const flashTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  useEffect(() => {
    const timers = flashTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const triggerMonitorFlash = useCallback((monitorId: string): void => {
    const existing = flashTimersRef.current.get(monitorId);
    if (existing !== undefined) {
      clearTimeout(existing);
    }

    setFlashedMonitorIds((prev) => ({
      ...prev,
      [monitorId]: Date.now(),
    }));

    const timeoutId = setTimeout(() => {
      setFlashedMonitorIds((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([id]) => id !== monitorId),
        ),
      );
      flashTimersRef.current.delete(monitorId);
    }, 1250);

    flashTimersRef.current.set(monitorId, timeoutId);
  }, []);

  const hydrateTelemetryForMonitors = useCallback(
    async (items: readonly MonitorResponse[], signal?: AbortSignal): Promise<void> => {
      if (items.length === 0) {
        setTelemetryByMonitorId({});
        return;
      }

      setLoadingTelemetry(true);
      const results = await Promise.allSettled(
        items.map((monitor) => getMonitorTelemetry(monitor.id, "24h", signal)),
      );
      if (signal?.aborted) {
        return;
      }

      const nextMap: Record<string, MonitorTelemetryResponse> = {};
      for (const res of results) {
        if (res.status === "fulfilled") {
          nextMap[res.value.monitorId] = res.value;
        }
      }
      setTelemetryByMonitorId(nextMap);
      setLoadingTelemetry(false);
    },
    [],
  );

  const loadDashboard = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoadingFleet(true);
      setErrorMessage(null);
      try {
        const [monitorsRes, alertsRes] = await Promise.all([
          listMonitors(signal),
          listAlertChannels(signal),
        ]);
        if (signal?.aborted) {
          return;
        }
        setMonitors(monitorsRes.monitors);
        setAlertChannels(alertsRes.channels);
        void hydrateTelemetryForMonitors(monitorsRes.monitors, signal);
      } catch (error) {
        if (signal?.aborted) {
          return;
        }
        setErrorMessage(getErrorMessage(error).message);
      } finally {
        if (!signal?.aborted) {
          setLoadingFleet(false);
        }
      }
    },
    [hydrateTelemetryForMonitors],
  );

  useEffect(() => {
    if (status !== "authenticated") {
      return;
    }
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => {
      controller.abort();
    };
  }, [status, loadDashboard]);

  const handleLiveEvent = useCallback(
    (event: LiveTelemetryEvent): void => {
      triggerMonitorFlash(event.monitorId);

      if (event.type === "check") {
        setMonitors((prev) => applyLiveCheckToMonitors(prev, event));
        setTelemetryByMonitorId((prev) => {
          const current = prev[event.monitorId];
          if (current === undefined) {
            return prev;
          }
          return {
            ...prev,
            [event.monitorId]: {
              ...current,
              recentChecks: prependLiveCheckToRecent(
                current.recentChecks,
                event,
                50,
              ),
            },
          };
        });
      } else {
        setMonitors((prev) => applyLiveIncidentToMonitors(prev, event));
      }
    },
    [triggerMonitorFlash],
  );

  const { connectionState, lastEventAt } = useTelemetryStream({
    enabled: status === "authenticated",
    onEvent: handleLiveEvent,
  });

  const kpis = useMemo(
    () => computeFleetKpis(monitors, telemetryByMonitorId),
    [monitors, telemetryByMonitorId],
  );

  const handleTogglePause = async (monitor: MonitorResponse): Promise<void> => {
    setBusyMonitorId(monitor.id);
    setErrorMessage(null);
    try {
      const updated = await updateMonitor(monitor.id, {
        isPaused: !monitor.isPaused,
      });
      setMonitors((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (error) {
      setErrorMessage(getErrorMessage(error).message);
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleDeleteMonitor = async (monitorId: string): Promise<void> => {
    setBusyMonitorId(monitorId);
    setErrorMessage(null);
    try {
      await deleteMonitor(monitorId);
      setMonitors((prev) => prev.filter((item) => item.id !== monitorId));
      setTelemetryByMonitorId((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([id]) => id !== monitorId),
        ),
      );
    } catch (error) {
      setErrorMessage(getErrorMessage(error).message);
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleSavedMonitor = (
    saved: MonitorResponse,
    mode: "create" | "edit",
  ): void => {
    setMonitors((prev) => {
      if (mode === "create") {
        return [saved, ...prev];
      }
      return prev.map((item) => (item.id === saved.id ? saved : item));
    });

    if (mode === "create") {
      void getMonitorTelemetry(saved.id, "24h")
        .then((telemetry) => {
          setTelemetryByMonitorId((prev) => ({
            ...prev,
            [saved.id]: telemetry,
          }));
        })
        .catch(() => undefined);
    }
  };

  const openCreateDrawer = (): void => {
    setDrawerMode("create");
    setEditingMonitor(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (monitor: MonitorResponse): void => {
    setDrawerMode("edit");
    setEditingMonitor(monitor);
    setDrawerOpen(true);
  };

  return (
    <ConsoleShell
      sseState={connectionState}
      headerAction={
        <button
          type="button"
          onClick={openCreateDrawer}
          className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#FF5500] bg-[#FF5500] px-3 py-1 text-[11px] font-semibold tracking-widest text-[#0B0D0F] uppercase transition-colors hover:bg-[#FF6A1F] active:translate-y-px"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
          NEW MONITOR
        </button>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
              MISSION CONTROL // TELEMETRY FLEET
            </p>
            <h1 className="mt-0.5 text-base font-semibold tracking-wide text-zinc-100 uppercase">
              SYNTHETIC PROBE OVERVIEW
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {lastEventAt !== null ? (
              <span className="hidden font-mono text-[10px] text-zinc-500 uppercase sm:inline">
                LIVE STREAM ACTIVE
              </span>
            ) : null}
            <button
              type="button"
              disabled={loadingFleet}
              onClick={() => {
                void loadDashboard();
              }}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#121519] px-2.5 py-1.5 font-mono text-[10px] font-medium tracking-widest text-zinc-300 uppercase hover:border-zinc-500 active:translate-y-px disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loadingFleet ? "animate-spin" : ""}`}
              />
              SYNC
            </button>
          </div>
        </div>

        {errorMessage !== null ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-[2px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <KpiStrip kpis={kpis} loadingTelemetry={loadingTelemetry} />

        {loadingFleet && monitors.length === 0 ? (
          <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-6 font-mono text-xs text-zinc-400 uppercase">
            LOADING FLEET MONITORS...
          </div>
        ) : (
          <MonitorMatrix
            monitors={monitors}
            telemetryByMonitorId={telemetryByMonitorId}
            flashedMonitorIds={flashedMonitorIds}
            busyMonitorId={busyMonitorId}
            onTogglePause={(monitor) => {
              void handleTogglePause(monitor);
            }}
            onEdit={openEditDrawer}
            onDelete={(monitorId) => {
              void handleDeleteMonitor(monitorId);
            }}
          />
        )}
      </div>

      <MonitorDrawer
        open={drawerOpen}
        mode={drawerMode}
        initialMonitor={editingMonitor}
        alertChannels={alertChannels}
        onClose={() => setDrawerOpen(false)}
        onSaved={handleSavedMonitor}
      />
    </ConsoleShell>
  );
}
