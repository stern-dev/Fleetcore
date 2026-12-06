# Testing Strategy

FleetCore uses **Vitest** (`npm test`) and TypeScript static checking (`npm run lint`) to validate domain logic, security invariants, and workflow rules:

- **RBAC Matrix Tests**: Verify least-privilege boundaries across all 8 roles (`DRIVER`, `AUDITOR`, `FINANCE_OFFICER`, `SUPER_ADMIN`, etc.).
- **Fuel Intelligence Tests**: Verify `km/L` calculation, `costPerKm`, odometer regression rejection, and percentage variance anomaly detection.
- **Trip State Machine Tests**: Verify valid transitions (`REQUESTED -> APPROVED -> ASSIGNED -> IN_PROGRESS -> COMPLETED -> REVIEWED`) and rejection of illegal state jumps.
- **Geofencing & Security Tests**: Verify Haversine distance calculations and HMAC demo token tamper/expiry rejection.
- **API Tenant Isolation Tests**: Verify Express endpoints return `401` when unauthenticated and block cross-tenant mutations.
