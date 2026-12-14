"use client";

import type { IncidentResponse } from "@pulsegrid/shared";
import { CheckCheck } from "lucide-react";
import type { ReactNode } from "react";
import {
  formatDurationBetween,
  formatUtcTimestamp,
} from "../../lib/format";
import { StatusLed } from "../ui/status-led";

export interface IncidentsPanelProps {
  readonly incidents: readonly IncidentResponse[];
  readonly acknowledgingId: string | null;
  readonly onAcknowledge: (incidentId: string) => void;
}

export function IncidentsPanel({
  incidents,
  acknowledgingId,
  onAcknowledge,
}: IncidentsPanelProps): ReactNode {
  return (
    <section
      aria-label="Incident History"
      className="rounded-[4px] border border-[#232830] bg-[#121519]"
    >
      <div className="flex items-center justify-between border-b border-[#232830] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
            INCIDENT HISTORY
          </span>
          <span className="rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 tabular-nums">
            {incidents.length}
          </span>
        </div>
        <span className="font-mono text-[10px] text-zinc-500 uppercase">
          STATE MACHINE LOG
        </span>
      </div>

      {incidents.length === 0 ? (
        <div className="p-6 text-center font-mono text-xs text-zinc-500 uppercase">
          NO INCIDENTS RECORDED FOR THIS MONITOR
        </div>
      ) : (
        <div className="divide-y divide-[#232830]">
          {incidents.map((incident) => {
            const isOpen = incident.status === "OPEN";
            const isBusy = acknowledgingId === incident.id;

            return (
              <div key={incident.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusLed status={incident.status} compact />
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                      DURATION{" "}
                      {formatDurationBetween(
                        incident.startedAt,
                        incident.resolvedAt,
                      )}
                    </span>
                  </div>

                  {isOpen ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onAcknowledge(incident.id)}
                      className="inline-flex items-center gap-1 rounded-[2px] border border-[#F59E0B] bg-[#F59E0B]/15 px-2.5 py-1 text-[10px] font-semibold tracking-widest text-[#F59E0B] uppercase hover:bg-[#F59E0B]/25 active:translate-y-px disabled:opacity-50"
                    >
                      <CheckCheck className="h-3 w-3" />
                      {isBusy ? "ACKING..." : "ACKNOWLEDGE"}
                    </button>
                  ) : null}
                </div>

                <p className="text-xs text-zinc-200">{incident.causeSummary}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-zinc-500 tabular-nums">
                  <span>STARTED {formatUtcTimestamp(incident.startedAt)}</span>
                  <div className="flex flex-wrap items-center gap-1">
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
            );
          })}
        </div>
      )}
    </section>
  );
}
