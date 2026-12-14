"use client";

import {
  TELEMETRY_RANGES,
  type AlertChannelResponse,
  type IncidentResponse,
  type LiveTelemetryEvent,
  type MonitorResponse,
  type MonitorTelemetryResponse,
  type TelemetryCheckDto,
  type TelemetryRange,
} from "@pulsegrid/shared";
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  Pause,
  Pencil,
  Play,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  acknowledgeIncident,
  getErrorMessage,
  getMonitor,
  getMonitorTelemetry,
  listAlertChannels,
  listMonitorIncidents,
  updateMonitor,
} from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import {
  formatLatencyNumber,
  formatUptimePercent,
  formatUtcTimestamp,
} from "../../lib/format";
import {
  applyLiveCheckToMonitors,
  applyLiveIncidentToList,
  applyLiveIncidentToMonitors,
  prependLiveCheckToRecent,
} from "../../lib/telemetry-math";
import { useTelemetryStream } from "../../lib/use-telemetry-stream";
import { ConsoleShell } from "../layout/console-shell";
import { MonitorDrawer } from "../monitors/monitor-drawer";
import { StatusLed } from "../ui/status-led";
import { CheckLogTable, getCheckRowKey } from "./check-log-table";
import { IncidentsPanel } from "./incidents-panel";
import { LatencyChart } from "./latency-chart";
import { RegionalGrid } from "./regional-grid";
import { WaterfallPanel } from "./waterfall-panel";

export interface MonitorDetailViewProps {
  readonly monitorId: string;
}

