-- FleetCore Multi-Tenant PostgreSQL Row-Level Security (RLS) Policies
-- Apply when running least-privilege database roles in production PostgreSQL.

ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "departments_tenant_isolation" ON "departments";
CREATE POLICY "departments_tenant_isolation" ON "departments" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "memberships_tenant_isolation" ON "memberships";
CREATE POLICY "memberships_tenant_isolation" ON "memberships" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "invitations_tenant_isolation" ON "invitations";
CREATE POLICY "invitations_tenant_isolation" ON "invitations" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "vehicles" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "vehicles_tenant_isolation" ON "vehicles";
CREATE POLICY "vehicles_tenant_isolation" ON "vehicles" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "drivers" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "drivers_tenant_isolation" ON "drivers";
CREATE POLICY "drivers_tenant_isolation" ON "drivers" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "trips" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "trips_tenant_isolation" ON "trips";
CREATE POLICY "trips_tenant_isolation" ON "trips" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "fuel_transactions" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fuel_transactions_tenant_isolation" ON "fuel_transactions";
CREATE POLICY "fuel_transactions_tenant_isolation" ON "fuel_transactions" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "expenses_tenant_isolation" ON "expenses";
CREATE POLICY "expenses_tenant_isolation" ON "expenses" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "maintenance_records" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "maintenance_records_tenant_isolation" ON "maintenance_records";
CREATE POLICY "maintenance_records_tenant_isolation" ON "maintenance_records" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "inspections" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "inspections_tenant_isolation" ON "inspections";
CREATE POLICY "inspections_tenant_isolation" ON "inspections" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "notifications_tenant_isolation" ON "notifications";
CREATE POLICY "notifications_tenant_isolation" ON "notifications" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "invoices_tenant_isolation" ON "invoices";
CREATE POLICY "invoices_tenant_isolation" ON "invoices" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));

ALTER TABLE "mpesa_transactions" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "mpesa_transactions_tenant_isolation" ON "mpesa_transactions";
CREATE POLICY "mpesa_transactions_tenant_isolation" ON "mpesa_transactions" AS PERMISSIVE FOR ALL TO public
  USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
  WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));
