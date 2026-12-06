# FleetCore — Enterprise Fleet Management & Intelligence SaaS

**Complete fleet visibility. Smarter operations. Better decisions.**

FleetCore is a multi-tenant fleet operations platform built for logistics carriers, transport operators, construction fleets, car rental agencies, NGOs, schools, and corporate fleet departments operating in Kenya and internationally (`KSh / KES` default currency, `km` & `litres` defaults).

## Architecture Overview

- **Live Application Stack**:
  - **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4 (Kenyan frosted glassmorphism), TanStack Query, React Router, React Hook Form + Zod, Recharts, Leaflet + OpenStreetMap.
  - **Backend & Real-Time**: Express + TypeScript (`server.ts`) on port `3000`, `ws` WebSocketServer (`/ws`) for live GPS telemetry & geofence alerts, Drizzle ORM on **Cloud SQL PostgreSQL** (25 normalized tables), Firebase Authentication (Google Sign-In), and OpenAPI 3.0.3 (`/api/v1/docs`).
- **Django / Celery / Docker Reference Blueprints** (`blueprints/django/`):
  - Complete Python/Django 5.1, DRF, SimpleJWT, `drf-spectacular`, Celery Beat, Django Channels ASGI, Docker Compose, Nginx, and GitHub Actions CI/CD blueprints mirroring the live domain model.

## Local Development & Verification

1. Copy `.env.example` to `.env` and populate Cloud SQL (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`) and optional Daraja / demo secret variables.
2. Install dependencies: `npm install`
3. Start development server (Express + Vite + WebSocket on port `3000`): `npm run dev`
4. Run TypeScript checks: `npm run lint`
5. Run automated Vitest suite: `npm test`
6. Build production bundle: `npm run build`

## Demo Sandbox & Roles (Development Exploration Only)

The landing page provides instant sandbox access to **Savanna Freight & Logistics Ltd** (`isDemo: true`, isolated from production tenant workspaces) across 8 roles:

- `ORGANIZATION_OWNER` — Full tenant, team, billing, and operations control
- `FLEET_MANAGER` — Vehicles, drivers, dispatch approvals, maintenance, inspections, analytics
- `OPERATIONS_MANAGER` — Trip scheduling, dispatch, live tracking, geofencing
- `FINANCE_OFFICER` — Fuel logs, expense approvals, KSh reporting, audit logs
- `MAINTENANCE_OFFICER` — Preventive servicing, garage work orders, safety inspections
- `DRIVER` — Mobile-first `/driver` portal (assigned trips, pre-trip checks, fuel receipts, incidents)
- `AUDITOR` — Read-only compliance, reports, and immutable audit trail
- `SUPER_ADMIN` — Platform-wide tenant governance and subscription tier management

## Documentation Index

- `docs/architecture.md`
- `docs/database-design.md`
- `docs/api-documentation.md`
- `docs/security.md`
- `docs/permissions.md`
- `docs/deployment.md`
- `docs/testing.md`
- `docs/business-workflows.md`
