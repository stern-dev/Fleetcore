import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { organizations, telematicsGatewayDevices, vehicles } from '../db/schema.ts';
import { createNotificationIfNew, runAutomatedComplianceScan } from './audit.ts';
import { runScheduledWeeklyDigests } from './services/outboundDelivery.ts';

export interface WatchdogStatusSnapshot {
  started: boolean;
  running: boolean;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  orgsScanned: number;
  alertsCreatedLastRun: number;
  silentGatewaysLastRun: number;
  isRunning: boolean;
  lastRunSummary: {
    orgsChecked: number;
    complianceAlertsCreated: number;
    silentGatewayAlertsCreated: number;
    digestsSent?: number;
  } | null;
}

const watchdogState: WatchdogStatusSnapshot = {
  started: false,
  running: false,
  lastRunAt: null,
  lastDurationMs: null,
  orgsScanned: 0,
  alertsCreatedLastRun: 0,
  silentGatewaysLastRun: 0,
  isRunning: false,
  lastRunSummary: null,
};

export function getWatchdogStatus(): WatchdogStatusSnapshot {
  return {
    ...watchdogState,
    lastRunSummary: watchdogState.lastRunSummary ? { ...watchdogState.lastRunSummary } : null,
  };
}

export async function runSilentGatewayCheck(organizationId: string, staleHours = 6): Promise<number> {
  const cutoffMs = Date.now() - staleHours * 60 * 60 * 1000;
  const todayStr = new Date().toISOString().slice(0, 10);
  let flagged = 0;

  try {
    const devices = await db
      .select({
        id: telematicsGatewayDevices.id,
        externalDeviceId: telematicsGatewayDevices.externalDeviceId,
        hardwareModel: telematicsGatewayDevices.hardwareModel,
        lastSeenAt: telematicsGatewayDevices.lastSeenAt,
        vehicleId: telematicsGatewayDevices.vehicleId,
        registrationNumber: vehicles.registrationNumber,
      })
      .from(telematicsGatewayDevices)
      .innerJoin(vehicles, eq(telematicsGatewayDevices.vehicleId, vehicles.id))
      .where(
        and(
          eq(telematicsGatewayDevices.organizationId, organizationId),
          eq(telematicsGatewayDevices.isActive, true)
        )
      );

    for (const dev of devices) {
      if (!dev.lastSeenAt) continue;
      if (new Date(dev.lastSeenAt).getTime() < cutoffMs) {
        const hoursSilent = Math.round((Date.now() - new Date(dev.lastSeenAt).getTime()) / (60 * 60 * 1000));
        const notif = await createNotificationIfNew({
          organizationId,
          category: 'TELEMATICS',
          severity: hoursSilent >= 24 ? 'CRITICAL' : 'WARNING',
          title: `Hardware Tracker Offline: ${dev.registrationNumber}`,
          message: `${dev.hardwareModel || 'GPS/CAN Gateway'} (${dev.externalDeviceId}) has not sent telemetry for ${hoursSilent}h (last seen ${new Date(dev.lastSeenAt).toISOString()}).`,
          dedupKey: `gw_offline_${dev.id}_${todayStr}`,
          entityType: 'VEHICLE',
          entityId: dev.vehicleId,
        });
        if (notif) flagged += 1;
      }
    }
  } catch (err) {
    console.warn('[watchdog] Silent gateway scan error:', err instanceof Error ? err.message : String(err));
  }

  return flagged;
}

export async function runWatchdogCycle(): Promise<WatchdogStatusSnapshot> {
  if (watchdogState.isRunning) {
    return getWatchdogStatus();
  }

  watchdogState.isRunning = true;
  watchdogState.running = true;
  const startedAt = Date.now();
  let orgsScanned = 0;
  let complianceAlertsCreated = 0;
  let silentGateways = 0;

  try {
    const activeOrgs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.status, 'ACTIVE'));

    for (const org of activeOrgs) {
      orgsScanned += 1;
      complianceAlertsCreated += await runAutomatedComplianceScan(org.id);
      silentGateways += await runSilentGatewayCheck(org.id);
    }

    const digestsSent = await runScheduledWeeklyDigests();

    const alertsCreated = complianceAlertsCreated + silentGateways;
    watchdogState.lastRunAt = new Date().toISOString();
    watchdogState.lastDurationMs = Date.now() - startedAt;
    watchdogState.orgsScanned = orgsScanned;
    watchdogState.alertsCreatedLastRun = alertsCreated;
    watchdogState.silentGatewaysLastRun = silentGateways;
    watchdogState.lastRunSummary = {
      orgsChecked: orgsScanned,
      complianceAlertsCreated,
      silentGatewayAlertsCreated: silentGateways,
      digestsSent,
    };
  } catch (err) {
    console.warn('[watchdog] Cycle failed:', err instanceof Error ? err.message : String(err));
  } finally {
    watchdogState.isRunning = false;
    watchdogState.running = false;
  }

  return getWatchdogStatus();
}

export function startBackgroundWatchdog(intervalMs = 5 * 60 * 1000): () => void {
  watchdogState.started = true;
  const startupTimer = setTimeout(() => {
    void runWatchdogCycle();
  }, 15_000);
  startupTimer.unref?.();

  const recurringTimer = setInterval(() => {
    void runWatchdogCycle();
  }, intervalMs);
  recurringTimer.unref?.();

  return () => {
    watchdogState.started = false;
    clearTimeout(startupTimer);
    clearInterval(recurringTimer);
  };
}
