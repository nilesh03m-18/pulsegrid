import { and, desc, eq, inArray, sql } from "drizzle-orm";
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
