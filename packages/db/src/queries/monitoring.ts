import type { AlertChannelType, MonitorHttpMethod } from "@pulsegrid/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { PulseGridDb } from "../client.js";
import {
  alertChannels,
  incidents,
  monitorAlerts,
  monitors,
  type AlertChannel,
  type Incident,
  type Monitor,
} from "../schema/index.js";

export interface OpenOrUpdateIncidentParams {
  readonly monitorId: string;
  readonly region: string;
  readonly causeSummary: string;
  readonly startedAt: Date;
}

export interface OpenOrUpdateIncidentResult {
  readonly incident: Incident;
  readonly created: boolean;
}

export interface ResolveActiveIncidentsParams {
  readonly monitorId: string;
  readonly resolvedAt: Date;
}

export interface MonitorWithRelations {
  readonly monitor: Monitor;
  readonly alertChannelIds: string[];
  readonly activeIncidentId: string | null;
}

export interface CreateMonitorForUserParams {
  readonly userId: string;
  readonly name: string;
  readonly url: string;
  readonly method: MonitorHttpMethod;
  readonly headersJson: Record<string, string>;
  readonly expectedStatus: number;
  readonly intervalSeconds: number;
  readonly timeoutMs: number;
  readonly regions: string[];
  readonly failureThreshold: number;
  readonly isPaused: boolean;
  readonly slug: string;
  readonly isPublic: boolean;
  readonly alertChannelIds: readonly string[];
}

export interface UpdateMonitorForUserParams {
  readonly userId: string;
  readonly monitorId: string;
  readonly name?: string;
  readonly url?: string;
  readonly method?: MonitorHttpMethod;
  readonly headersJson?: Record<string, string>;
  readonly expectedStatus?: number;
  readonly intervalSeconds?: number;
  readonly timeoutMs?: number;
  readonly regions?: string[];
  readonly failureThreshold?: number;
  readonly isPaused?: boolean;
  readonly slug?: string;
  readonly isPublic?: boolean;
  readonly alertChannelIds?: readonly string[];
}

export type MonitorMutationResult =
  | { readonly ok: true; readonly data: MonitorWithRelations }
  | { readonly ok: false; readonly reason: "NOT_FOUND" | "INVALID_ALERT_CHANNELS" };

export type AcknowledgeIncidentResult =
  | { readonly status: "NOT_FOUND" }
  | { readonly status: "ALREADY_RESOLVED"; readonly incident: Incident }
  | { readonly status: "OK"; readonly incident: Incident };

export interface CreateAlertChannelForUserParams {
  readonly userId: string;
  readonly type: AlertChannelType;
  readonly targetUrl: string;
  readonly secret: string | null;
  readonly isEnabled: boolean;
}

export async function listActiveMonitors(
  db: PulseGridDb,
): Promise<Monitor[]> {
  return db
    .select()
    .from(monitors)
    .where(eq(monitors.isPaused, false));
}

export async function getMonitorById(
  db: PulseGridDb,
  monitorId: string,
): Promise<Monitor | null> {
  const rows = await db
    .select()
    .from(monitors)
    .where(eq(monitors.id, monitorId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getAlertChannelById(
  db: PulseGridDb,
  alertChannelId: string,
): Promise<AlertChannel | null> {
  const rows = await db
    .select()
    .from(alertChannels)
    .where(eq(alertChannels.id, alertChannelId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getEnabledAlertChannelsForMonitor(
  db: PulseGridDb,
  monitorId: string,
): Promise<AlertChannel[]> {
  const rows = await db
    .select({ channel: alertChannels })
    .from(monitorAlerts)
    .innerJoin(
      alertChannels,
      eq(monitorAlerts.alertChannelId, alertChannels.id),
    )
    .where(
      and(
        eq(monitorAlerts.monitorId, monitorId),
        eq(alertChannels.isEnabled, true),
      ),
    );

  return rows.map((row) => row.channel);
}

export async function openOrUpdateIncidentForMonitor(
  db: PulseGridDb,
  params: OpenOrUpdateIncidentParams,
): Promise<OpenOrUpdateIncidentResult> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${params.monitorId}))`,
    );

    const existingRows = await tx
      .select()
      .from(incidents)
      .where(
        and(
          eq(incidents.monitorId, params.monitorId),
          inArray(incidents.status, ["OPEN", "ACKNOWLEDGED"]),
        ),
      )
      .orderBy(desc(incidents.startedAt))
      .limit(1);

    const existing = existingRows[0];
    if (existing !== undefined) {
      if (!existing.affectedRegions.includes(params.region)) {
        const updatedRegions = [...existing.affectedRegions, params.region];
        const updatedRows = await tx
          .update(incidents)
          .set({ affectedRegions: updatedRegions })
          .where(eq(incidents.id, existing.id))
          .returning();
        const updated = updatedRows[0] ?? existing;
        return { incident: updated, created: false };
      }

      return { incident: existing, created: false };
    }

    const insertedRows = await tx
      .insert(incidents)
      .values({
        monitorId: params.monitorId,
        status: "OPEN",
        startedAt: params.startedAt,
        resolvedAt: null,
        causeSummary: params.causeSummary,
        affectedRegions: [params.region],
      })
      .returning();

    const inserted = insertedRows[0];
    if (inserted === undefined) {
      throw new Error(
        `Failed to insert incident row for monitor ${params.monitorId}`,
      );
    }

    return { incident: inserted, created: true };
  });
}

export async function resolveActiveIncidentsForMonitor(
  db: PulseGridDb,
  params: ResolveActiveIncidentsParams,
): Promise<Incident[]> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${params.monitorId}))`,
    );

    return tx
      .update(incidents)
      .set({
        status: "RESOLVED",
        resolvedAt: params.resolvedAt,
      })
      .where(
        and(
          eq(incidents.monitorId, params.monitorId),
          inArray(incidents.status, ["OPEN", "ACKNOWLEDGED"]),
        ),
      )
      .returning();
  });
}

