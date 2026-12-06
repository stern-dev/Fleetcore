import type { Request, Response } from 'express';

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'FleetCore Enterprise Fleet Management API',
    version: '1.0.0',
    description:
      'Multi-tenant REST API for FleetCore — vehicles, drivers, dispatch trips, fuel efficiency, expenses, preventive maintenance, NTSA inspections, live GPS tracking, analytics, reporting, and M-Pesa billing.',
  },
  servers: [{ url: '/api/v1', description: 'FleetCore API v1' }],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      OrganizationHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'x-organization-id',
      },
    },
  },
  security: [{ BearerAuth: [] }, { OrganizationHeader: [] }],
  paths: {
    '/health': { get: { summary: 'API & service health check', tags: ['System'], responses: { '200': { description: 'Healthy' } } } },
    '/auth/demo-session': {
      post: {
        summary: 'Start scoped role-based demo session',
        tags: ['Authentication'],
        responses: { '200': { description: 'Demo bearer token and organization metadata' } },
      },
    },
    '/auth/me': { get: { summary: 'Get authenticated user & memberships', tags: ['Authentication'], responses: { '200': { description: 'User profile' } } } },
    '/organizations': {
      post: { summary: 'Onboard a new tenant organization', tags: ['Organizations'], responses: { '201': { description: 'Created' } } },
      patch: { summary: 'Update organization settings', tags: ['Organizations'], responses: { '200': { description: 'Updated' } } },
    },
    '/vehicles': {
      get: { summary: 'List vehicles with search, filters, sorting, and pagination', tags: ['Vehicles'], responses: { '200': { description: 'Vehicle list' } } },
      post: { summary: 'Register a new vehicle', tags: ['Vehicles'], responses: { '201': { description: 'Vehicle created' } } },
    },
    '/vehicles/{id}': {
      get: { summary: 'Get full vehicle details, assignments, maintenance, fuel & inspections', tags: ['Vehicles'], responses: { '200': { description: 'Vehicle profile' } } },
      patch: { summary: 'Edit vehicle or archive record', tags: ['Vehicles'], responses: { '200': { description: 'Updated' } } },
    },
    '/drivers': {
      get: { summary: 'List organization drivers', tags: ['Drivers'], responses: { '200': { description: 'Drivers list' } } },
      post: { summary: 'Register a driver', tags: ['Drivers'], responses: { '201': { description: 'Driver created' } } },
    },
    '/trips': {
      get: { summary: 'List trips & dispatch queue', tags: ['Trips'], responses: { '200': { description: 'Trip list' } } },
      post: { summary: 'Create a trip request', tags: ['Trips'], responses: { '201': { description: 'Trip requested' } } },
    },
    '/trips/{id}/transition': {
      post: { summary: 'Advance trip lifecycle (APPROVE, ASSIGN, START, COMPLETE, REVIEW, REJECT, CANCEL)', tags: ['Trips'], responses: { '200': { description: 'State transitioned' } } },
    },
    '/tracking/fleet': { get: { summary: 'Get latest vehicle positions, history & geofences', tags: ['Tracking'], responses: { '200': { description: 'Fleet map state' } } } },
    '/tracking/ingest': { post: { summary: 'Ingest manual, simulated, or hardware GPS telemetry ping', tags: ['Tracking'], responses: { '201': { description: 'Location persisted & broadcast' } } } },
    '/fuel': {
      get: { summary: 'List fuel transactions & anomaly flags', tags: ['Fuel'], responses: { '200': { description: 'Fuel ledger' } } },
      post: { summary: 'Log fuel purchase with odometer & anomaly checks', tags: ['Fuel'], responses: { '201': { description: 'Fuel logged' } } },
    },
    '/expenses': {
      get: { summary: 'List expenses', tags: ['Expenses'], responses: { '200': { description: 'Expense ledger' } } },
      post: { summary: 'Submit expense with decimal precision', tags: ['Expenses'], responses: { '201': { description: 'Expense created' } } },
    },
    '/maintenance/records': {
      get: { summary: 'List maintenance records & schedules', tags: ['Maintenance'], responses: { '200': { description: 'Maintenance data' } } },
      post: { summary: 'Create maintenance request/work order', tags: ['Maintenance'], responses: { '201': { description: 'Record created' } } },
    },
    '/inspections': {
      get: { summary: 'List vehicle inspections & templates', tags: ['Inspections'], responses: { '200': { description: 'Inspections' } } },
      post: { summary: 'Submit pre/post-trip inspection (flags vehicle unsafe on critical fail)', tags: ['Inspections'], responses: { '201': { description: 'Inspection recorded' } } },
    },
    '/analytics/overview': { get: { summary: 'Real PostgreSQL KPIs and chart aggregations', tags: ['Analytics'], responses: { '200': { description: 'Analytics payload' } } } },
    '/reports/export': { get: { summary: 'Export CSV or structured PDF report', tags: ['Reports'], responses: { '200': { description: 'Report file or payload' } } } },
    '/audit-logs': { get: { summary: 'Read immutable organization audit trail', tags: ['Audit'], responses: { '200': { description: 'Audit logs' } } } },
    '/billing/overview': { get: { summary: 'Get subscription plan, limits, and invoices with M-Pesa transaction logs', tags: ['Billing'], responses: { '200': { description: 'Billing summary' } } } },
    '/billing/change-plan': { post: { summary: 'Issue subscription plan upgrade invoice and optionally dispatch M-Pesa STK Push', tags: ['Billing'], responses: { '200': { description: 'Invoice created' } } } },
    '/billing/mpesa/stk-push': { post: { summary: 'Initiate or retry M-Pesa STK Push for an unpaid invoice', tags: ['Billing'], responses: { '201': { description: 'STK Push dispatched' } } } },
    '/billing/mpesa/status/{checkoutRequestId}': { get: { summary: 'Poll live M-Pesa STK Push transaction status', tags: ['Billing'], responses: { '200': { description: 'Transaction status' } } } },
    '/billing/invoices/{id}/transactions': { get: { summary: 'List M-Pesa STK transaction attempts for an invoice', tags: ['Billing'], responses: { '200': { description: 'Transaction history' } } } },
    '/billing/mpesa/callback': { post: { summary: 'Safaricom Daraja STK Push webhook callback receiver', tags: ['Billing'], responses: { '200': { description: 'Callback accepted' } } } },
    '/billing/mpesa/sandbox-simulate': { post: { summary: 'Simulate callback settlement for sandbox-flagged STK transactions only', tags: ['Billing'], responses: { '200': { description: 'Sandbox transaction settled' } } } },
  },
};

