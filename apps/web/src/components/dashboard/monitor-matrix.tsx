"use client";

import type {
  MonitorResponse,
  MonitorTelemetryResponse,
  TelemetryCheckDto,
} from "@pulsegrid/shared";
import {
  ArrowUpRight,
  ExternalLink,
  Pause,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import {
  formatLatencyMs,
  formatLatencyNumber,
  formatUptimePercent,
  formatUtcTimeOnly,
} from "../../lib/format";
import { StatusLed } from "../ui/status-led";

const HEARTBEAT_SLOTS = 28;

export interface MonitorMatrixProps {
  readonly monitors: readonly MonitorResponse[];
  readonly telemetryByMonitorId: Readonly<
    Record<string, MonitorTelemetryResponse>
  >;
  readonly flashedMonitorIds: Readonly<Record<string, number>>;
  readonly busyMonitorId: string | null;
  readonly onTogglePause: (monitor: MonitorResponse) => void;
  readonly onEdit: (monitor: MonitorResponse) => void;
  readonly onDelete: (monitorId: string) => void;
}

function buildHeartbeatSlots(
  recentChecks: readonly TelemetryCheckDto[] | undefined,
): readonly (TelemetryCheckDto | null)[] {
  if (recentChecks === undefined || recentChecks.length === 0) {
    return Array.from({ length: HEARTBEAT_SLOTS }, () => null);
  }

  const sliceNewestFirst = recentChecks.slice(0, HEARTBEAT_SLOTS);
  const oldestFirst = [...sliceNewestFirst].reverse();
  const emptyPrefixCount = Math.max(0, HEARTBEAT_SLOTS - oldestFirst.length);
  const padding: null[] = Array.from({ length: emptyPrefixCount }, () => null);
  return [...padding, ...oldestFirst];
}

export function MonitorMatrix({
  monitors,
  telemetryByMonitorId,
  flashedMonitorIds,
  busyMonitorId,
  onTogglePause,
  onEdit,
  onDelete,
}: MonitorMatrixProps): ReactNode {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (monitors.length === 0) {
    return (
      <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-8 text-center">
        <p className="text-[11px] font-medium tracking-widest text-zinc-400 uppercase">
          NO MONITORS PROVISIONED
        </p>
        <p className="mt-2 font-mono text-xs text-zinc-500">
          Use the NEW MONITOR button in the header to deploy your first probe target.
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label="Monitor Fleet Matrix"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232830] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
            MONITOR FLEET MATRIX
          </span>
          <span className="rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 tabular-nums">
            {monitors.length}
          </span>
        </div>
        <span className="font-mono text-[10px] text-zinc-500 uppercase">
          28-CHECK HEARTBEAT WINDOW · 24H PERCENTILES
        </span>
      </div>

      <div className="divide-y divide-[#232830]">
        {monitors.map((monitor) => {
          const telemetry = telemetryByMonitorId[monitor.id];
          const heartbeatSlots = buildHeartbeatSlots(telemetry?.recentChecks);
          const flashKey = flashedMonitorIds[monitor.id];
          const isFlashed = flashKey !== undefined;
          const isBusy = busyMonitorId === monitor.id;
          const isConfirmingDelete = confirmDeleteId === monitor.id;

          return (
            <article
              key={`${monitor.id}-${isFlashed ? String(flashKey) : "steady"}`}
              className={`p-4 transition-colors ${
                isFlashed ? "sse-flash" : "hover:bg-[#171B21]/60"
              }`}
            >
              <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                {/* Identity & Endpoint */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLed status={monitor.status} compact />
                    <Link
                      href={`/monitors/${monitor.id}`}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-zinc-100 hover:text-[#FF5500]"
                    >
                      <span>{monitor.name}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-zinc-500" />
                    </Link>

                    <span className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                      {monitor.method}
                    </span>

                    <span className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 tabular-nums">
                      {monitor.intervalSeconds}s
                    </span>

                    {monitor.isPublic ? (
                      <Link
                        href={`/status/${monitor.slug}`}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 hover:border-[#FF5500]/60 hover:text-[#FF5500]"
                      >
                        <span>PUBLIC STATUS</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </Link>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="max-w-full truncate font-mono text-xs text-zinc-400">
                      {monitor.url}
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                      {monitor.regions.map((region) => (
                        <span
                          key={region}
                          className="font-mono text-[10px] text-zinc-500"
                        >
                          [{region}]
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Mini Heartbeat Status Blocks */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                      HEARTBEAT
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                      {telemetry !== undefined
                        ? `24H ${formatUptimePercent(telemetry.summary.uptimePercent)}`
                        : "24H --"}
                    </span>
                  </div>
                  <div
                    className="flex items-center gap-[3px]"
                    aria-label={`Recent probe heartbeat strip for ${monitor.name}`}
                  >
                    {heartbeatSlots.map((slot, index) => {
                      if (slot === null) {
                        return (
                          <span
                            key={`empty-${String(index)}`}
                            className="h-5 w-1.5 rounded-[1px] bg-[#232830]/60"
                            title="No probe data"
                          />
                        );
                      }

                      const colorClass = slot.isUp
                        ? slot.totalMs > 1500
                          ? "bg-[#F59E0B]"
                          : "bg-[#10B981]"
                        : "bg-[#EF4444]";

                      const titleText = `${formatUtcTimeOnly(slot.checkedAt)} UTC · ${slot.region} · ${slot.isUp ? "UP" : "DOWN"} · HTTP ${slot.statusCode ?? "ERR"} · ${slot.totalMs} ms`;

                      return (
                        <span
                          key={`${slot.checkedAt}-${slot.region}-${String(index)}`}
                          className={`h-5 w-1.5 rounded-[1px] ${colorClass}`}
                          title={titleText}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Numeric Latency Readouts */}
                <div className="grid grid-cols-4 gap-3 border-t border-[#232830] pt-3 font-mono tabular-nums sm:gap-4 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-5">
                  <div>
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      LAST
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-zinc-100">
                      {formatLatencyMs(monitor.lastLatencyMs)}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {monitor.lastStatusCode !== null
                        ? `HTTP ${String(monitor.lastStatusCode)}`
                        : formatUtcTimeOnly(monitor.lastCheckedAt)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P50
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-[#10B981]">
                      {telemetry !== undefined
                        ? `${formatLatencyNumber(telemetry.summary.p50Ms)} ms`
                        : "--"}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P95
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-[#F59E0B]">
                      {telemetry !== undefined
                        ? `${formatLatencyNumber(telemetry.summary.p95Ms)} ms`
                        : "--"}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                      P99
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-[#EF4444]">
                      {telemetry !== undefined
                        ? `${formatLatencyNumber(telemetry.summary.p99Ms)} ms`
                        : "--"}
                    </div>
                  </div>
                </div>

                {/* Controls */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-[#232830] pt-3 xl:border-t-0 xl:pt-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onTogglePause(monitor)}
                    className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-2.5 py-1.5 text-[10px] font-medium tracking-widest text-zinc-200 uppercase hover:border-zinc-500 active:translate-y-px disabled:opacity-50"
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
                    disabled={isBusy}
                    onClick={() => onEdit(monitor)}
                    className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-2.5 py-1.5 text-[10px] font-medium tracking-widest text-zinc-200 uppercase hover:border-zinc-500 active:translate-y-px disabled:opacity-50"
                  >
                    <Pencil className="h-3 w-3" />
                    EDIT
                  </button>

                  {isConfirmingDelete ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(monitor.id);
                        }}
                        className="rounded-[2px] border border-[#EF4444] bg-[#EF4444]/15 px-2.5 py-1.5 text-[10px] font-semibold tracking-widest text-[#EF4444] uppercase hover:bg-[#EF4444]/25 active:translate-y-px disabled:opacity-50"
                      >
                        CONFIRM
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-1.5 text-[10px] font-medium tracking-widest text-zinc-400 uppercase hover:text-zinc-200"
                      >
                        NO
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Delete ${monitor.name}`}
                      onClick={() => setConfirmDeleteId(monitor.id)}
                      className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-1.5 text-[10px] font-medium tracking-widest text-zinc-400 uppercase hover:border-[#EF4444]/50 hover:text-[#EF4444] active:translate-y-px disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}

                  <Link
                    href={`/monitors/${monitor.id}`}
                    className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-1.5 text-[10px] font-medium tracking-widest text-zinc-200 uppercase hover:border-[#FF5500] hover:text-[#FF5500]"
                  >
                    INSPECT
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
