# FleetCore — Python / Django Reference Blueprint

This directory contains the production-oriented **Python 3.12 / Django 5.1 / Django REST Framework / Celery / Django Channels / Docker Compose** reference implementation mirroring the live Express + Cloud SQL PostgreSQL + React workspace running in the main applet.

## Included Modules

- `requirements.txt` — Pinned Django, DRF, SimpleJWT, `drf-spectacular` (OpenAPI/Swagger), Celery, Channels, Daphne, `psycopg`, and Pytest dependencies.
- `fleetcore/settings.py` — Environment-driven configuration, PostgreSQL, Redis cache/channel layers, S3-compatible media storage (`django-storages`), JWT lifetime & rotation, and structured logging.
- `fleetcore/asgi.py` — HTTP + WebSocket ASGI router using `AllowedHostsOriginValidator` and JWT query/header auth middleware for `django-channels`.
- `fleetcore/celery.py` — Celery worker & Beat periodic schedule for automated NTSA compliance scans, fuel anomaly checks, and monthly financial summaries.
- `fleetcore/urls.py` — Versioned `/api/v1/` API routes + OpenAPI schema & Swagger UI (`/api/v1/docs/`).
- `apps/core/models.py` — Multi-tenant PostgreSQL models (`Organization`, `OrganizationMembership`, `Vehicle`, `Driver`, `Trip`, `FuelTransaction`, `MaintenanceRecord`, `Inspection`, `AuditLog`) with UUID primary keys and tenant-scoped indexes.
- `apps/core/permissions.py` — 8-role RBAC permission classes enforcing organization isolation on every request.
- `apps/core/serializers.py` — DRF serializers with odometer monotonicity, fuel efficiency (`km/L`), and trip transition validation.
- `apps/core/views.py` — `OrganizationScopedViewSet` enforcing `organization_id` scoping from verified memberships and audit logging.
- `apps/core/tasks.py` — Celery periodic tasks (`scan_compliance_expiries`, `detect_fuel_anomalies`).
- `apps/core/consumers.py` — `TelemetryConsumer` WebSocket consumer scoped to `org_<uuid>` channel groups.
- `Dockerfile.backend`, `Dockerfile.frontend`, `docker-compose.yml`, `nginx.conf`, and `.github/workflows/ci.yml`.
