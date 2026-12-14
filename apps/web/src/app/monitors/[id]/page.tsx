import type { ReactNode } from "react";
import { MonitorDetailView } from "../../../components/telemetry/monitor-detail-view";

interface MonitorDetailPageProps {
  readonly params: Promise<{
    readonly id: string;
  }>;
}

export default async function MonitorDetailPage({
  params,
}: MonitorDetailPageProps): Promise<ReactNode> {
  const { id } = await params;
  return <MonitorDetailView monitorId={id} />;
}
