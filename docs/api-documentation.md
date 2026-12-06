# API Documentation

FleetCore exposes a versioned REST API under `/api/v1/` and an interactive OpenAPI 3.0.3 explorer at `/api/v1/docs` (JSON spec at `/api/v1/openapi.json`).

## Authentication Headers
- `Authorization: Bearer <Firebase ID Token | fc_demo.* token>`
- `x-organization-id: <Organization UUID>`

## Core Endpoint Groups
- `POST /api/v1/auth/demo-session`, `GET /api/v1/auth/me`
- `POST /api/v1/organizations`, `GET/PATCH /api/v1/organizations/current`, `GET/POST /api/v1/team`
- `GET/POST /api/v1/vehicles`, `GET/PATCH/DELETE /api/v1/vehicles/:id`
- `GET/POST /api/v1/drivers`, `GET/PATCH /api/v1/drivers/:id`
- `GET/POST /api/v1/trips`, `POST /api/v1/trips/:id/transition`, `POST /api/v1/trips/:id/checkpoints`
- `GET/POST /api/v1/fuel`, `GET/POST /api/v1/expenses`, `POST /api/v1/expenses/:id/decision`
- `GET/POST /api/v1/maintenance`, `GET/POST /api/v1/inspections`, `GET/POST /api/v1/incidents`
- `GET/POST /api/v1/tracking/live`, `POST /api/v1/tracking/simulate`, `GET/POST /api/v1/geofences`
- `GET /api/v1/analytics/overview`, `GET /api/v1/reports/export`
- `GET /api/v1/billing/overview`, `POST /api/v1/billing/change-plan`
- `GET /api/v1/audit-logs`, `GET /api/v1/super-admin/overview`