async function attachMonitorRelations(
  db: PulseGridDb,
  monitorRows: readonly Monitor[],
): Promise<MonitorWithRelations[]> {
  if (monitorRows.length === 0) {
    return [];
  }

  const monitorIds = monitorRows.map((m) => m.id);

  const [alertLinks, activeIncidents] = await Promise.all([
    db
      .select({
        monitorId: monitorAlerts.monitorId,
        alertChannelId: monitorAlerts.alertChannelId,
      })
      .from(monitorAlerts)
      .where(inArray(monitorAlerts.monitorId, monitorIds)),
    db
      .select({
        id: incidents.id,
        monitorId: incidents.monitorId,
        startedAt: incidents.startedAt,
      })
      .from(incidents)
      .where(
        and(
          inArray(incidents.monitorId, monitorIds),
          inArray(incidents.status, ["OPEN", "ACKNOWLEDGED"]),
        ),
      )
      .orderBy(desc(incidents.startedAt)),
  ]);

  const channelsByMonitor = new Map<string, string[]>();
  for (const link of alertLinks) {
    const existing = channelsByMonitor.get(link.monitorId);
    if (existing !== undefined) {
      existing.push(link.alertChannelId);
    } else {
      channelsByMonitor.set(link.monitorId, [link.alertChannelId]);
    }
  }

  const activeIncidentByMonitor = new Map<string, string>();
  for (const incident of activeIncidents) {
    if (!activeIncidentByMonitor.has(incident.monitorId)) {
      activeIncidentByMonitor.set(incident.monitorId, incident.id);
    }
  }

  return monitorRows.map((monitor) => ({
    monitor,
    alertChannelIds: channelsByMonitor.get(monitor.id) ?? [],
    activeIncidentId: activeIncidentByMonitor.get(monitor.id) ?? null,
  }));
}

export async function listMonitorsByUser(
  db: PulseGridDb,
  userId: string,
): Promise<MonitorWithRelations[]> {
  const rows = await db
    .select()
    .from(monitors)
    .where(eq(monitors.userId, userId))
    .orderBy(desc(monitors.createdAt), asc(monitors.name));

  return attachMonitorRelations(db, rows);
}

export async function getMonitorByIdForUser(
  db: PulseGridDb,
  monitorId: string,
  userId: string,
): Promise<MonitorWithRelations | null> {
  const rows = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
    .limit(1);

  const monitor = rows[0];
  if (monitor === undefined) {
    return null;
  }

  const enriched = await attachMonitorRelations(db, [monitor]);
  return enriched[0] ?? null;
}

export async function getMonitorOwnerId(
  db: PulseGridDb,
  monitorId: string,
): Promise<string | null> {
  const rows = await db
    .select({ userId: monitors.userId })
    .from(monitors)
    .where(eq(monitors.id, monitorId))
    .limit(1);

  return rows[0]?.userId ?? null;
}

