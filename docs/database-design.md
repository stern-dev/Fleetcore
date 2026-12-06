# Database Design (25 Normalized PostgreSQL Tables)

All operational tables carry an indexed `organization_id` foreign key pointing to `organizations.id`:

- **Core Multi-Tenancy**: `organizations`, `departments`, `users`, `memberships`, `invitations`
- **Billing & Quotas**: `subscription_plans`, `organization_subscriptions`, `invoices`
- **Assets & Personnel**: `vehicles`, `drivers`, `driver_vehicle_assignments`
- **Dispatch & Telemetry**: `trips`, `trip_checkpoints`, `geofences`, `gps_telemetry_events`
- **Financial & Maintenance**: `fuel_transactions`, `expenses`, `maintenance_records`, `inspections`, `incidents`
- **Governance & Documents**: `documents`, `notifications`, `notification_preferences`, `audit_logs`

Key integrity rules:
- `vehicles` enforce unique `(organization_id, registration_number)`.
- `memberships` enforce unique `(organization_id, user_id)`.
- `notifications` support deduplication keys (`dedup_key`) to prevent alert storms during compliance scans.