export function MonitorDetailView({
  monitorId,
}: MonitorDetailViewProps): ReactNode {
  const { status } = useAuth();

  const [range, setRange] = useState<TelemetryRange>("24h");
  const [monitor, setMonitor] = useState<MonitorResponse | null>(null);
  const [telemetry, setTelemetry] = useState<MonitorTelemetryResponse | null>(
    null,
  );
  const [incidents, setIncidents] = useState<IncidentResponse[]>([]);
  const [alertChannels, setAlertChannels] = useState<AlertChannelResponse[]>([]);
  const [selectedCheck, setSelectedCheck] = useState<TelemetryCheckDto | null>(
    null,
  );
  const [flashedCheckKey, setFlashedCheckKey] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingRange, setLoadingRange] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const [togglingPause, setTogglingPause] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (status !== "authenticated") {
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setErrorMessage(null);

    Promise.all([
      getMonitor(monitorId, controller.signal),
      getMonitorTelemetry(monitorId, range, controller.signal),
      listMonitorIncidents(monitorId, 50, controller.signal),
      listAlertChannels(controller.signal),
    ])
      .then(([monitorRes, telemetryRes, incidentsRes, alertsRes]) => {
        if (controller.signal.aborted) {
          return;
        }
        setMonitor(monitorRes);
        setTelemetry(telemetryRes);
        setIncidents(incidentsRes.incidents);
        setAlertChannels(alertsRes.channels);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setErrorMessage(getErrorMessage(error).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [status, monitorId, range]);

  const handleRangeChange = (nextRange: TelemetryRange): void => {
    if (nextRange === range) {
      return;
    }
    setSelectedCheck(null);
    setLoadingRange(true);
    setRange(nextRange);
  };

  useEffect(() => {
    if (!loading) {
      setLoadingRange(false);
    }
  }, [loading, telemetry]);

  const handleLiveEvent = useCallback(
    (event: LiveTelemetryEvent): void => {
      if (event.monitorId !== monitorId) {
        return;
      }

      if (event.type === "check") {
        setMonitor((prev) =>
          prev !== null
            ? applyLiveCheckToMonitors([prev], event)[0] ?? prev
            : prev,
        );
        setTelemetry((prev) => {
          if (prev === null) {
            return prev;
          }
          return {
            ...prev,
            recentChecks: prependLiveCheckToRecent(
              prev.recentChecks,
              event,
              50,
            ),
          };
        });

        const key = `${event.checkedAt}|${event.region}`;
        setFlashedCheckKey(key);
        if (flashTimerRef.current !== null) {
          clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = setTimeout(() => {
          setFlashedCheckKey(null);
        }, 1250);
      } else {
        setMonitor((prev) =>
          prev !== null
            ? applyLiveIncidentToMonitors([prev], event)[0] ?? prev
            : prev,
        );
        setIncidents((prev) => applyLiveIncidentToList(prev, event));
      }
    },
    [monitorId],
  );

  const { connectionState } = useTelemetryStream({
    enabled: status === "authenticated",
    monitorId,
    onEvent: handleLiveEvent,
  });

  const handleTogglePause = async (): Promise<void> => {
    if (monitor === null) {
      return;
    }
    setTogglingPause(true);
    try {
      const updated = await updateMonitor(monitor.id, {
        isPaused: !monitor.isPaused,
      });
      setMonitor(updated);
    } catch (error) {
      setErrorMessage(getErrorMessage(error).message);
    } finally {
      setTogglingPause(false);
    }
  };

  const handleAcknowledge = async (incidentId: string): Promise<void> => {
    setAcknowledgingId(incidentId);
    try {
      const updated = await acknowledgeIncident(incidentId);
      setIncidents((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (error) {
      setErrorMessage(getErrorMessage(error).message);
    } finally {
      setAcknowledgingId(null);
    }
  };

  return (
    <ConsoleShell
      sseState={connectionState}
      activeRegions={monitor?.regions ?? ["ap-south-1", "us-east-1", "eu-central-1"]}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#121519] px-2.5 py-1 text-[10px] font-medium tracking-widest text-zinc-300 uppercase hover:border-zinc-500 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            BACK TO FLEET OVERVIEW
          </Link>

          {/* Hardware Segmented Range Switch */}
          <div
            role="group"
            aria-label="Telemetry time range"
            className="inline-flex rounded-[2px] border border-[#232830] bg-[#121519] p-0.5"
          >
            {TELEMETRY_RANGES.map((item) => {
              const active = range === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => handleRangeChange(item)}
                  aria-pressed={active}
                  className={`rounded-[2px] px-3 py-1 font-mono text-[11px] font-semibold uppercase transition-colors ${
                    active
                      ? "bg-[#FF5500] text-[#0B0D0F]"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {item}
                </button>
              );
            })}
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

        {loading && monitor === null ? (
          <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-6 font-mono text-xs text-zinc-400 uppercase">
            LOADING TELEMETRY INSPECTOR...
          </div>
        ) : null}

        {monitor !== null ? (
          <>
            {/* Monitor Inspector Header */}
            <section className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLed status={monitor.status} />
                    <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                      {monitor.name}
                    </h1>
                    <span className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                      {monitor.method} · EXPECT {monitor.expectedStatus}
                    </span>
                    <span className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 tabular-nums">
                      EVERY {monitor.intervalSeconds}s · TIMEOUT{" "}
                      {monitor.timeoutMs}ms
                    </span>
                  </div>
                  <p className="break-all font-mono text-xs text-zinc-400">
                    {monitor.url}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {monitor.isPublic ? (
                    <Link
                      href={`/status/${monitor.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#171B21] px-3 py-1.5 text-[10px] font-medium tracking-widest text-zinc-200 uppercase hover:border-[#FF5500] hover:text-[#FF5500]"
                    >
                      <span>PUBLIC STATUS</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  ) : null}

                  <button
                    type="button"
                    disabled={togglingPause}
                    onClick={() => {
                      void handleTogglePause();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#171B21] px-3 py-1.5 text-[10px] font-medium tracking-widest text-zinc-200 uppercase hover:border-zinc-500 active:translate-y-px disabled:opacity-50"
                  >
                    {monitor.isPaused ? (
                      <>
                        <Play className="h-3 w-3 text-[#10B981]" />
                        RESUME
                      </>
                    ) : (
                      <>
                        <Pause className="h-3 w-3 text-[#F59E0B]" />
                        PAUSE
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#FF5500] bg-[#FF5500] px-3 py-1.5 text-[10px] font-semibold tracking-widest text-[#0B0D0F] uppercase hover:bg-[#FF6A1F] active:translate-y-px"
                  >
                    <Pencil className="h-3 w-3" />
                    CONFIGURE
                  </button>
                </div>
              </div>
            </section>

            {/* Telemetry Summary Strip */}
            {telemetry !== null ? (
              <>
                <section
                  aria-label="Telemetry Summary Metrics"
                  className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
                >
                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      UPTIME ({range.toUpperCase()})
                    </div>
                    <div
                      className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
                        telemetry.summary.uptimePercent === null
                          ? "text-zinc-300"
                          : telemetry.summary.uptimePercent >= 99.5
                            ? "text-[#10B981]"
                            : telemetry.summary.uptimePercent >= 95
                              ? "text-[#F59E0B]"
                              : "text-[#EF4444]"
                      }`}
                    >
                      {formatUptimePercent(telemetry.summary.uptimePercent)}
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P50 LATENCY
                    </div>
                    <div className="mt-1.5 font-mono text-xl font-semibold text-[#10B981] tabular-nums">
                      {formatLatencyNumber(telemetry.summary.p50Ms)} ms
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P95 LATENCY
                    </div>
                    <div className="mt-1.5 font-mono text-xl font-semibold text-[#F59E0B] tabular-nums">
                      {formatLatencyNumber(telemetry.summary.p95Ms)} ms
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P99 LATENCY
                    </div>
                    <div className="mt-1.5 font-mono text-xl font-semibold text-[#EF4444] tabular-nums">
                      {formatLatencyNumber(telemetry.summary.p99Ms)} ms
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      MIN / MAX
                    </div>
                    <div className="mt-1.5 font-mono text-sm font-semibold text-zinc-200 tabular-nums">
                      {formatLatencyNumber(telemetry.summary.minMs)} /{" "}
                      {formatLatencyNumber(telemetry.summary.maxMs)} ms
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                      AVG {formatLatencyNumber(telemetry.summary.avgMs)} ms
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-3.5">
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      PROBE SAMPLES
                    </div>
                    <div className="mt-1.5 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
                      {telemetry.summary.sampleCount}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-zinc-500 tabular-nums">
                      LAST {formatUtcTimestamp(monitor.lastCheckedAt)}
                    </div>
                  </div>
                </section>

                <div
                  className={`grid grid-cols-1 gap-4 xl:grid-cols-3 ${
                    loadingRange ? "opacity-70 transition-opacity" : ""
                  }`}
                >
                  <div className="xl:col-span-2">
                    <LatencyChart
                      series={telemetry.series}
                      summary={telemetry.summary}
                      range={range}
                    />
                  </div>
                  <div>
                    <WaterfallPanel
                      waterfall={telemetry.waterfall}
                      selectedCheck={selectedCheck}
                      onResetSelection={() => setSelectedCheck(null)}
                    />
                  </div>
                </div>

                <RegionalGrid
                  regions={telemetry.regions}
                  configuredRegions={monitor.regions}
                />

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                  <div className="xl:col-span-1">
                    <IncidentsPanel
                      incidents={incidents}
                      acknowledgingId={acknowledgingId}
                      onAcknowledge={(incidentId) => {
                        void handleAcknowledge(incidentId);
                      }}
                    />
                  </div>
                  <div className="xl:col-span-2">
                    <CheckLogTable
                      checks={telemetry.recentChecks}
                      flashedKey={flashedCheckKey}
                      selectedCheckKey={
                        selectedCheck !== null
                          ? getCheckRowKey(selectedCheck)
                          : null
                      }
                      onSelectCheck={(check) => setSelectedCheck(check)}
                    />
                  </div>
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>

      <MonitorDrawer
        open={drawerOpen}
        mode="edit"
        initialMonitor={monitor}
        alertChannels={alertChannels}
        onClose={() => setDrawerOpen(false)}
        onSaved={(saved) => setMonitor(saved)}
      />
    </ConsoleShell>
  );
}
