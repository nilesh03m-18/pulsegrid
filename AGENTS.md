# PulseGrid Engineering Charter (`AGENTS.md`)

This document defines the mandatory architecture, engineering, security, testing, and UI design rules for **PulseGrid** (Distributed Uptime & API Telemetry Monitor). Every human engineer and AI agent working in this repository MUST follow these rules without exception.

---

## 1. Monorepo Architecture (`pnpm` Workspaces)

PulseGrid is a strict `pnpm` workspace monorepo with clean separation of concerns:

| Workspace | Package Name | Stack | Responsibility |
| --- | --- | --- | --- |
| `apps/web` | `@pulsegrid/web` | Next.js 16.5 App Router + Tailwind CSS v4 | Read/command telemetry UI. Never connects directly to PostgreSQL/TimescaleDB or Redis. |
| `apps/api` | `@pulsegrid/api` | Fastify v5 + TypeScript | HTTP control plane, auth, request validation, TimescaleDB reads/writes, and BullMQ job enqueueing. |
| `apps/worker` | `@pulsegrid/worker` | BullMQ + TypeScript | Isolated background workers for scheduled HTTP probing, latency measurement, incident evaluation, and alert dispatch. |
| `packages/shared` | `@pulsegrid/shared` | TypeScript + Zod | Single source of truth for Zod schemas, BullMQ job payload contracts, domain status enums, and the SSRF validator. |
| `packages/db` | `@pulsegrid/db` | Drizzle ORM + `pg` + TimescaleDB | PostgreSQL 18 / TimescaleDB schemas, SQL migrations, typed client factories, and telemetry query helpers. Consumed by `apps/api` and `apps/worker` only. |

### Dependency & Import Rules
- Always link internal workspaces with the `"workspace:*"` protocol.
- Cross-app imports (`apps/api` importing from `apps/web` or `apps/worker`) are forbidden. Shared contracts MUST live in `packages/shared`.
- `apps/web` MUST NEVER import `@pulsegrid/db` or connect directly to PostgreSQL/TimescaleDB or Redis.
- Never duplicate validation schemas or queue payload types across apps; import them from `@pulsegrid/shared`.

---

## 2. Strict TypeScript Rules

- **Strict mode everywhere**: All workspaces extend `tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `exactOptionalPropertyTypes: true`, and `verbatimModuleSyntax: true`.
- **Zero `any`**: Explicit `any` is strictly prohibited and mechanically enforced via ESLint (`@typescript-eslint/no-explicit-any: "error"`). Do NOT suppress with `eslint-disable` comments.
- **Untrusted boundaries**: Treat all HTTP inputs, queue payloads, environment variables, and external probe responses as `unknown` and parse them with Zod schemas before use.
- **Explicit public APIs**: Exported functions, classes, and service factories MUST declare explicit parameter and return types.

---

## 3. Testing & Verification Gate (Mandatory)

- **No untested features**: Every new feature, schema, route, worker processor, validator, or bug fix MUST include unit and/or integration tests (Vitest).
- **Mandatory completion gate**: Before any task is marked complete, you MUST run and pass:
  ```bash
  pnpm typecheck && pnpm test
  ```
- Also run `pnpm lint` whenever adding or modifying TypeScript/TSX files, and `pnpm build` when altering package exports, configs, or Next.js routes.
- Never skip, comment out, or weaken existing tests to force a green run.
- Unit tests MUST run cleanly offline without requiring live external network calls.

---

## 4. Design System Rule (Industrial Minimalist Telemetry)

PulseGrid's UI follows an **industrial minimalist telemetry aesthetic** inspired by high-density mission-control instruments:

- **Surfaces**: High-contrast zinc/slate dark surfaces (`zinc-950` primary canvas, `zinc-900` elevated cards/panels, `zinc-800` crisp 1px borders). High contrast legibility at a glance.
- **Status Signals**: Use semantic signal colors strictly for telemetry state:
  - **Healthy / Operational**: Emerald (`emerald-400` / `emerald-500`)
  - **Degraded / Slow / Retrying**: Amber (`amber-400` / `amber-500`)
  - **Down / Incident / Critical**: Red (`red-400` / `red-500`)
  - **Paused / Unknown**: Neutral Zinc (`zinc-400` / `zinc-500`)
- **Typography & Numeric Precision**:
  - ALL numeric telemetry (latency in `ms`, uptime percentages, HTTP status codes, timestamps, probe counts, p50/p95/p99 percentiles) MUST use monospace tabular numerals (`font-mono tabular-nums`) so columns never jitter on live updates.
  - Keep layouts compact, structured, and scannable with hairline dividers and clear typographic hierarchy.
- **Strictly Forbidden**:
  - NO generic neon purple/pink/cyan gradients or glowing aura backgrounds.
  - NO boilerplate SaaS marketing hero cards, oversized fluff illustrations, or gratuitous glassmorphism.

---

## 5. Security & Infrastructure Invariants

- **SSRF Defense-in-Depth**: Every user-supplied probe target URL MUST pass the shared SSRF validator (`@pulsegrid/shared`) at both API ingestion time and worker DNS-resolution/probe execution time (blocking loopback, RFC 1918 private networks, link-local/cloud metadata `169.254.169.254`, and non-HTTP(S) schemes).
- **Redis / BullMQ Reliability**: Redis MUST always run with `--appendonly yes --maxmemory-policy noeviction` so BullMQ never silently evicts active jobs or lock keys.
- **TimescaleDB Discipline**: Time-series probe telemetry belongs in TimescaleDB hypertables on PostgreSQL 18 (`timescale/timescaledb:latest-pg18`). Use parameterized queries exclusively; never interpolate user input into SQL.
- **Secret Hygiene**: Never commit `.env` files, credentials, tokens, or private keys. Document every new environment variable in `.env.example`.
