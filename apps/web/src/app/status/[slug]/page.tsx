import type { ReactNode } from "react";
import { PublicStatusView } from "../../../components/status/public-status-view";

interface PublicStatusPageProps {
  readonly params: Promise<{
    readonly slug: string;
  }>;
}

export default async function PublicStatusPage({
  params,
}: PublicStatusPageProps): Promise<ReactNode> {
  const { slug } = await params;
  return <PublicStatusView slug={slug} />;
}
