# Security Architecture

1. **Zero Client-Side Secret Storage**: Auth tokens are held strictly in React memory (`AuthContext`) and refreshed from Firebase Auth rather than stored in `localStorage` or `sessionStorage`.
2. **Tenant Isolation Enforcement**: Every organization-scoped route runs `requireOrgContext`, which verifies an active row in `memberships` (and `organizations.status === 'ACTIVE'`) before executing queries.
3. **Demo Sandbox Isolation**: HMAC-SHA256 signed `fc_demo.*` tokens are accepted only when targeting an organization flagged `is_demo = true`, preventing demo identities from touching production tenants.
4. **Input Validation & Parameterization**: All request bodies are validated with Zod schemas and persisted exclusively via Drizzle ORM parameterized queries.
5. **Upload Hardening**: Document uploads validate MIME allowlists (`PDF`, `JPEG`, `PNG`, `WEBP`, `CSV`) and enforce a strict `2 MB` byte cap.
6. **Payment Honesty**: M-Pesa Daraja invoices remain `PENDING` unless verified Safaricom Daraja callback credentials and confirmation are present.
