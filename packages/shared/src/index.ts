import { z } from "zod";

export const PULSEGRID_SERVICE_NAMES = ["web", "api", "worker"] as const;
export type PulseGridServiceName = (typeof PULSEGRID_SERVICE_NAMES)[number];

export const QUEUE_NAMES = {
  probe: "pulsegrid:probe",
  alert: "pulsegrid:alert",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.enum(PULSEGRID_SERVICE_NAMES),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export function parseHealthResponse(input: unknown): HealthResponse {
  return healthResponseSchema.parse(input);
}