export async function getPublicMonitorBySlug(
  db: PulseGridDb,
  slug: string,
): Promise<{
  readonly monitor: Monitor;
  readonly activeIncidentId: string | null;
} | null> {
  const rows = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.slug, slug), eq(monitors.isPublic, true)))
    .limit(1);

  const monitor = rows[0];
  if (monitor === undefined) {
    return null;
  }

  const activeRows = await db
    .select({ id: incidents.id })
    .from(incidents)
    .where(
      and(
        eq(incidents.monitorId, monitor.id),
        inArray(incidents.status, ["OPEN", "ACKNOWLEDGED"]),
      ),
    )
    .orderBy(desc(incidents.startedAt))
    .limit(1);

  return {
    monitor,
    activeIncidentId: activeRows[0]?.id ?? null,
  };
}

export async function createMonitorForUser(
  db: PulseGridDb,
  params: CreateMonitorForUserParams,
): Promise<MonitorMutationResult> {
  const uniqueChannelIds = [...new Set(params.alertChannelIds)];

  return db.transaction(async (tx) => {
    if (uniqueChannelIds.length > 0) {
      const ownedChannels = await tx
        .select({ id: alertChannels.id })
        .from(alertChannels)
        .where(
          and(
            eq(alertChannels.userId, params.userId),
            inArray(alertChannels.id, uniqueChannelIds),
          ),
        );

      if (ownedChannels.length !== uniqueChannelIds.length) {
        return { ok: false, reason: "INVALID_ALERT_CHANNELS" };
      }
    }

    const insertedRows = await tx
      .insert(monitors)
      .values({
        userId: params.userId,
        name: params.name,
        url: params.url,
        method: params.method,
        headersJson: params.headersJson,
        expectedStatus: params.expectedStatus,
        intervalSeconds: params.intervalSeconds,
        timeoutMs: params.timeoutMs,
        regions: params.regions,
        failureThreshold: params.failureThreshold,
        isPaused: params.isPaused,
        slug: params.slug,
        isPublic: params.isPublic,
      })
      .returning();

    const created = insertedRows[0];
    if (created === undefined) {
      throw new Error("Failed to insert monitor row");
    }

    if (uniqueChannelIds.length > 0) {
      await tx.insert(monitorAlerts).values(
        uniqueChannelIds.map((alertChannelId) => ({
          monitorId: created.id,
          alertChannelId,
        })),
      );
    }

    return {
      ok: true,
      data: {
        monitor: created,
        alertChannelIds: uniqueChannelIds,
        activeIncidentId: null,
      },
    };
  });
}

