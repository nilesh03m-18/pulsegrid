"use client";

import {
  MONITOR_HTTP_METHODS,
  MONITOR_REGIONS,
  type AlertChannelResponse,
  type CreateMonitorBody,
  type MonitorHttpMethod,
  type MonitorRegion,
  type MonitorResponse,
  type UpdateMonitorBody,
} from "@pulsegrid/shared";
import { AlertTriangle, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  createMonitor,
  getErrorMessage,
  updateMonitor,
} from "../../lib/api-client";

interface HeaderDraft {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

export interface MonitorDrawerProps {
  readonly open: boolean;
  readonly mode: "create" | "edit";
  readonly initialMonitor: MonitorResponse | null;
  readonly alertChannels: readonly AlertChannelResponse[];
  readonly onClose: () => void;
  readonly onSaved: (monitor: MonitorResponse, mode: "create" | "edit") => void;
}

function buildInitialHeaders(
  headersJson: Readonly<Record<string, string>> | undefined,
): HeaderDraft[] {
  if (headersJson === undefined) {
    return [];
  }
  return Object.entries(headersJson).map(([key, value], idx) => ({
    id: `hdr-${String(idx)}-${key}`,
    key,
    value,
  }));
}

export function MonitorDrawer({
  open,
  mode,
  initialMonitor,
  alertChannels,
  onClose,
  onSaved,
}: MonitorDrawerProps): ReactNode {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState<MonitorHttpMethod>("GET");
  const [expectedStatus, setExpectedStatus] = useState("200");
  const [intervalSeconds, setIntervalSeconds] = useState("60");
  const [timeoutMs, setTimeoutMs] = useState("10000");
  const [failureThreshold, setFailureThreshold] = useState("3");
  const [regions, setRegions] = useState<MonitorRegion[]>([
    "ap-south-1",
    "us-east-1",
    "eu-central-1",
  ]);
  const [isPublic, setIsPublic] = useState(false);
  const [slug, setSlug] = useState("");
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [headers, setHeaders] = useState<HeaderDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    setErrorCode(null);
    setErrorMessage(null);

    if (mode === "edit" && initialMonitor !== null) {
      setName(initialMonitor.name);
      setUrl(initialMonitor.url);
      setMethod(initialMonitor.method);
      setExpectedStatus(String(initialMonitor.expectedStatus));
      setIntervalSeconds(String(initialMonitor.intervalSeconds));
      setTimeoutMs(String(initialMonitor.timeoutMs));
      setFailureThreshold(String(initialMonitor.failureThreshold));
      setRegions(
        initialMonitor.regions.length > 0
          ? [...initialMonitor.regions]
          : ["ap-south-1"],
      );
      setIsPublic(initialMonitor.isPublic);
      setSlug(initialMonitor.slug);
      setSelectedChannels([...initialMonitor.alertChannelIds]);
      setHeaders(buildInitialHeaders(initialMonitor.headersJson));
    } else {
      setName("");
      setUrl("");
      setMethod("GET");
      setExpectedStatus("200");
      setIntervalSeconds("60");
      setTimeoutMs("10000");
      setFailureThreshold("3");
      setRegions(["ap-south-1", "us-east-1", "eu-central-1"]);
      setIsPublic(false);
      setSlug("");
      setSelectedChannels([]);
      setHeaders([]);
    }
  }, [open, mode, initialMonitor]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const toggleRegion = (region: MonitorRegion): void => {
    setRegions((prev) => {
      if (prev.includes(region)) {
        if (prev.length <= 1) {
          return prev;
        }
        return prev.filter((item) => item !== region);
      }
      return [...prev, region];
    });
  };

  const toggleChannel = (channelId: string): void => {
    setSelectedChannels((prev) =>
      prev.includes(channelId)
        ? prev.filter((id) => id !== channelId)
        : [...prev, channelId],
    );
  };

  const addHeaderRow = (): void => {
    setHeaders((prev) => [
      ...prev,
      { id: `hdr-${String(Date.now())}-${String(prev.length)}`, key: "", value: "" },
    ]);
  };

