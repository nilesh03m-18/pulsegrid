import type { ReactNode } from "react";
import { getWebWorkspaceStatus } from "../lib/workspace";

export default function HomePage(): ReactNode {
  const status = getWebWorkspaceStatus();

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-12">
      <div className="border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <h1 className="text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            PulseGrid Telemetry Console
          </h1>
          <span className="inline-flex items-center gap-2 font-mono text-xs text-emerald-400 tabular-nums">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {status.status.toUpperCase()}
          </span>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-xs">
          <div>
            <dt className="text-zinc-500 uppercase">Service</dt>
            <dd className="mt-1 font-mono text-zinc-200">{status.service}</dd>
          </div>
          <div>
            <dt className="text-zinc-500 uppercase">Probe Queue</dt>
            <dd className="mt-1 font-mono text-zinc-200 tabular-nums">
              {status.probeQueue}
            </dd>
          </div>
        </dl>
      </div>
    </main>
  );
}