export async function updateMonitorForUser(
  db: PulseGridDb,
  params: UpdateMonitorForUserParams,
): Promise<MonitorMutationResult> {
  const uniqueChannelIds =
    params.alertChannelIds !== undefined
      ? [...new Set(params.alertChannelIds)]
      : undefined;

  const updatedMonitor = await db.transaction(
    async (tx): Promise<
      | { readonly ok: true; readonly monitor: Monitor }
      | { readonly ok: false; readonly reason: "NOT_FOUND" | "INVALID_ALERT_CHANNELS" }
    > => {
      const existingRows = await tx
        .select()
        .from(monitors)
        .where(
          and(
            eq(monitors.id, params.monitorId),
            eq(monitors.userId, params.userId),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (existing === undefined) {
        return { ok: false, reason: "NOT_FOUND" };
      }

      if (uniqueChannelIds !== undefined && uniqueChannelIds.length > 0) {
        const ownedChannels = await tx
          .select({ id: alertChannels.id })
          .from(alertChannels)
          .where(
            and(
              eq(alertChannels.userId, params.userId),
              inArray(alertChannels.id, uniqueChannelIds),
            ),
          );

        if (ownedChannels.length !== uniqueChannelIds.length) {
          return { ok: false, reason: "INVALID_ALERT_CHANNELS" };
        }
      }

      const patch: Partial<typeof monitors.$inferInsert> = {};
      if (params.name !== undefined) patch.name = params.name;
      if (params.url !== undefined) patch.url = params.url;
      if (params.method !== undefined) patch.method = params.method;
      if (params.headersJson !== undefined) patch.headersJson = params.headersJson;
      if (params.expectedStatus !== undefined) patch.expectedStatus = params.expectedStatus;
      if (params.intervalSeconds !== undefined) patch.intervalSeconds = params.intervalSeconds;
      if (params.timeoutMs !== undefined) patch.timeoutMs = params.timeoutMs;
      if (params.regions !== undefined) patch.regions = params.regions;
      if (params.failureThreshold !== undefined) patch.failureThreshold = params.failureThreshold;
      if (params.isPaused !== undefined) patch.isPaused = params.isPaused;
      if (params.slug !== undefined) patch.slug = params.slug;
      if (params.isPublic !== undefined) patch.isPublic = params.isPublic;

      let latest = existing;
      if (Object.keys(patch).length > 0) {
        const updatedRows = await tx
          .update(monitors)
          .set(patch)
          .where(
            and(
              eq(monitors.id, params.monitorId),
              eq(monitors.userId, params.userId),
            ),
          )
          .returning();

        latest = updatedRows[0] ?? existing;
      }

      if (uniqueChannelIds !== undefined) {
        await tx
          .delete(monitorAlerts)
          .where(eq(monitorAlerts.monitorId, params.monitorId));

        if (uniqueChannelIds.length > 0) {
          await tx.insert(monitorAlerts).values(
            uniqueChannelIds.map((alertChannelId) => ({
              monitorId: params.monitorId,
              alertChannelId,
            })),
          );
        }
      }

      return { ok: true, monitor: latest };
    },
  );

  if (!updatedMonitor.ok) {
    return updatedMonitor;
  }

  const enriched = await attachMonitorRelations(db, [updatedMonitor.monitor]);
  const data = enriched[0];
  if (data === undefined) {
    return { ok: false, reason: "NOT_FOUND" };
  }

  return { ok: true, data };
}

export async function deleteMonitorForUser(
  db: PulseGridDb,
  monitorId: string,
  userId: string,
): Promise<string | null> {
  const deletedRows = await db
    .delete(monitors)
    .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
    .returning({ id: monitors.id });

  return deletedRows[0]?.id ?? null;
}

export async function listIncidentsForMonitor(
  db: PulseGridDb,
  monitorId: string,
  limit: number = 50,
): Promise<Incident[]> {
  return db
    .select()
    .from(incidents)
    .where(eq(incidents.monitorId, monitorId))
    .orderBy(desc(incidents.startedAt))
    .limit(limit);
}

export async function acknowledgeIncidentForUser(
  db: PulseGridDb,
  incidentId: string,
  userId: string,
): Promise<AcknowledgeIncidentResult> {
  const rows = await db
    .select({ incident: incidents })
    .from(incidents)
    .innerJoin(monitors, eq(incidents.monitorId, monitors.id))
    .where(and(eq(incidents.id, incidentId), eq(monitors.userId, userId)))
    .limit(1);

  const existing = rows[0]?.incident;
  if (existing === undefined) {
    return { status: "NOT_FOUND" };
  }

  if (existing.status === "RESOLVED") {
    return { status: "ALREADY_RESOLVED", incident: existing };
  }

  if (existing.status === "ACKNOWLEDGED") {
    return { status: "OK", incident: existing };
  }

  const updatedRows = await db
    .update(incidents)
    .set({ status: "ACKNOWLEDGED" })
    .where(eq(incidents.id, existing.id))
    .returning();

  const updated = updatedRows[0] ?? existing;
  return { status: "OK", incident: updated };
}

export async function listAlertChannelsByUser(
  db: PulseGridDb,
  userId: string,
): Promise<AlertChannel[]> {
  return db
    .select()
    .from(alertChannels)
    .where(eq(alertChannels.userId, userId))
    .orderBy(desc(alertChannels.createdAt));
}

export async function getAlertChannelByIdForUser(
  db: PulseGridDb,
  alertChannelId: string,
  userId: string,
): Promise<AlertChannel | null> {
  const rows = await db
    .select()
    .from(alertChannels)
    .where(
      and(
        eq(alertChannels.id, alertChannelId),
        eq(alertChannels.userId, userId),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

export async function createAlertChannelForUser(
  db: PulseGridDb,
  params: CreateAlertChannelForUserParams,
): Promise<AlertChannel> {
  const rows = await db
    .insert(alertChannels)
    .values({
      userId: params.userId,
      type: params.type,
      targetUrl: params.targetUrl,
      secret: params.secret,
      isEnabled: params.isEnabled,
    })
    .returning();

  const created = rows[0];
  if (created === undefined) {
    throw new Error("Failed to insert alert channel row");
  }

  return created;
}

export async function deleteAlertChannelForUser(
  db: PulseGridDb,
  alertChannelId: string,
  userId: string,
): Promise<string | null> {
  const deletedRows = await db
    .delete(alertChannels)
    .where(
      and(
        eq(alertChannels.id, alertChannelId),
        eq(alertChannels.userId, userId),
      ),
    )
    .returning({ id: alertChannels.id });

  return deletedRows[0]?.id ?? null;
}
