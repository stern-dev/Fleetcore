/**
 * Declarative PostgreSQL Row-Level Security (RLS) policy specifications
 * matching FleetCore's multi-tenant `app.current_organization_id` session setting.
 *
 * Note: Kept separate from `drizzle-kit push` table definitions because
 * drizzle-kit@0.31.x `push` strips USING / WITH CHECK clauses on policies;
 * apply via SQL migration (`drizzle/0001_tenant_rls.sql`) when running
 * dedicated least-privilege PostgreSQL database roles.
 */
export const TENANT_SCOPED_TABLES = [
  'departments',
  'memberships',
  'invitations',
  'organization_subscriptions',
  'invoices',
  'mpesa_transactions',
  'vehicles',
  'drivers',
  'vehicle_assignments',
  'trips',
  'trip_locations',
  'trip_stops',
  'route_plans',
  'route_plan_stops',
  'geofences',
  'fuel_transactions',
  'expenses',
  'maintenance_schedules',
  'maintenance_records',
  'inspection_templates',
  'inspections',
  'incidents',
  'documents',
  'compliance_reviews',
  'notifications',
  'notification_preferences',
  'organization_notification_settings',
  'outbound_messages',
  'audit_logs',
  'telematics_samples',
  'telematics_alerts',
  'telematics_gateways',
  'telematics_gateway_devices',
  'telematics_gateway_deliveries',
  'telematics_firmware_releases',
  'telematics_ota_rollouts',
  'telematics_ota_jobs',
  'telematics_can_pid_mappings',
] as const;

export type TenantScopedTable = (typeof TENANT_SCOPED_TABLES)[number];

export function buildRlsMigrationSql(tables: readonly string[] = TENANT_SCOPED_TABLES): string {
  return tables
    .map((table) => {
      const policyName = `${table}_tenant_isolation`;
      return [
        `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`,
        `DROP POLICY IF EXISTS "${policyName}" ON "${table}";`,
        `CREATE POLICY "${policyName}" ON "${table}" AS PERMISSIVE FOR ALL TO public`,
        `  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))`,
        `  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));`,
      ].join('\n');
    })
    .join('\n\n');
}
