import { MONITOR_REGIONS, type TelemetryRegionalBreakdown } from "@pulsegrid/shared";
import type { ReactNode } from "react";
import { formatLatencyNumber, formatUptimePercent } from "../../lib/format";

export interface RegionalGridProps {
  readonly regions: readonly TelemetryRegionalBreakdown[];
  readonly configuredRegions: readonly string[];
}

export function RegionalGrid({
  regions,
  configuredRegions,
}: RegionalGridProps): ReactNode {
  const byRegion = new Map(regions.map((item) => [item.region, item]));
  const orderedRegions = Array.from(
    new Set([
      ...configuredRegions,
      ...MONITOR_REGIONS.filter((r) => byRegion.has(r)),
    ]),
  );

  return (
    <section
      aria-label="Regional Telemetry Comparison"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex items-center justify-between border-b border-[#232830] px-4 py-3">
        <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
          REGIONAL TELEMETRY COMPARISON
        </span>
        <span className="font-mono text-[10px] text-zinc-500 uppercase">
          SIDE-BY-SIDE NODE BREAKDOWN
        </span>
      </div>

      <div className="grid grid-cols-1 divide-y divide-[#232830] md:grid-cols-3 md:divide-x md:divide-y-0">
        {orderedRegions.map((region) => {
          const metrics = byRegion.get(region as (typeof MONITOR_REGIONS)[number]);
          const uptimePct = metrics?.uptimePercent ?? null;
          const uptimeColor =
            uptimePct === null
              ? "text-zinc-400"
              : uptimePct >= 99.5
                ? "text-[#10B981]"
                : uptimePct >= 95
                  ? "text-[#F59E0B]"
                  : "text-[#EF4444]";

          return (
            <div key={region} className="p-4">
              <div className="flex items-center justify-between">
                <span className="rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200">
                  {region}
                </span>
                <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                  {metrics !== undefined ? `${metrics.sampleCount} CHECKS` : "0 CHECKS"}
                </span>
              </div>

              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-[10px] tracking-widest text-zinc-500 uppercase">
                  UPTIME
                </span>
                <span
                  className={`font-mono text-lg font-semibold tabular-nums ${uptimeColor}`}
                >
                  {formatUptimePercent(uptimePct)}
                </span>
              </div>

              <dl className="mt-3 grid grid-cols-4 gap-2 border-t border-[#232830] pt-3 font-mono text-[11px] tabular-nums">
                <div>
                  <dt className="text-[9px] text-zinc-500 uppercase">AVG</dt>
                  <dd className="mt-0.5 text-zinc-200">
                    {formatLatencyNumber(metrics?.avgMs)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9px] text-zinc-500 uppercase">P50</dt>
                  <dd className="mt-0.5 text-[#10B981]">
                    {formatLatencyNumber(metrics?.p50Ms)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9px] text-zinc-500 uppercase">P95</dt>
                  <dd className="mt-0.5 text-[#F59E0B]">
                    {formatLatencyNumber(metrics?.p95Ms)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9px] text-zinc-500 uppercase">P99</dt>
                  <dd className="mt-0.5 text-[#EF4444]">
                    {formatLatencyNumber(metrics?.p99Ms)}
                  </dd>
                </div>
              </dl>
            </div>
          );
        })}
      </div>
    </section>
  );
}
