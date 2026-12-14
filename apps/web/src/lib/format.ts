function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseIsoDate(isoString: string | null | undefined): Date | null {
  if (isoString === null || isoString === undefined || isoString.length === 0) {
    return null;
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}

export function formatUtcTimestamp(isoString: string | null | undefined): string {
  const date = parseIsoDate(isoString);
  if (date === null) {
    return "--";
  }

  const yyyy = date.getUTCFullYear();
  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const min = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  return `${String(yyyy)}-${mm}-${dd} ${hh}:${min}:${ss} UTC`;
}

export function formatUtcShort(isoString: string | null | undefined): string {
  const date = parseIsoDate(isoString);
  if (date === null) {
    return "--";
  }

  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const min = pad2(date.getUTCMinutes());
  return `${mm}-${dd} ${hh}:${min}`;
}

export function formatUtcTimeOnly(isoString: string | null | undefined): string {
  const date = parseIsoDate(isoString);
  if (date === null) {
    return "--";
  }

  const hh = pad2(date.getUTCHours());
  const min = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  return `${hh}:${min}:${ss}`;
}

export function formatLatencyMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${String(Math.round(value))} ms`;
}

export function formatLatencyNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return String(Math.round(value));
}

export function formatUptimePercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${value.toFixed(2)}%`;
}

export function formatDurationBetween(
  startedAtIso: string,
  resolvedAtIso: string | null,
): string {
  const start = parseIsoDate(startedAtIso);
  const end = parseIsoDate(resolvedAtIso);
  if (start === null || end === null) {
    return resolvedAtIso === null ? "ACTIVE" : "--";
  }

  const diffSeconds = Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000));
  if (diffSeconds < 60) {
    return `${String(diffSeconds)}s`;
  }
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) {
    const remSec = diffSeconds % 60;
    return remSec > 0 ? `${String(minutes)}m ${String(remSec)}s` : `${String(minutes)}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `${String(hours)}h ${String(remMin)}m` : `${String(hours)}h`;
}
