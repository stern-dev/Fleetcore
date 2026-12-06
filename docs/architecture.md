# System Architecture

FleetCore is structured as a modular monolith designed for multi-tenant SaaS clarity and low operational overhead:

1. **Client Layer (`src/`)**: React 19 SPA compiled with Vite and Tailwind CSS v4. State synchronization uses TanStack Query with automatic Bearer token and `x-organization-id` header injection via `AuthContext`.
2. **API & Real-Time Layer (`server.ts`, `src/server/`)**:
   - Express HTTP server serving `/api/v1/*` REST routes and OpenAPI 3.0.3 specs (`/api/v1/docs`).
   - `ws` WebSocket server mounted at `/ws` broadcasting telemetry and geofence alerts strictly within organization-scoped rooms.
3. **Persistence Layer (`src/db/`)**: Cloud SQL PostgreSQL accessed via Drizzle ORM (`pg.Pool` connection pool), enforcing foreign keys, unique tenant constraints, and parameterized queries.
4. **Django Blueprint (`blueprints/django/`)**: Parallel production blueprint targeting Python/Django, DRF, Celery Beat, Redis, and Channels ASGI.