  const updateHeaderRow = (
    id: string,
    field: "key" | "value",
    nextVal: string,
  ): void => {
    setHeaders((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: nextVal } : row)),
    );
  };

  const removeHeaderRow = (id: string): void => {
    setHeaders((prev) => prev.filter((row) => row.id !== id));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setErrorCode(null);
    setErrorMessage(null);

    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (trimmedName.length === 0) {
      setErrorCode("VALIDATION_ERROR");
      setErrorMessage("Monitor name is required.");
      return;
    }
    if (trimmedUrl.length === 0) {
      setErrorCode("VALIDATION_ERROR");
      setErrorMessage("Target URL is required.");
      return;
    }

    const parsedExpectedStatus = Number.parseInt(expectedStatus, 10);
    const parsedInterval = Number.parseInt(intervalSeconds, 10);
    const parsedTimeout = Number.parseInt(timeoutMs, 10);
    const parsedThreshold = Number.parseInt(failureThreshold, 10);

    if (
      Number.isNaN(parsedExpectedStatus) ||
      Number.isNaN(parsedInterval) ||
      Number.isNaN(parsedTimeout) ||
      Number.isNaN(parsedThreshold)
    ) {
      setErrorCode("VALIDATION_ERROR");
      setErrorMessage("Numeric timing and threshold fields must be valid integers.");
      return;
    }

    const headersJson: Record<string, string> = {};
    for (const row of headers) {
      const k = row.key.trim();
      if (k.length > 0) {
        headersJson[k] = row.value;
      }
    }

    const trimmedSlug = slug.trim().toLowerCase();

    setSubmitting(true);
    try {
      if (mode === "create") {
        const payload: CreateMonitorBody = {
          name: trimmedName,
          url: trimmedUrl,
          method,
          headersJson,
          expectedStatus: parsedExpectedStatus,
          intervalSeconds: parsedInterval,
          timeoutMs: parsedTimeout,
          regions,
          failureThreshold: parsedThreshold,
          isPaused: false,
          isPublic,
          alertChannelIds: selectedChannels,
          ...(trimmedSlug.length > 0 ? { slug: trimmedSlug } : {}),
        };
        const created = await createMonitor(payload);
        onSaved(created, "create");
        onClose();
      } else if (initialMonitor !== null) {
        const payload: UpdateMonitorBody = {
          name: trimmedName,
          url: trimmedUrl,
          method,
          headersJson,
          expectedStatus: parsedExpectedStatus,
          intervalSeconds: parsedInterval,
          timeoutMs: parsedTimeout,
          regions,
          failureThreshold: parsedThreshold,
          isPublic,
          alertChannelIds: selectedChannels,
          ...(trimmedSlug.length > 0 ? { slug: trimmedSlug } : {}),
        };
        const updated = await updateMonitor(initialMonitor.id, payload);
        onSaved(updated, "edit");
        onClose();
      }
    } catch (error) {
      const parsed = getErrorMessage(error);
      setErrorCode(parsed.code);
      setErrorMessage(parsed.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-labelledby="monitor-drawer-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-[#232830] bg-[#121519]">
        <div className="flex items-center justify-between border-b border-[#232830] px-5 py-4">
          <div>
            <p className="text-[10px] font-medium tracking-widest text-[#FF5500] uppercase">
              {mode === "create"
                ? "PROVISION PROBE TARGET"
                : "MODIFY PROBE CONFIG"}
            </p>
            <h2
              id="monitor-drawer-title"
              className="mt-0.5 text-sm font-semibold tracking-wider text-zinc-100 uppercase"
            >
              {mode === "create"
                ? "NEW TELEMETRY MONITOR"
                : initialMonitor?.name ?? "EDIT MONITOR"}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close monitor drawer"
            className="rounded-[2px] border border-[#232830] bg-[#171B21] p-1.5 text-zinc-400 hover:border-zinc-500 hover:text-zinc-100"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          noValidate
          className="flex flex-1 flex-col overflow-y-auto p-5"
        >
          <div className="space-y-4">
            {errorMessage !== null ? (
              <div
                role="alert"
                data-testid="monitor-form-error"
                className="flex items-start gap-2.5 rounded-[2px] border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#EF4444]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                <div className="min-w-0">
                  <div className="font-mono text-[10px] font-semibold tracking-wider uppercase">
                    {errorCode ?? "REQUEST_REJECTED"}
                  </div>
                  <p className="mt-0.5 break-words text-zinc-200">{errorMessage}</p>
                </div>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="monitor-name"
                className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
              >
                MONITOR NAME
              </label>
              <input
                id="monitor-name"
                name="name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Payments Core Gateway"
                className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="monitor-url"
                className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
              >
                TARGET URL (HTTP / HTTPS)
              </label>
              <input
                id="monitor-url"
                name="url"
                type="text"
                inputMode="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://api.example.com/health"
                className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
              />
              <p className="mt-1 font-mono text-[10px] text-zinc-500">
                Validated against the backend SSRF guard at ingestion &amp; probe runtime.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label
                  htmlFor="monitor-method"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  METHOD
                </label>
                <select
                  id="monitor-method"
                  value={method}
                  onChange={(event) =>
                    setMethod(event.target.value as MonitorHttpMethod)
                  }
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-[#FF5500] focus:outline-none"
                >
                  {MONITOR_HTTP_METHODS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="monitor-expected-status"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  EXPECT HTTP
                </label>
                <input
                  id="monitor-expected-status"
                  type="number"
                  min={100}
                  max={599}
                  value={expectedStatus}
                  onChange={(event) => setExpectedStatus(event.target.value)}
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-[#FF5500] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="monitor-interval"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  INTERVAL (S)
                </label>
                <input
                  id="monitor-interval"
                  type="number"
                  min={10}
                  max={86400}
                  value={intervalSeconds}
                  onChange={(event) => setIntervalSeconds(event.target.value)}
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-[#FF5500] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="monitor-timeout"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  TIMEOUT (MS)
                </label>
                <input
                  id="monitor-timeout"
                  type="number"
                  min={500}
                  max={60000}
                  value={timeoutMs}
                  onChange={(event) => setTimeoutMs(event.target.value)}
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-[#FF5500] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  PROBE REGIONS
                </span>
                <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                  {regions.length} SELECTED
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {MONITOR_REGIONS.map((region) => {
                  const active = regions.includes(region);
                  return (
                    <button
                      key={region}
                      type="button"
                      onClick={() => toggleRegion(region)}
                      aria-pressed={active}
                      className={`flex items-center justify-center gap-1.5 rounded-[2px] border px-2 py-2 font-mono text-[11px] transition-colors active:translate-y-px ${
                        active
                          ? "border-[#FF5500] bg-[#FF5500]/15 text-zinc-100"
                          : "border-[#232830] bg-[#0B0D0F] text-zinc-500 hover:border-zinc-600 hover:text-zinc-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          active ? "bg-[#FF5500]" : "bg-zinc-600"
                        }`}
                      />
                      <span>{region}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="monitor-threshold"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  FAILURE THRESHOLD
                </label>
                <input
                  id="monitor-threshold"
                  type="number"
                  min={1}
                  max={20}
                  value={failureThreshold}
                  onChange={(event) => setFailureThreshold(event.target.value)}
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-[#FF5500] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="monitor-slug"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  PUBLIC SLUG (OPTIONAL)
                </label>
                <input
                  id="monitor-slug"
                  type="text"
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  placeholder="auto-generated-from-name"
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-[2px] border border-[#232830] bg-[#171B21] p-3">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-medium tracking-wider text-zinc-200 uppercase">
                    PUBLISH PUBLIC STATUS PAGE
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                    Exposes /status/{slug.trim() || "slug"} without auth (zero headers or secrets).
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(event) => setIsPublic(event.target.checked)}
                  className="h-4 w-4 accent-[#FF5500]"
                />
              </label>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  CUSTOM REQUEST HEADERS
                </span>
                <button
                  type="button"
                  onClick={addHeaderRow}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-0.5 font-mono text-[10px] text-zinc-300 uppercase hover:border-zinc-500"
                >
                  <Plus className="h-3 w-3" />
                  ADD HEADER
                </button>
              </div>
              {headers.length > 0 ? (
                <div className="mt-2 space-y-2">
                  {headers.map((row) => (
                    <div key={row.id} className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Header-Name"
                        value={row.key}
                        onChange={(event) =>
                          updateHeaderRow(row.id, "key", event.target.value)
                        }
                        className="w-2/5 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Value"
                        value={row.value}
                        onChange={(event) =>
                          updateHeaderRow(row.id, "value", event.target.value)
                        }
                        className="w-3/5 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeHeaderRow(row.id)}
                        aria-label="Remove header row"
                        className="rounded-[2px] border border-[#232830] bg-[#171B21] p-1.5 text-zinc-500 hover:border-[#EF4444]/50 hover:text-[#EF4444]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {alertChannels.length > 0 ? (
              <div>
                <span className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  ATTACHED ALERT CHANNELS
                </span>
                <div className="mt-1.5 space-y-1.5">
                  {alertChannels.map((channel) => {
                    const checked = selectedChannels.includes(channel.id);
                    return (
                      <label
                        key={channel.id}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleChannel(channel.id)}
                            className="h-3.5 w-3.5 accent-[#FF5500]"
                          />
                          <span className="rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                            {channel.type}
                          </span>
                          <span className="truncate font-mono text-[11px] text-zinc-400">
                            {channel.targetUrl}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-6 flex items-center justify-end gap-2 border-t border-[#232830] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[2px] border border-[#232830] bg-[#171B21] px-3.5 py-2 text-[11px] font-medium tracking-widest text-zinc-300 uppercase hover:border-zinc-500 active:translate-y-px"
            >
              CANCEL
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-[2px] border border-[#FF5500] bg-[#FF5500] px-4 py-2 text-[11px] font-semibold tracking-widest text-[#0B0D0F] uppercase transition-colors hover:bg-[#FF6A1F] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting
                ? "SAVING..."
                : mode === "create"
                  ? "DEPLOY MONITOR"
                  : "SAVE CHANGES"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
