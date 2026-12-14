"use client";

import { MONITOR_REGIONS } from "@pulsegrid/shared";
import { Activity, Bell, LogOut, Radio } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "../../lib/auth-context";
import type { SseConnectionState } from "../../lib/use-telemetry-stream";
import { StatusLed } from "../ui/status-led";

export interface ConsoleShellProps {
  readonly children: ReactNode;
  readonly sseState?: SseConnectionState;
  readonly headerAction?: ReactNode;
  readonly activeRegions?: readonly string[];
}

export function ConsoleShell({
  children,
  sseState = "OFFLINE",
  headerAction,
  activeRegions = MONITOR_REGIONS,
}: ConsoleShellProps): ReactNode {
  const router = useRouter();
  const pathname = usePathname();
  const { status, user, ensureAuthenticated, signOut } = useAuth();

  useEffect(() => {
    void ensureAuthenticated();
  }, [ensureAuthenticated]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
    }
  }, [status, router]);

  const handleSignOut = async (): Promise<void> => {
    await signOut();
    router.replace("/login");
  };

  if (status === "idle" || status === "loading" || status === "unauthenticated") {
    return (
      <div className="instrument-grid flex min-h-screen flex-col items-center justify-center bg-[#0B0D0F] px-4">
        <div className="w-full max-w-sm rounded-[4px] border border-[#232830] bg-[#121519] p-5">
          <div className="flex items-center justify-between border-b border-[#232830] pb-3">
            <span className="font-mono text-xs font-semibold tracking-widest text-zinc-100 uppercase">
              PULSEGRID // CONSOLE
            </span>
            <span className="h-2 w-2 rounded-full bg-[#FF5500] animate-pulse" />
          </div>
          <p className="mt-4 font-mono text-xs text-zinc-400 uppercase tracking-wider">
            {status === "unauthenticated"
              ? "REDIRECTING TO OPERATOR LOGIN..."
              : "VERIFYING OPERATOR SESSION..."}
          </p>
        </div>
      </div>
    );
  }

  const isOverview =
    pathname === "/dashboard" || pathname.startsWith("/monitors/");
  const isAlerts = pathname.startsWith("/alerts");

  return (
    <div className="min-h-screen bg-[#0B0D0F] text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-[#232830] bg-[#121519]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 text-zinc-100 hover:text-white"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#FF5500]/50 bg-[#FF5500]/15 text-[#FF5500]">
                <Activity className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              <span className="text-xs font-semibold tracking-[0.2em] uppercase">
                PULSEGRID
              </span>
            </Link>

            <nav aria-label="Primary Console Navigation" className="flex items-center gap-1">
              <Link
                href="/dashboard"
                className={`rounded-[2px] border px-2.5 py-1 text-[11px] font-medium tracking-widest uppercase transition-colors ${
                  isOverview
                    ? "border-[#FF5500]/50 bg-[#171B21] text-zinc-100"
                    : "border-transparent text-zinc-400 hover:border-[#232830] hover:text-zinc-200"
                }`}
              >
                OVERVIEW
              </Link>
              <Link
                href="/alerts"
                className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium tracking-widest uppercase transition-colors ${
                  isAlerts
                    ? "border-[#FF5500]/50 bg-[#171B21] text-zinc-100"
                    : "border-transparent text-zinc-400 hover:border-[#232830] hover:text-zinc-200"
                }`}
              >
                <Bell className="h-3 w-3" strokeWidth={1.75} />
                ALERTS
              </Link>
            </nav>

            <div className="hidden items-center gap-2 border-l border-[#232830] pl-4 lg:flex">
              <Radio className="h-3 w-3 text-zinc-500" strokeWidth={1.75} />
              <span className="text-[10px] font-medium tracking-widest text-zinc-500 uppercase">
                REGIONS
              </span>
              <div className="flex items-center gap-1">
                {activeRegions.map((region) => (
                  <span
                    key={region}
                    className="rounded-[2px] border border-[#232830] bg-[#171B21] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 tabular-nums"
                  >
                    {region}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <StatusLed
              status={sseState}
              prefix="SSE:"
              pulse={sseState === "CONNECTED"}
              compact
            />

            {user !== null ? (
              <span className="hidden max-w-[180px] truncate rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-1 font-mono text-[11px] text-zinc-300 sm:inline-block">
                {user.email}
              </span>
            ) : null}

            <button
              type="button"
              aria-label="Sign out"
              onClick={() => {
                void handleSignOut();
              }}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#171B21] px-2.5 py-1 text-[11px] font-medium tracking-widest text-zinc-300 uppercase transition-colors hover:border-zinc-600 hover:text-white active:translate-y-px"
            >
              <LogOut className="h-3 w-3" strokeWidth={1.75} />
              <span className="hidden sm:inline">SIGN OUT</span>
            </button>

            {headerAction}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {children}
      </main>
    </div>
  );
}
