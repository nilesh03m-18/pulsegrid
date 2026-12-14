# PulseGrid — Distributed Uptime & API Telemetry Monitor

[![CI](https://github.com/nilesh03m-18/pulsegrid/actions/workflows/ci.yml/badge.svg)](https://github.com/nilesh03m-18/pulsegrid/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8_Strict-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16.5_App_Router-000000?logo=nextdotjs&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-v5_REST_%2B_SSE-000000?logo=fastify&logoColor=white)
![TimescaleDB](https://img.shields.io/badge/TimescaleDB-PostgreSQL_18-FDB515?logo=postgresql&logoColor=black)
![BullMQ](https://img.shields.io/badge/BullMQ-Redis_7_AOF-DC382D?logo=redis&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg)](./LICENSE)

PulseGrid is a multi-region synthetic HTTP telemetry, incident state-machine, and public status platform built as a strict TypeScript `pnpm` monorepo. It combines defense-in-depth SSRF protection, socket-level HTTP timing (`DNS` / `TCP` / `TLS` / `TTFB`), TimescaleDB hypertables and continuous aggregates, BullMQ regional Job Schedulers, and a multiplexed Redis-to-SSE real-time dashboard.

---

## Visual Preview

### Mission Control Overview (`/dashboard`)
Fleet KPIs (`24h` uptime, `P95` latency, active monitors, open incidents), live `SSE` stream badge, 28-check heartbeat strips, and percentile readouts:

![PulseGrid Overview Dashboard](./docs/screenshots/dashboard-overview.png)

### Monitor Telemetry & Waterfall Inspector (`/monitors/[id]`)
SVG time-series latency plot with `P50`/`P95`/`P99` percentile rails, `DNS` / `TCP` / `TLS` / `TTFB` timing waterfall, multi-region breakdown, and real-time check log:

![PulseGrid Monitor Telemetry](./docs/screenshots/monitor-telemetry.png)

### Public Status Page (`/status/[slug]`)
Unauthenticated status view backed by sanitized public telemetry, operational banner, 90-day daily uptime strip, and incident timeline:

![PulseGrid Public Status Page](./docs/screenshots/public-status.png)

---

## System Architecture

```mermaid
flowchart LR
  Web["apps/web<br/>Next.js 16.5 App Router<br/>Industrial UI + EventSource SSE"]
  API["apps/api<br/>Fastify v5 + Zod + OpenAPI<br/>Cookie JWT + SSRF Guard + SSE Hub"]
  Worker["apps/worker<br/>BullMQ Regional Workers<br/>ap-south-1 / us-east-1 / eu-central-1"]
  Shared["packages/shared<br/>Zod Contracts + SSRF Guard + Scrypt"]
  DBPkg["packages/db<br/>Drizzle ORM + TimescaleDB Queries"]
  TSDB[("TimescaleDB (PostgreSQL 18)<br/>telemetry_checks Hypertable<br/>telemetry_hourly_rollup + Relational Tables")]
  Redis[("Redis 7 (AOF + noeviction)<br/>BullMQ Region Queues & Schedulers<br/>Failure Counters + telemetry:live:* Pub/Sub")]
  Targets["Target HTTP(S) Endpoints"]
  Webhooks["Webhook / Discord / Slack<br/>HMAC-SHA256 Signed Alerts"]

  Web -->|"HTTP REST + Cookie Auth"| API
  API -->|"Multiplexed SSE (check, incident_transition)"| Web
  API -->|"Read/Write Relational & Telemetry"| DBPkg
  API -->|"upsertJobScheduler / removeJobScheduler"| Redis
  API -.->|"Shared Schemas & SSRF Guard"| Shared
  Worker -->|"Consume probe-REGION & alert-jobs"| Redis
  Worker -->|"Persist Checks & Advisory-Locked Incidents"| DBPkg
  Worker -.->|"SSRF DNS Pinning & Contracts"| Shared
  Worker -->|"Socket Timing Probe (HTTP/HTTPS)"| Targets
  Worker -->|"Signed Alert Delivery (Exponential Backoff)"| Webhooks
  Worker -->|"PUBLISH telemetry:live:monitorId"| Redis
  Redis -->|"Single PSUBSCRIBE telemetry:live:*"| API
  DBPkg --> TSDB
```

---

## Key Engineering Decisions & Tradeoffs

| Area | Design Choice & Tradeoff |
| --- | --- |
| **TimescaleDB Telemetry Layer** | Probe outcomes flow into a 1-day chunk hypertable (`telemetry_checks`) indexed on `(monitor_id, checked_at DESC)` and `(monitor_id, region, checked_at DESC)` with a 30-day retention policy (`add_retention_policy`). Hourly rollups use a continuously refreshed materialized view (`telemetry_hourly_rollup`, `1 hour` buckets, `15m` refresh), while exact **P50/P95/P99** latencies use PostgreSQL `PERCENTILE_CONT` over indexed windows—avoiding runtime reliance on `timescaledb_toolkit`. |
| **BullMQ Distributed Scheduling** | Uses BullMQ's modern **Job Schedulers API** (`upsertJobScheduler`, `getJobSchedulers`, `removeJobScheduler`) rather than deprecated repeatable jobs so API mutations immediately sync regional schedules (`probe-ap-south-1`, `probe-us-east-1`, `probe-eu-central-1`) with zero duplicate schedules on restart. Bounded `removeOnComplete`/`removeOnFail` retention keeps Redis bounded alongside `--appendonly yes --maxmemory-policy noeviction`. |
| **Defense-in-Depth SSRF Guard** | [`@pulsegrid/shared/ssrf`](./packages/shared/src/ssrf.ts) enforces `http:`/`https:` schemes, rejects embedded credentials, resolves all addresses via `dns.promises.lookup(..., { all: true })`, and blocks loopback (`127.0.0.0/8`, `::1`), RFC 1918 private networks, link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), unspecified addresses, and IPv4-mapped IPv6 bypasses (`::ffff:127.0.0.1`). Enforced at both API ingestion (monitors and alert webhooks) and worker probe execution with IP pinning across up to 3 validated redirect hops. |
| **O(1) Redis-to-SSE Fan-Out** | Each `apps/api` instance maintains **one shared Redis subscriber** (`PSUBSCRIBE telemetry:live:*`) inside [`SseHub`](./apps/api/src/lib/sse-hub.ts) instead of opening a Redis connection per browser tab. Events fan out in memory strictly to verified monitor owners (`userId === request.user.sub`), emitting `: keep-alive` comments every `15s` and detaching listeners on socket close. |
| **Incident Debounce & Signed Alerts** | Transient single-check blips do not page operators: consecutive failures are tracked in Redis (`monitor:failures:<monitorId>`), and PostgreSQL advisory-locked transitions (`UP -> DOWN`) open a row in `incidents` only when failures reach `monitor.failureThreshold`. Recovery resets the counter and auto-resolves the incident. Only state transitions (`OPEN`, `RESOLVED`) enqueue jobs on `alert-jobs`, dispatched to `WEBHOOK`, `DISCORD`, and `SLACK` targets with 5-attempt exponential backoff and an HMAC-SHA256 `X-PulseGrid-Signature` header. |

---

## Monorepo Layout

```text
pulsegrid/
├── .github/workflows/ci.yml   # Parallel quality, TimescaleDB+Redis integration test, and build jobs
├── apps/
│   ├── web/                   # @pulsegrid/web — Next.js 16.5 App Router + Tailwind CSS v4 telemetry UI
│   ├── api/                   # @pulsegrid/api — Fastify v5 REST control plane, Swagger /docs, SSE hub
│   └── worker/                # @pulsegrid/worker — Regional BullMQ probe workers, socket timer & alerter
├── packages/
│   ├── shared/                # @pulsegrid/shared — Zod contracts, BullMQ queue helpers, SSRF guard, scrypt
│   └── db/                    # @pulsegrid/db — Drizzle ORM schemas, TimescaleDB SQL migrations & seed
├── docs/screenshots/          # Captured desktop UI screenshots embedded in README
├── AGENTS.md                  # Strict engineering, security, verification, and UI charter
└── docker-compose.yml         # TimescaleDB (PG 18) + Redis 7 (AOF/noeviction) + worker profiles
```

---

## API Highlights & OpenAPI (`/docs`)

Interactive OpenAPI 3.1 documentation and Swagger UI are served at **`GET /docs`** when `apps/api` is running. All `/api/*` routes (except auth, health, and public status) require an HTTP-only JWT cookie (`pulsegrid_token`) and enforce strict tenant scoping (`userId = request.user.sub`).

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Live PostgreSQL + Redis readiness check |
| `POST /api/auth/register` · `login` · `logout` · `GET /me` | Public / Cookie | Scrypt auth with HTTP-only `SameSite=Lax` JWT cookies |
| `GET / POST /api/monitors` · `GET / PATCH / DELETE /api/monitors/:id` | Cookie | Tenant-scoped monitor CRUD with SSRF validation & instant BullMQ sync |
| `GET /api/monitors/:id/telemetry?range=1h\|24h\|7d\|30d` | Cookie | Uptime %, `P50`/`P95`/`P99`, time buckets, timing waterfall, regional split, latest 50 checks |
| `GET /api/monitors/:id/incidents` · `POST /api/incidents/:id/acknowledge` | Cookie | Incident timeline inspection and operator acknowledgement |
| `GET / POST / DELETE /api/alerts` · `POST /api/alerts/:id/test` | Cookie | SSRF-checked `WEBHOOK` / `DISCORD` / `SLACK` alert channels + HMAC test dispatch |
| `GET /api/public/status/:slug` | Public | Sanitized status summary, 90-day daily uptime buckets, and public incidents |
| `GET /api/stream` | Cookie | Real-time SSE stream (`check`, `incident_transition`) with `15s` keep-alive |

---

## Local Quickstart

### Prerequisites
- **Node.js** `>= 22.0.0`
- **pnpm** `12.29.0` (`corepack enable` or standalone `pnpm`)
- **Docker** (with Docker Compose v2)

### 1. Configure Environment & Start Infrastructure

```bash
cp .env.example .env
docker compose up -d timescaledb redis
```

### 2. Install, Migrate & Seed Demo Telemetry

```bash
pnpm install
pnpm db:migrate
pnpm db:seed
```

The idempotent seed creates `demo@pulsegrid.dev` with 4 multi-region monitors across `ap-south-1`, `us-east-1`, and `eu-central-1`, 48 hours of synthetic latency waterfalls, and 2 sample incidents (`1` resolved, `1` open).

### 3. Run API, Regional Worker(s) & Dashboard

Run each process in its own terminal (or run `pnpm dev` from the repository root):

```bash
# Terminal 1 — Fastify API & OpenAPI docs (:4000)
pnpm --filter @pulsegrid/api dev

# Terminal 2 — BullMQ Regional Probe & Alert Worker
pnpm --filter @pulsegrid/worker dev:ap-south
# Optional additional regions:
# pnpm --filter @pulsegrid/worker dev:us-east
# pnpm --filter @pulsegrid/worker dev:eu-central

# Terminal 3 — Next.js Telemetry Dashboard (:3000)
pnpm --filter @pulsegrid/web dev
```

Or boot containerized regional workers via Docker Compose profiles:

```bash
docker compose --profile workers up -d
```

### 4. Explore the Live System
- **Dashboard**: `http://localhost:3000/login` — click **One-Click Demo Access** or sign in with:
  - Email: `demo@pulsegrid.dev`
  - Password: `pulsegrid-demo-password`
- **Public Status Page** (unauthenticated): `http://localhost:3000/status/github-api`
- **Swagger / OpenAPI UI**: `http://localhost:4000/docs`

### 5. Verification Gates

All workspaces enforce strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, zero `any`), ESLint, Vitest unit/integration suites (against Docker TimescaleDB & Redis), and production builds:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

---

## License

Released under the [MIT License](./LICENSE).
