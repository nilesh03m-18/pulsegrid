import {
  ALERT_CHANNEL_TYPES,
  INCIDENT_STATUSES,
  type MonitorHttpMethod,
} from "@pulsegrid/shared";
import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const incidentStatusEnum = pgEnum("incident_status", INCIDENT_STATUSES);

export const alertChannelTypeEnum = pgEnum(
  "alert_channel_type",
  ALERT_CHANNEL_TYPES,
);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    method: text("method").$type<MonitorHttpMethod>().notNull().default("GET"),
    headersJson: jsonb("headers_json")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    expectedStatus: integer("expected_status").notNull().default(200),
    intervalSeconds: integer("interval_seconds").notNull().default(60),
    timeoutMs: integer("timeout_ms").notNull().default(10_000),
    regions: text("regions").array().notNull(),
    failureThreshold: integer("failure_threshold").notNull().default(3),
    isPaused: boolean("is_paused").notNull().default(false),
    slug: text("slug").notNull().unique(),
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("monitors_user_id_idx").on(table.userId),
    index("monitors_is_paused_idx").on(table.isPaused),
  ],
);

export const incidents = pgTable(
  "incidents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    status: incidentStatusEnum("status").notNull().default("OPEN"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    causeSummary: text("cause_summary").notNull(),
    affectedRegions: text("affected_regions").array().notNull(),
  },
  (table) => [
    index("incidents_monitor_status_idx").on(table.monitorId, table.status),
    index("incidents_monitor_started_at_idx").on(
      table.monitorId,
      table.startedAt.desc(),
    ),
  ],
);

export const alertChannels = pgTable(
  "alert_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: alertChannelTypeEnum("type").notNull(),
    targetUrl: text("target_url").notNull(),
    secret: text("secret"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("alert_channels_user_id_idx").on(table.userId)],
);

export const monitorAlerts = pgTable(
  "monitor_alerts",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    alertChannelId: uuid("alert_channel_id")
      .notNull()
      .references(() => alertChannels.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({
      name: "monitor_alerts_pk",
      columns: [table.monitorId, table.alertChannelId],
    }),
    index("monitor_alerts_alert_channel_id_idx").on(table.alertChannelId),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  monitors: many(monitors),
  alertChannels: many(alertChannels),
}));

export const monitorsRelations = relations(monitors, ({ one, many }) => ({
  user: one(users, {
    fields: [monitors.userId],
    references: [users.id],
  }),
  incidents: many(incidents),
  monitorAlerts: many(monitorAlerts),
}));

export const incidentsRelations = relations(incidents, ({ one }) => ({
  monitor: one(monitors, {
    fields: [incidents.monitorId],
    references: [monitors.id],
  }),
}));

export const alertChannelsRelations = relations(
  alertChannels,
  ({ one, many }) => ({
    user: one(users, {
      fields: [alertChannels.userId],
      references: [users.id],
    }),
    monitorAlerts: many(monitorAlerts),
  }),
);

export const monitorAlertsRelations = relations(monitorAlerts, ({ one }) => ({
  monitor: one(monitors, {
    fields: [monitorAlerts.monitorId],
    references: [monitors.id],
  }),
  alertChannel: one(alertChannels, {
    fields: [monitorAlerts.alertChannelId],
    references: [alertChannels.id],
  }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Monitor = typeof monitors.$inferSelect;
export type NewMonitor = typeof monitors.$inferInsert;

export type Incident = typeof incidents.$inferSelect;
export type NewIncident = typeof incidents.$inferInsert;

export type AlertChannel = typeof alertChannels.$inferSelect;
export type NewAlertChannel = typeof alertChannels.$inferInsert;

export type MonitorAlert = typeof monitorAlerts.$inferSelect;
export type NewMonitorAlert = typeof monitorAlerts.$inferInsert;
