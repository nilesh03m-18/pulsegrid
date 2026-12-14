"use client";

import {
  ALERT_CHANNEL_TYPES,
  type AlertChannelResponse,
  type AlertChannelType,
  type CreateAlertChannelBody,
} from "@pulsegrid/shared";
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Send,
  Shield,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  createAlertChannel,
  deleteAlertChannel,
  getErrorMessage,
  listAlertChannels,
  sendTestAlertChannel,
} from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import { formatUtcTimestamp } from "../../lib/format";
import { useTelemetryStream } from "../../lib/use-telemetry-stream";
import { ConsoleShell } from "../layout/console-shell";

interface TestResultState {
  readonly ok: boolean;
  readonly summary: string;
}

export function AlertsView(): ReactNode {
  const { status } = useAuth();

  const [channels, setChannels] = useState<AlertChannelResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [channelType, setChannelType] = useState<AlertChannelType>("WEBHOOK");
  const [targetUrl, setTargetUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [isEnabled, setIsEnabled] = useState(true);
  const [creating, setCreating] = useState(false);
  const [formErrorCode, setFormErrorCode] = useState<string | null>(null);
  const [formErrorMessage, setFormErrorMessage] = useState<string | null>(null);

  const [testingChannelId, setTestingChannelId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, TestResultState>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const { connectionState } = useTelemetryStream({
    enabled: status === "authenticated",
  });

  const fetchChannels = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await listAlertChannels(signal);
      if (signal?.aborted) {
        return;
      }
      setChannels(response.channels);
    } catch (error) {
      if (signal?.aborted) {
        return;
      }
      setLoadError(getErrorMessage(error).message);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (status !== "authenticated") {
      return;
    }
    const controller = new AbortController();
    void fetchChannels(controller.signal);
    return () => {
      controller.abort();
    };
  }, [status, fetchChannels]);

  const handleCreateChannel = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setFormErrorCode(null);
    setFormErrorMessage(null);

    const trimmedUrl = targetUrl.trim();
    if (trimmedUrl.length === 0) {
      setFormErrorCode("VALIDATION_ERROR");
      setFormErrorMessage("Target webhook URL is required.");
      return;
    }

    const trimmedSecret = secret.trim();
    if (trimmedSecret.length > 0 && trimmedSecret.length < 8) {
      setFormErrorCode("VALIDATION_ERROR");
      setFormErrorMessage(
        "HMAC signing secret must be at least 8 characters when provided.",
      );
      return;
    }

    const payload: CreateAlertChannelBody = {
      type: channelType,
      targetUrl: trimmedUrl,
      isEnabled,
      ...(trimmedSecret.length > 0 ? { secret: trimmedSecret } : {}),
    };

    setCreating(true);
    try {
      const created = await createAlertChannel(payload);
      setChannels((prev) => [created, ...prev]);
      setTargetUrl("");
      setSecret("");
    } catch (error) {
      const parsed = getErrorMessage(error);
      setFormErrorCode(parsed.code);
      setFormErrorMessage(parsed.message);
    } finally {
      setCreating(false);
    }
  };

  const handleSendTest = async (channelId: string): Promise<void> => {
    setTestingChannelId(channelId);
    try {
      const res = await sendTestAlertChannel(channelId);
      setTestResults((prev) => ({
        ...prev,
        [channelId]: {
          ok: true,
          summary: `DELIVERED · HTTP ${String(res.statusCode)} · ${String(res.durationMs)} ms · ${
            res.signed ? "HMAC-SHA256 SIGNED" : "UNSIGNED"
          }`,
        },
      }));
    } catch (error) {
      const parsed = getErrorMessage(error);
      setTestResults((prev) => ({
        ...prev,
        [channelId]: {
          ok: false,
          summary: `${parsed.code ?? "DELIVERY_FAILED"}: ${parsed.message}`,
        },
      }));
    } finally {
      setTestingChannelId(null);
    }
  };

  const handleDelete = async (channelId: string): Promise<void> => {
    setDeletingId(channelId);
    try {
      await deleteAlertChannel(channelId);
      setChannels((prev) => prev.filter((item) => item.id !== channelId));
      setConfirmDeleteId(null);
    } catch (error) {
      setLoadError(getErrorMessage(error).message);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <ConsoleShell sseState={connectionState}>
      <div className="space-y-5">
        <div>
          <p className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
            DISPATCH TELEMETRY // HMAC-SHA256 SIGNED
          </p>
          <h1 className="mt-0.5 text-base font-semibold tracking-wide text-zinc-100 uppercase">
            ALERT CHANNELS CONSOLE
          </h1>
        </div>

        {loadError !== null ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-[2px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Provision New Channel Form */}
          <section
            aria-label="Create Alert Channel"
            className="rounded-[4px] border border-[#232830] bg-[#121519] lg:col-span-1"
          >
            <div className="border-b border-[#232830] px-4 py-3">
              <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                REGISTER ALERT TARGET
              </span>
            </div>

            <form
              onSubmit={(event) => {
                void handleCreateChannel(event);
              }}
              noValidate
              className="space-y-4 p-4"
            >
              {formErrorMessage !== null ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[2px] border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#EF4444]"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] font-semibold uppercase">
                      {formErrorCode ?? "REQUEST_REJECTED"}
                    </div>
                    <p className="mt-0.5 break-words text-zinc-200">
                      {formErrorMessage}
                    </p>
                  </div>
                </div>
              ) : null}

              <div>
                <span className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  CHANNEL PROTOCOL
                </span>
                <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                  {ALERT_CHANNEL_TYPES.map((item) => {
                    const active = channelType === item;
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setChannelType(item)}
                        aria-pressed={active}
                        className={`rounded-[2px] border py-2 font-mono text-[10px] font-semibold uppercase transition-colors ${
                          active
                            ? "border-[#FF5500] bg-[#FF5500]/15 text-zinc-100"
                            : "border-[#232830] bg-[#0B0D0F] text-zinc-500 hover:text-zinc-200"
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="alert-target-url"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  WEBHOOK TARGET URL
                </label>
                <input
                  id="alert-target-url"
                  type="text"
                  inputMode="url"
                  value={targetUrl}
                  onChange={(event) => setTargetUrl(event.target.value)}
                  placeholder="https://hooks.example.com/pulsegrid"
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
                />
                <p className="mt-1 font-mono text-[10px] text-zinc-500">
                  Private IPs &amp; loopback targets are blocked by the SSRF guard.
                </p>
              </div>

              <div>
                <label
                  htmlFor="alert-secret"
                  className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
                >
                  HMAC SECRET (OPTIONAL)
                </label>
                <input
                  id="alert-secret"
                  type="password"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  placeholder="Auto-generated if left blank"
                  className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-[2px] border border-[#232830] bg-[#171B21] px-3 py-2.5">
                <span className="text-[10px] font-medium tracking-widest text-zinc-300 uppercase">
                  CHANNEL ENABLED
                </span>
                <input
                  type="checkbox"
                  checked={isEnabled}
                  onChange={(event) => setIsEnabled(event.target.checked)}
                  className="h-4 w-4 accent-[#FF5500]"
                />
              </label>

              <button
                type="submit"
                disabled={creating}
                className="flex w-full items-center justify-center gap-1.5 rounded-[2px] border border-[#FF5500] bg-[#FF5500] px-3 py-2 text-[11px] font-semibold tracking-widest text-[#0B0D0F] uppercase transition-colors hover:bg-[#FF6A1F] active:translate-y-px disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
                {creating ? "PROVISIONING..." : "ADD ALERT CHANNEL"}
              </button>
            </form>
          </section>

          {/* Configured Channels List */}
          <section
            aria-label="Configured Alert Channels"
            className="rounded-[4px] border border-[#232830] bg-[#121519] lg:col-span-2"
          >
            <div className="flex items-center justify-between border-b border-[#232830] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  CONFIGURED CHANNELS
                </span>
                <span className="rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 tabular-nums">
                  {channels.length}
                </span>
              </div>
              <span className="font-mono text-[10px] text-zinc-500 uppercase">
                X-PULSEGRID-SIGNATURE HEADER
              </span>
            </div>

            {loading && channels.length === 0 ? (
              <div className="p-6 font-mono text-xs text-zinc-400 uppercase">
                LOADING ALERT CHANNELS...
              </div>
            ) : channels.length === 0 ? (
              <div className="p-8 text-center font-mono text-xs text-zinc-500 uppercase">
                NO ALERT CHANNELS REGISTERED
              </div>
            ) : (
              <div className="divide-y divide-[#232830]">
                {channels.map((channel) => {
                  const testResult = testResults[channel.id];
                  const isTesting = testingChannelId === channel.id;
                  const isDeleting = deletingId === channel.id;
                  const isConfirming = confirmDeleteId === channel.id;

                  return (
                    <div key={channel.id} className="space-y-3 p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-[2px] border border-[#FF5500]/40 bg-[#FF5500]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FF5500] uppercase">
                              {channel.type}
                            </span>

                            <span
                              className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                                channel.isEnabled
                                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                  : "border-[#232830] bg-[#171B21] text-zinc-500"
                              }`}
                            >
                              {channel.isEnabled ? "ENABLED" : "DISABLED"}
                            </span>

                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                              <Shield className="h-2.5 w-2.5 text-[#10B981]" />
                              {channel.hasSecret ? "HMAC ARMED" : "UNSIGNED"}
                            </span>
                          </div>

                          <p className="break-all font-mono text-xs text-zinc-200">
                            {channel.targetUrl}
                          </p>
                          <p className="font-mono text-[10px] text-zinc-500 tabular-nums">
                            CREATED {formatUtcTimestamp(channel.createdAt)}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isTesting || isDeleting}
                            onClick={() => {
                              void handleSendTest(channel.id);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#171B21] px-3 py-1.5 text-[10px] font-semibold tracking-widest text-zinc-200 uppercase hover:border-[#FF5500] hover:text-[#FF5500] active:translate-y-px disabled:opacity-50"
                          >
                            <Send className="h-3 w-3" />
                            {isTesting ? "SENDING..." : "SEND TEST"}
                          </button>

                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => {
                                  void handleDelete(channel.id);
                                }}
                                className="rounded-[2px] border border-[#EF4444] bg-[#EF4444]/15 px-2.5 py-1.5 text-[10px] font-semibold tracking-widest text-[#EF4444] uppercase hover:bg-[#EF4444]/25"
                              >
                                CONFIRM
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-1.5 text-[10px] text-zinc-400 uppercase"
                              >
                                NO
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isDeleting}
                              aria-label={`Delete alert channel ${channel.targetUrl}`}
                              onClick={() => setConfirmDeleteId(channel.id)}
                              className="rounded-[2px] border border-[#232830] bg-[#171B21] p-1.5 text-zinc-400 hover:border-[#EF4444]/50 hover:text-[#EF4444]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {testResult !== undefined ? (
                        <div
                          role="status"
                          className={`flex items-center gap-2 rounded-[2px] border px-3 py-2 font-mono text-[11px] ${
                            testResult.ok
                              ? "border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]"
                              : "border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]"
                          }`}
                        >
                          {testResult.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="break-all">{testResult.summary}</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </ConsoleShell>
  );
}
