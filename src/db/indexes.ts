import { sql } from 'drizzle-orm';
import { db } from './index.ts';

export interface PerformanceIndexDefinition {
  name: string;
  table: string;
  columns: string[];
  ddl: string;
}

export const PERFORMANCE_INDEX_DEFINITIONS: PerformanceIndexDefinition[] = [
  {
    name: 'trips_org_status_created_idx',
    table: 'trips',
    columns: ['organization_id', 'status', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS trips_org_status_created_idx ON trips (organization_id, status, created_at DESC)',
  },
  {
    name: 'trips_org_vehicle_idx',
    table: 'trips',
    columns: ['organization_id', 'vehicle_id'],
    ddl: 'CREATE INDEX IF NOT EXISTS trips_org_vehicle_idx ON trips (organization_id, vehicle_id)',
  },
  {
    name: 'trip_locations_org_trip_time_idx',
    table: 'trip_locations',
    columns: ['organization_id', 'trip_id', 'recorded_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS trip_locations_org_trip_time_idx ON trip_locations (organization_id, trip_id, recorded_at ASC)',
  },
  {
    name: 'trip_locations_org_veh_time_idx',
    table: 'trip_locations',
    columns: ['organization_id', 'vehicle_id', 'recorded_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS trip_locations_org_veh_time_idx ON trip_locations (organization_id, vehicle_id, recorded_at DESC)',
  },
  {
    name: 'fuel_tx_org_veh_time_idx',
    table: 'fuel_transactions',
    columns: ['organization_id', 'vehicle_id', 'purchased_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS fuel_tx_org_veh_time_idx ON fuel_transactions (organization_id, vehicle_id, purchased_at DESC)',
  },
  {
    name: 'fuel_tx_org_status_idx',
    table: 'fuel_transactions',
    columns: ['organization_id', 'status'],
    ddl: 'CREATE INDEX IF NOT EXISTS fuel_tx_org_status_idx ON fuel_transactions (organization_id, status)',
  },
  {
    name: 'expenses_org_status_date_idx',
    table: 'expenses',
    columns: ['organization_id', 'status', 'expense_date'],
    ddl: 'CREATE INDEX IF NOT EXISTS expenses_org_status_date_idx ON expenses (organization_id, status, expense_date DESC)',
  },
  {
    name: 'notifications_org_read_time_idx',
    table: 'notifications',
    columns: ['organization_id', 'is_read', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS notifications_org_read_time_idx ON notifications (organization_id, is_read, created_at DESC)',
  },
  {
    name: 'notifications_org_dedup_idx',
    table: 'notifications',
    columns: ['organization_id', 'dedup_key'],
    ddl: 'CREATE INDEX IF NOT EXISTS notifications_org_dedup_idx ON notifications (organization_id, dedup_key)',
  },
  {
    name: 'audit_logs_org_created_idx',
    table: 'audit_logs',
    columns: ['organization_id', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS audit_logs_org_created_idx ON audit_logs (organization_id, created_at DESC)',
  },
  {
    name: 'compliance_reviews_org_status_idx',
    table: 'compliance_reviews',
    columns: ['organization_id', 'status', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS compliance_reviews_org_status_idx ON compliance_reviews (organization_id, status, created_at DESC)',
  },
  {
    name: 'compliance_reviews_org_asset_idx',
    table: 'compliance_reviews',
    columns: ['organization_id', 'asset_type', 'asset_id', 'requirement_type'],
    ddl: 'CREATE INDEX IF NOT EXISTS compliance_reviews_org_asset_idx ON compliance_reviews (organization_id, asset_type, asset_id, requirement_type)',
  },
  {
    name: 'outbound_messages_org_created_idx',
    table: 'outbound_messages',
    columns: ['organization_id', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS outbound_messages_org_created_idx ON outbound_messages (organization_id, created_at DESC)',
  },
  {
    name: 'outbound_messages_org_status_idx',
    table: 'outbound_messages',
    columns: ['organization_id', 'status', 'channel'],
    ddl: 'CREATE INDEX IF NOT EXISTS outbound_messages_org_status_idx ON outbound_messages (organization_id, status, channel)',
  },
  {
    name: 'outbound_messages_org_dedup_idx',
    table: 'outbound_messages',
    columns: ['organization_id', 'dedup_key'],
    ddl: 'CREATE INDEX IF NOT EXISTS outbound_messages_org_dedup_idx ON outbound_messages (organization_id, dedup_key)',
  },
  {
    name: 'route_plans_org_status_created_idx',
    table: 'route_plans',
    columns: ['organization_id', 'status', 'created_at'],
    ddl: 'CREATE INDEX IF NOT EXISTS route_plans_org_status_created_idx ON route_plans (organization_id, status, created_at DESC)',
  },
  {
    name: 'route_plans_org_trip_idx',
    table: 'route_plans',
    columns: ['organization_id', 'trip_id'],
    ddl: 'CREATE INDEX IF NOT EXISTS route_plans_org_trip_idx ON route_plans (organization_id, trip_id)',
  },
  {
    name: 'route_plan_stops_org_plan_order_idx',
    table: 'route_plan_stops',
    columns: ['organization_id', 'route_plan_id', 'optimized_order'],
    ddl: 'CREATE INDEX IF NOT EXISTS route_plan_stops_org_plan_order_idx ON route_plan_stops (organization_id, route_plan_id, optimized_order ASC)',
  },
  {
    name: 'trip_stops_org_trip_seq_idx',
    table: 'trip_stops',
    columns: ['organization_id', 'trip_id', 'sequence_order'],
    ddl: 'CREATE INDEX IF NOT EXISTS trip_stops_org_trip_seq_idx ON trip_stops (organization_id, trip_id, sequence_order ASC)',
  },
];

let ensuredPromise: Promise<{ ensured: number; errors: string[] }> | null = null;

export async function ensurePerformanceIndexes(): Promise<{ ensured: number; errors: string[] }> {
  if (ensuredPromise) return ensuredPromise;
  ensuredPromise = (async () => {
    let ensured = 0;
    const errors: string[] = [];
    for (const def of PERFORMANCE_INDEX_DEFINITIONS) {
      try {
        await db.execute(sql.raw(def.ddl));
        ensured += 1;
      } catch (err) {
        errors.push(`${def.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { ensured, errors };
  })();
  return ensuredPromise;
}

export interface IndexHealthItem {
  name: string;
  table: string;
  columns: string[];
  present: boolean;
}

export async function inspectPerformanceIndexes(): Promise<{
  totalRequired: number;
  totalPresent: number;
  healthy: boolean;
  indexes: IndexHealthItem[];
}> {
  const names = PERFORMANCE_INDEX_DEFINITIONS.map((d) => d.name);
  const existingSet = new Set<string>();
  try {
    const res = await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
    );
    const rows = (res.rows || []) as Array<{ indexname?: string }>;
    for (const r of rows) {
      if (r.indexname && names.includes(r.indexname)) {
        existingSet.add(r.indexname);
      }
    }
  } catch {
    // Non-fatal fallback
  }

  const indexes = PERFORMANCE_INDEX_DEFINITIONS.map((def) => ({
    name: def.name,
    table: def.table,
    columns: def.columns,
    present: existingSet.has(def.name),
  }));

  const totalPresent = indexes.filter((i) => i.present).length;
  return {
    totalRequired: indexes.length,
    totalPresent,
    healthy: totalPresent === indexes.length,
    indexes,
  };
}