export function serveSwaggerUi(_req: Request, res: Response) {
  res.setHeader('Content-Type', 'text/html');
  res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FleetCore API v1 — OpenAPI Explorer</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: #0b1526; color: #f8fafc; }
    header { padding: 24px 32px; border-bottom: 1px solid rgba(255,255,255,0.12); display:flex; justify-content:space-between; align-items:center; }
    main { max-width: 1040px; margin: 32px auto; padding: 0 24px; }
    .card { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; padding: 18px 20px; margin-bottom: 14px; }
    .method { display:inline-block; font-family: monospace; font-weight: 700; padding: 3px 8px; border-radius: 6px; margin-right: 10px; font-size: 12px; }
    .GET { background: #006b3f; color: #fff; }
    .POST { background: #1d4ed8; color: #fff; }
    .PATCH { background: #d97706; color: #fff; }
    code { font-family: monospace; font-size: 14px; color: #e2e8f0; }
    p { color: #cbd5e1; margin: 8px 0 0; font-size: 14px; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 style="margin:0;font-size:20px;">FleetCore API v1 Documentation</h1>
      <div style="color:#94a3b8;font-size:13px;margin-top:4px;">OpenAPI 3.0.3 Specification &middot; Multi-Tenant Bearer Auth</div>
    </div>
    <a href="/api/v1/openapi.json" target="_blank">Download OpenAPI JSON</a>
  </header>
  <main id="paths"></main>
  <script>
    fetch('/api/v1/openapi.json').then(r => r.json()).then(spec => {
      const root = document.getElementById('paths');
      Object.entries(spec.paths).forEach(([path, ops]) => {
        Object.entries(ops).forEach(([method, meta]) => {
          const el = document.createElement('div');
          el.className = 'card';
          el.innerHTML = '<span class="method ' + method.toUpperCase() + '">' + method.toUpperCase() + '</span>' +
            '<code>/api/v1' + path + '</code>' +
            '<p>' + (meta.summary || '') + '</p>';
          root.appendChild(el);
        });
      });
    });
  </script>
</body>
</html>`);
}
