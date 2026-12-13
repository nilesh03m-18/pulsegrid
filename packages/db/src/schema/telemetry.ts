import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { monitors } from "./relational.js";

export const telemetryChecks = pgTable(
  "telemetry_checks",
  {
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    region: text("region").notNull(),
    statusCode: integer("status_code"),
    isUp: boolean("is_up").notNull(),
    dnsMs: integer("dns_ms"),
    tcpMs: integer("tcp_ms"),
    tlsMs: integer("tls_ms"),
    ttfbMs: integer("ttfb_ms"),
    totalMs: integer("total_ms").notNull(),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
  },
  (table) => [
    index("telemetry_checks_monitor_checked_at_idx").on(
      table.monitorId,
      table.checkedAt.desc(),
    ),
    index("telemetry_checks_monitor_region_checked_at_idx").on(
      table.monitorId,
      table.region,
      table.checkedAt.desc(),
    ),
  ],
);

export type TelemetryCheck = typeof telemetryChecks.$inferSelect;
export type NewTelemetryCheck = typeof telemetryChecks.$inferInsert;
