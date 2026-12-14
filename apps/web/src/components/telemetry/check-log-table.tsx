"use client";

import type { TelemetryCheckDto } from "@pulsegrid/shared";
import type { ReactNode } from "react";
import { formatLatencyNumber, formatUtcTimestamp } from "../../lib/format";

export interface CheckLogTableProps {
  readonly checks: readonly TelemetryCheckDto[];
  readonly flashedKey: string | null;
  readonly selectedCheckKey: string | null;
  readonly onSelectCheck: (check: TelemetryCheckDto) => void;
}

export function getCheckRowKey(check: TelemetryCheckDto): string {
  return `${check.checkedAt}|${check.region}`;
}

export function CheckLogTable({
  checks,
  flashedKey,
  selectedCheckKey,
  onSelectCheck,
}: CheckLogTableProps): ReactNode {
  return (
    <section
      aria-label="Live Probe Check Log"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232830] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
            LIVE CHECK LOG (LATEST {checks.length})
          </span>
        </div>
        <span className="font-mono text-[10px] text-zinc-500 uppercase">
          CLICK ROW TO LOAD WATERFALL · REAL-TIME SSE PREPEND
        </span>
      </div>

      {checks.length === 0 ? (
        <div className="p-6 text-center font-mono text-xs text-zinc-500 uppercase">
          AWAITING INCOMING PROBE CHECKS...
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left font-mono text-xs tabular-nums">
            <thead>
              <tr className="border-b border-[#232830] bg-[#0B0D0F] text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                <th className="px-4 py-2.5">STATUS</th>
                <th className="px-3 py-2.5">TIMESTAMP (UTC)</th>
                <th className="px-3 py-2.5">REGION</th>
                <th className="px-3 py-2.5">HTTP / CODE</th>
                <th className="px-3 py-2.5 text-right">DNS</th>
                <th className="px-3 py-2.5 text-right">TCP</th>
                <th className="px-3 py-2.5 text-right">TLS</th>
                <th className="px-3 py-2.5 text-right">TTFB</th>
                <th className="px-4 py-2.5 text-right">TOTAL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232830]">
              {checks.map((check) => {
                const rowKey = getCheckRowKey(check);
                const isFlashed = flashedKey === rowKey;
                const isSelected = selectedCheckKey === rowKey;

                return (
                  <tr
                    key={rowKey}
                    onClick={() => onSelectCheck(check)}
                    className={`cursor-pointer transition-colors ${
                      isFlashed ? "sse-flash" : ""
                    } ${
                      isSelected
                        ? "bg-[#FF5500]/10"
                        : "hover:bg-[#171B21]"
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase ${
                          check.isUp ? "text-[#10B981]" : "text-[#EF4444]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            check.isUp ? "bg-[#10B981]" : "bg-[#EF4444]"
                          }`}
                        />
                        {check.isUp ? "UP" : "DOWN"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[11px] text-zinc-300">
                      {formatUtcTimestamp(check.checkedAt)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="inline-block whitespace-nowrap rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {check.region}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[11px]">
                      {check.statusCode !== null ? (
                        <span
                          className={
                            check.isUp ? "text-zinc-200" : "text-[#EF4444]"
                          }
                        >
                          HTTP {check.statusCode}
                        </span>
                      ) : (
                        <span className="text-[#EF4444]">
                          {check.errorCode ?? "ERR"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right text-zinc-400">
                      {formatLatencyNumber(check.dnsMs)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#F59E0B]">
                      {formatLatencyNumber(check.tcpMs)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#10B981]">
                      {formatLatencyNumber(check.tlsMs)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[#FF5500]">
                      {formatLatencyNumber(check.ttfbMs)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-zinc-100">
                      {check.totalMs} ms
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
