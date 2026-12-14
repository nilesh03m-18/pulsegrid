"use client";

import type {
  PublicDailyUptimeBucket,
  PublicOperationalStatus,
  PublicStatusResponse,
} from "@pulsegrid/shared";
import { Activity, AlertTriangle, Globe2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { getErrorMessage, getPublicStatus } from "../../lib/api-client";
import {
  formatDurationBetween,
  formatLatencyMs,
  formatUptimePercent,
  formatUtcTimestamp,
} from "../../lib/format";
import { StatusLed } from "../ui/status-led";

export interface PublicStatusViewProps {
  readonly slug: string;
}

const BANNER_COPY: Readonly<
  Record<
    PublicOperationalStatus,
    { readonly title: string; readonly border: string; readonly bg: string }
  >
> = {
  OPERATIONAL: {
    title: "ALL MONITORED ENDPOINTS OPERATIONAL",
    border: "border-[#10B981]/40",
    bg: "bg-[#10B981]/10",
  },
  DEGRADED: {
    title: "PARTIAL SERVICE DEGRADATION DETECTED",
    border: "border-[#F59E0B]/40",
    bg: "bg-[#F59E0B]/10",
  },
  MAJOR_OUTAGE: {
    title: "ACTIVE SERVICE OUTAGE IN PROGRESS",
    border: "border-[#EF4444]/45",
    bg: "bg-[#EF4444]/10",
  },
  PAUSED: {
    title: "MONITORING TEMPORARILY PAUSED",
    border: "border-[#232830]",
    bg: "bg-[#171B21]",
  },
  NO_DATA: {
    title: "AWAITING INITIAL TELEMETRY WINDOW",
    border: "border-[#232830]",
    bg: "bg-[#171B21]",
  },
};

function getBucketCellColor(bucket: PublicDailyUptimeBucket): string {
  if (bucket.totalChecks === 0 || bucket.uptimePercent === null) {
    return "bg-[#232830]/60";
  }
  if (bucket.status === "OPERATIONAL" && bucket.uptimePercent >= 99.5) {
    return "bg-[#10B981]";
  }
  if (bucket.status === "MAJOR_OUTAGE" || bucket.uptimePercent < 95) {
    return "bg-[#EF4444]";
  }
  return "bg-[#F59E0B]";
}

export function PublicStatusView({ slug }: PublicStatusViewProps): ReactNode {
  const [data, setData] = useState<PublicStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hoveredBucket, setHoveredBucket] =
    useState<PublicDailyUptimeBucket | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorCode(null);
    setErrorMessage(null);

    getPublicStatus(slug, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) {
          return;
        }
        setData(res);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        const parsed = getErrorMessage(error);
        setErrorCode(parsed.code);
        setErrorMessage(parsed.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [slug]);

  const bannerStyle =
    data !== null ? BANNER_COPY[data.overallStatus] : BANNER_COPY.NO_DATA;

  return (
    <div className="min-h-screen bg-[#0B0D0F] text-zinc-100">
      <header className="border-b border-[#232830] bg-[#121519]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#FF5500]/50 bg-[#FF5500]/15 text-[#FF5500]">
              <Activity className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span className="text-xs font-semibold tracking-[0.2em] uppercase">
              PULSEGRID // STATUS
            </span>
          </div>

          <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-400">
            <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
            <span>PUBLIC TELEMETRY FEED</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        {loading ? (
          <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-6 font-mono text-xs text-zinc-400 uppercase">
            LOADING PUBLIC STATUS FOR {slug.toUpperCase()}...
          </div>
        ) : errorMessage !== null ? (
          <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#EF4444]" />
              <div>
                <p className="font-mono text-xs font-semibold text-[#EF4444] uppercase">
                  {errorCode ?? "STATUS_UNAVAILABLE"}
                </p>
                <p className="mt-1 text-sm text-zinc-200">{errorMessage}</p>
                <p className="mt-2 font-mono text-xs text-zinc-500">
                  Only monitors marked public by their operator are exposed here.
                </p>
              </div>
            </div>
          </div>
        ) : data !== null ? (
          <>
            {/* Operational Status Banner */}
            <section
              aria-label="Operational Status Banner"
              className={`rounded-[4px] border p-4 sm:p-5 ${bannerStyle.border} ${bannerStyle.bg}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <StatusLed status={data.overallStatus} />
                  <h1 className="pt-1 text-base font-semibold tracking-wide text-zinc-100 uppercase sm:text-lg">
                    {data.monitor.name} — {bannerStyle.title}
                  </h1>
                </div>

                <div className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  UPDATED {formatUtcTimestamp(data.updatedAt)}
                </div>
              </div>
            </section>

            {/* Monitor Metrics & Regional Readout */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
                <div className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                  90-DAY UPTIME
                </div>
                <div className="mt-2 font-mono text-xl font-semibold text-[#10B981] tabular-nums">
                  {formatUptimePercent(data.monitor.uptime90dPercent)}
                </div>
              </div>

              <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
                <div className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                  LAST RESPONSE
                </div>
                <div className="mt-2 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
                  {formatLatencyMs(data.monitor.lastLatencyMs)}
                </div>
              </div>

              <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
                <div className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                  PROBE CADENCE
                </div>
                <div className="mt-2 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
                  {data.monitor.intervalSeconds}s
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                  {data.monitor.method} PROBE
                </div>
              </div>

              <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
                <div className="flex items-center gap-1 text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                  <Globe2 className="h-3 w-3" />
                  REGIONS
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {data.monitor.regions.map((region) => (
                    <span
                      key={region}
                      className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                    >
                      {region}
                    </span>
                  ))}
                </div>
              </div>
            </section>

            {/* 90-Day Daily Uptime Strip */}
            <section
              aria-label="90-Day Uptime History"
              className="rounded-[4px] border border-[#232830] bg-[#121519] p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  90-DAY DAILY UPTIME STRIP
                </span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {hoveredBucket !== null
                    ? `${hoveredBucket.date} · ${formatUptimePercent(
                        hoveredBucket.uptimePercent,
                      )} (${hoveredBucket.upChecks}/${hoveredBucket.totalChecks} UP)`
                    : "HOVER CELL FOR DAILY BREAKDOWN"}
                </span>
              </div>

              <div
                className="mt-4 flex w-full items-stretch gap-[1px] sm:gap-[2px]"
                onMouseLeave={() => setHoveredBucket(null)}
              >
                {data.dailyUptime.map((bucket) => {
                  const isActive = hoveredBucket?.date === bucket.date;
                  return (
                    <button
                      key={bucket.date}
                      type="button"
                      onMouseEnter={() => setHoveredBucket(bucket)}
                      onFocus={() => setHoveredBucket(bucket)}
                      aria-label={`${bucket.date}: ${formatUptimePercent(
                        bucket.uptimePercent,
                      )}`}
                      title={`${bucket.date} — ${formatUptimePercent(
                        bucket.uptimePercent,
                      )} (${bucket.upChecks}/${bucket.totalChecks} checks up)`}
                      className={`h-8 min-w-0 flex-1 rounded-[1px] transition-opacity ${getBucketCellColor(
                        bucket,
                      )} ${isActive ? "ring-1 ring-white" : "hover:opacity-85"}`}
                    />
                  );
                })}
              </div>

              <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-zinc-500 uppercase">
                <span>
                  {data.dailyUptime[0]?.date ?? "90 DAYS AGO"}
                </span>
                <span>{formatUptimePercent(data.monitor.uptime90dPercent)} OVERALL</span>
                <span>
                  {data.dailyUptime[data.dailyUptime.length - 1]?.date ?? "TODAY"}
                </span>
              </div>
            </section>

            {/* Public Incident Timeline */}
            <section
              aria-label="Public Incident Timeline"
              className="rounded-[4px] border border-[#232830] bg-[#121519]"
            >
              <div className="flex items-center justify-between border-b border-[#232830] px-4 py-3">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  INCIDENT TIMELINE
                </span>
                <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                  {data.incidents.length} RECORDED
                </span>
              </div>

              {data.incidents.length === 0 ? (
                <div className="p-6 text-center font-mono text-xs text-zinc-500 uppercase">
                  NO INCIDENTS REPORTED IN RECORDED HISTORY
                </div>
              ) : (
                <div className="divide-y divide-[#232830]">
                  {data.incidents.map((incident) => (
                    <div key={incident.id} className="space-y-2 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusLed status={incident.status} compact />
                        <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                          DURATION{" "}
                          {formatDurationBetween(
                            incident.startedAt,
                            incident.resolvedAt,
                          )}
                        </span>
                      </div>

                      <p className="text-xs text-zinc-200">
                        {incident.causeSummary}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-zinc-500 tabular-nums">
                        <span>
                          STARTED {formatUtcTimestamp(incident.startedAt)}
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {incident.affectedRegions.map((region) => (
                            <span
                              key={region}
                              className="rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 text-zinc-400"
                            >
                              {region}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#232830] pt-4 font-mono text-[10px] text-zinc-500 uppercase">
          <span>POWERED BY PULSEGRID SYNTHETIC TELEMETRY</span>
          <Link href="/login" className="hover:text-zinc-300">
            OPERATOR CONSOLE →
          </Link>
        </footer>
      </main>
    </div>
  );
}
