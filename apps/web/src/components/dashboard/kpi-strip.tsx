import type { ReactNode } from "react";
import { formatLatencyNumber, formatUptimePercent } from "../../lib/format";
import type { FleetKpis } from "../../lib/telemetry-math";

export interface KpiStripProps {
  readonly kpis: FleetKpis;
  readonly loadingTelemetry: boolean;
}

export function KpiStrip({
  kpis,
  loadingTelemetry,
}: KpiStripProps): ReactNode {
  const uptimeText =
    kpis.fleetUptimePercent !== null
      ? formatUptimePercent(kpis.fleetUptimePercent)
      : loadingTelemetry
        ? "..."
        : "--";

  const p95Text =
    kpis.fleetP95Ms !== null
      ? `${formatLatencyNumber(kpis.fleetP95Ms)} ms`
      : loadingTelemetry
        ? "..."
        : "--";

  const uptimeTone =
    kpis.fleetUptimePercent === null
      ? "text-zinc-200"
      : kpis.fleetUptimePercent >= 99.5
        ? "text-[#10B981]"
        : kpis.fleetUptimePercent >= 95
          ? "text-[#F59E0B]"
          : "text-[#EF4444]";

  const incidentTone =
    kpis.openIncidents > 0 ? "text-[#EF4444]" : "text-[#10B981]";

  return (
    <section
      aria-label="Fleet Key Performance Indicators"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
        <div className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
          FLEET 24H UPTIME
        </div>
        <div
          className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${uptimeTone}`}
        >
          {uptimeText}
        </div>
        <div className="mt-1 font-mono text-[10px] text-zinc-500 uppercase">
          WEIGHTED MULTI-REGION WINDOW
        </div>
      </div>

      <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
        <div className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
          FLEET P95 LATENCY
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums">
          {p95Text}
        </div>
        <div className="mt-1 font-mono text-[10px] text-zinc-500 uppercase">
          PERCENTILE_CONT 0.95 MEAN
        </div>
      </div>

      <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
        <div className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
          ACTIVE MONITORS
        </div>
        <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums">
          {kpis.activeMonitors}{" "}
          <span className="text-sm font-normal text-zinc-500">
            / {kpis.totalMonitors}
          </span>
        </div>
        <div className="mt-1 font-mono text-[10px] text-zinc-500 uppercase">
          BULLMQ SCHEDULED PROBES
        </div>
      </div>

      <div className="rounded-[4px] border border-[#232830] bg-[#121519] p-4">
        <div className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
          OPEN INCIDENTS
        </div>
        <div
          className={`mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums ${incidentTone}`}
        >
          {kpis.openIncidents}
        </div>
        <div className="mt-1 font-mono text-[10px] text-zinc-500 uppercase">
          {kpis.openIncidents > 0 ? "ACTIVE OUTAGE DETECTED" : "ALL FLEET NOMINAL"}
        </div>
      </div>
    </section>
  );
}
