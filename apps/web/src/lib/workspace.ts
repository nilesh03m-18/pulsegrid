import {
  QUEUE_NAMES,
  parseHealthResponse,
  type HealthResponse,
} from "@pulsegrid/shared";

export interface WebWorkspaceStatus extends HealthResponse {
  readonly probeQueue: string;
}

export function getWebWorkspaceStatus(): WebWorkspaceStatus {
  const health = parseHealthResponse({ status: "ok", service: "web" });

  return {
    ...health,
    probeQueue: QUEUE_NAMES.probe,
  };
}
