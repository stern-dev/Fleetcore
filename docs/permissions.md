# Role-Based Access Control (RBAC)

FleetCore enforces fine-grained permissions across 8 built-in roles defined in `src/shared/rbac.ts`:

- **SUPER_ADMIN**: Full cross-tenant governance (`*`)
- **ORGANIZATION_OWNER**: Tenant settings, team management, roles, billing, and all fleet/finance modules
- **FLEET_MANAGER**: Vehicles, drivers, trip approvals, fuel, maintenance, inspections, tracking, analytics, exports
- **OPERATIONS_MANAGER**: Trip creation/dispatch, driver scheduling, live GPS tracking & geofencing
- **FINANCE_OFFICER**: Fuel logs, expense approvals/rejections, analytics, exports, and audit log review
- **MAINTENANCE_OFFICER**: Preventive maintenance scheduling, garage costs, vehicle safety statuses, inspections
- **DRIVER**: Assigned trips, pre-trip safety checks, fuel fill logging, roadside incident reporting
- **AUDITOR**: Read-only access across vehicles, drivers, trips, finance, analytics, exports, and audit logs
