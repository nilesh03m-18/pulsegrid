export const DEFAULT_API_URL = "http://localhost:4000" as const;

export const DEMO_CREDENTIALS = {
  email: "demo@pulsegrid.dev",
  password: "pulsegrid-demo-password",
} as const;

export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_API_URL;
  }
  return raw.replace(/\/+$/, "");
}
