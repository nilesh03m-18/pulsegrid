import type {
  IncidentStatus,
  MonitorOperationalStatus,
  PublicOperationalStatus,
} from "@pulsegrid/shared";
import type { ReactNode } from "react";
import type { SseConnectionState } from "../../lib/use-telemetry-stream";

type AnySignalStatus =
  | MonitorOperationalStatus
  | PublicOperationalStatus
  | IncidentStatus
  | SseConnectionState
  | "DEGRADED";

interface SignalStyle {
  readonly dot: string;
  readonly text: string;
  readonly border: string;
  readonly bg: string;
  readonly label: string;
}

const SIGNAL_STYLES: Readonly<Record<AnySignalStatus, SignalStyle>> = {
  UP: {
    dot: "bg-[#10B981]",
    text: "text-[#10B981]",
    border: "border-[#10B981]/35",
    bg: "bg-[#10B981]/10",
    label: "UP",
  },
  OPERATIONAL: {
    dot: "bg-[#10B981]",
    text: "text-[#10B981]",
    border: "border-[#10B981]/35",
    bg: "bg-[#10B981]/10",
    label: "OPERATIONAL",
  },
  RESOLVED: {
    dot: "bg-[#10B981]",
    text: "text-[#10B981]",
    border: "border-[#10B981]/35",
    bg: "bg-[#10B981]/10",
    label: "RESOLVED",
  },
  CONNECTED: {
    dot: "bg-[#10B981]",
    text: "text-[#10B981]",
    border: "border-[#10B981]/35",
    bg: "bg-[#10B981]/10",
    label: "CONNECTED",
  },
  DEGRADED: {
    dot: "bg-[#F59E0B]",
    text: "text-[#F59E0B]",
    border: "border-[#F59E0B]/35",
    bg: "bg-[#F59E0B]/10",
    label: "DEGRADED",
  },
  ACKNOWLEDGED: {
    dot: "bg-[#F59E0B]",
    text: "text-[#F59E0B]",
    border: "border-[#F59E0B]/35",
    bg: "bg-[#F59E0B]/10",
    label: "ACKNOWLEDGED",
  },
  RECONNECTING: {
    dot: "bg-[#F59E0B]",
    text: "text-[#F59E0B]",
    border: "border-[#F59E0B]/35",
    bg: "bg-[#F59E0B]/10",
    label: "RECONNECTING",
  },
  DOWN: {
    dot: "bg-[#EF4444]",
    text: "text-[#EF4444]",
    border: "border-[#EF4444]/40",
    bg: "bg-[#EF4444]/10",
    label: "DOWN",
  },
  MAJOR_OUTAGE: {
    dot: "bg-[#EF4444]",
    text: "text-[#EF4444]",
    border: "border-[#EF4444]/40",
    bg: "bg-[#EF4444]/10",
    label: "MAJOR OUTAGE",
  },
  OPEN: {
    dot: "bg-[#EF4444]",
    text: "text-[#EF4444]",
    border: "border-[#EF4444]/40",
    bg: "bg-[#EF4444]/10",
    label: "OPEN",
  },
  OFFLINE: {
    dot: "bg-[#EF4444]",
    text: "text-[#EF4444]",
    border: "border-[#EF4444]/40",
    bg: "bg-[#EF4444]/10",
    label: "OFFLINE",
  },
  PAUSED: {
    dot: "bg-zinc-500",
    text: "text-zinc-400",
    border: "border-[#232830]",
    bg: "bg-[#171B21]",
    label: "PAUSED",
  },
  UNKNOWN: {
    dot: "bg-zinc-500",
    text: "text-zinc-400",
    border: "border-[#232830]",
    bg: "bg-[#171B21]",
    label: "UNKNOWN",
  },
  NO_DATA: {
    dot: "bg-zinc-500",
    text: "text-zinc-400",
    border: "border-[#232830]",
    bg: "bg-[#171B21]",
    label: "NO DATA",
  },
};

export interface StatusLedProps {
  readonly status: AnySignalStatus;
  readonly prefix?: string;
  readonly pulse?: boolean;
  readonly compact?: boolean;
}

export function StatusLed({
  status,
  prefix,
  pulse = false,
  compact = false,
}: StatusLedProps): ReactNode {
  const style = SIGNAL_STYLES[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[2px] border font-mono uppercase tabular-nums ${style.border} ${style.bg} ${style.text} ${
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[10px] tracking-widest"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot} ${
          pulse ? "animate-pulse" : ""
        }`}
      />
      <span>{prefix !== undefined ? `${prefix} ${style.label}` : style.label}</span>
    </span>
  );
}
