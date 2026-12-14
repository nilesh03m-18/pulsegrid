"use client";

import type { TelemetryCheckDto, TelemetryWaterfall } from "@pulsegrid/shared";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { formatLatencyMs, formatUtcTimestamp } from "../../lib/format";
import {
  computeWaterfallSegments,
  type WaterfallPhaseKey,
} from "../../lib/telemetry-math";

export interface WaterfallPanelProps {
  readonly waterfall: TelemetryWaterfall;
  readonly selectedCheck: TelemetryCheckDto | null;
  readonly onResetSelection: () => void;
}

const PHASE_COLORS: Readonly<Record<WaterfallPhaseKey, string>> = {
  dns: "bg-zinc-400",
  tcp: "bg-[#F59E0B]",
  tls: "bg-[#10B981]",
  ttfb: "bg-[#FF5500]",
  total: "bg-zinc-200",
};

const PHASE_TEXT_COLORS: Readonly<Record<WaterfallPhaseKey, string>> = {
  dns: "text-zinc-300",
  tcp: "text-[#F59E0B]",
  tls: "text-[#10B981]",
  ttfb: "text-[#FF5500]",
  total: "text-zinc-100",
};

export function WaterfallPanel({
  waterfall,
  selectedCheck,
  onResetSelection,
}: WaterfallPanelProps): ReactNode {
  const input =
    selectedCheck !== null
      ? {
          dnsMs: selectedCheck.dnsMs,
          tcpMs: selectedCheck.tcpMs,
          tlsMs: selectedCheck.tlsMs,
          ttfbMs: selectedCheck.ttfbMs,
          totalMs: selectedCheck.totalMs,
        }
      : {
          dnsMs: waterfall.avgDnsMs,
          tcpMs: waterfall.avgTcpMs,
          tlsMs: waterfall.avgTlsMs,
          ttfbMs: waterfall.avgTtfbMs,
          totalMs: waterfall.avgTotalMs,
        };

  const segments = computeWaterfallSegments(input);

  return (
    <section
      aria-label="HTTP Timing Waterfall Breakdown"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232830] px-4 py-3">
        <div>
          <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
            HTTP TIMING WATERFALL
          </span>
          <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
            {selectedCheck !== null
              ? `SINGLE PROBE · ${selectedCheck.region} · ${formatUtcTimestamp(selectedCheck.checkedAt)}`
              : "RANGE AVERAGES · CLICK ANY CHECK ROW BELOW TO INSPECT"}
          </p>
        </div>

        {selectedCheck !== null ? (
          <button
            type="button"
            onClick={onResetSelection}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-1 font-mono text-[10px] text-zinc-300 uppercase hover:border-zinc-500"
          >
            <RotateCcw className="h-3 w-3" />
            RANGE AVG
          </button>
        ) : null}
      </div>

      <div className="space-y-3 p-4">
        {segments.map((segment) => (
          <div key={segment.key} className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-medium tracking-widest text-zinc-400 uppercase">
                {segment.label}
              </span>
              <span
                className={`font-mono font-medium tabular-nums ${PHASE_TEXT_COLORS[segment.key]}`}
              >
                {formatLatencyMs(segment.valueMs)}
              </span>
            </div>

            <div className="relative h-2.5 w-full overflow-hidden rounded-[2px] border border-[#232830] bg-[#0B0D0F]">
              {segment.widthPct > 0 ? (
                <div
                  className={`absolute top-0 bottom-0 ${PHASE_COLORS[segment.key]}`}
                  style={{
                    left: `${String(segment.offsetPct)}%`,
                    width: `${String(segment.widthPct)}%`,
                  }}
                />
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
