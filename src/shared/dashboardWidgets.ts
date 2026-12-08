import type { Permission, RoleKey } from './rbac.ts';

export type DashboardWidgetId =
  | 'kpi_command_strip'
  | 'operational_summary_row'
  | 'dispatch_approval_queue'
  | 'active_corridors_table'
  | 'workshop_work_orders'
  | 'roadworthiness_watchlist'
  | 'pending_approvals_ledger'
  | 'monthly_expenditure_chart'
  | 'cost_breakdown_chart'
  | 'compliance_alerts_feed'
  | 'driver_shift_snapshot'
  | 'audit_compliance_summary'
  | 'utilization_heatmap';

export type DashboardDataFeed =
  | 'analytics'
  | 'trips'
  | 'notifications'
  | 'maintenance'
  | 'inspections'
  | 'fuel'
  | 'expenses'
  | 'vehicles'
  | 'drivers'
  | 'audit';

export type WidgetGridSpan = 'full' | 'wide' | 'narrow' | 'half';

export interface DashboardWidgetMeta {
  id: DashboardWidgetId;
  title: string;
  description: string;
  span: WidgetGridSpan;
  requiredPermission?: Permission;
  dataFeeds: DashboardDataFeed[];
}

export const DASHBOARD_WIDGETS: Record<DashboardWidgetId, DashboardWidgetMeta> = {
  kpi_command_strip: {
    id: 'kpi_command_strip',
    title: 'Executive KPI Command Strip',
    description: 'Fleet utilization, operational expenditure, dispatch distance, and fuel anomaly count.',
    span: 'full',
    requiredPermission: 'analytics:read',
    dataFeeds: ['analytics'],
  },
  operational_summary_row: {
    id: 'operational_summary_row',
    title: 'Operational Summary Strip',
    description: 'Active vehicles, monthly fuel consumption, upcoming maintenance tasks, and total trips.',
    span: 'full',
    requiredPermission: 'analytics:read',
    dataFeeds: ['analytics'],
  },
  dispatch_approval_queue: {
    id: 'dispatch_approval_queue',
    title: 'Dispatch & Assignment Queue',
    description: 'Pending trip requests awaiting approval and approved trips ready for vehicle/driver assignment.',
    span: 'half',
    requiredPermission: 'trips:read',
    dataFeeds: ['trips'],
  },
  active_corridors_table: {
    id: 'active_corridors_table',
    title: 'Active & Recent Dispatch Corridors',
    description: 'Live corridor trips with assigned unit, driver, and direct dispatch navigation.',
    span: 'wide',
    requiredPermission: 'trips:read',
    dataFeeds: ['trips'],
  },
  workshop_work_orders: {
    id: 'workshop_work_orders',
    title: 'Workshop Orders & Service Due',
    description: 'Open garage repair jobs, workshop downtime hours, and upcoming mileage service reminders.',
    span: 'half',
    requiredPermission: 'maintenance:read',
    dataFeeds: ['maintenance'],
  },
  roadworthiness_watchlist: {
    id: 'roadworthiness_watchlist',
    title: 'Roadworthiness & Defect Watchlist',
    description: 'Flagged critical pre-trip failures, roadside incidents, and units in workshop or out of service.',
    span: 'half',
    requiredPermission: 'inspections:read',
    dataFeeds: ['inspections', 'vehicles'],
  },
  pending_approvals_ledger: {
    id: 'pending_approvals_ledger',
    title: 'Finance Approvals & Fuel Anomalies',
    description: 'Pending expense claims and flagged fuel transactions awaiting financial sign-off.',
    span: 'half',
    requiredPermission: 'expenses:read',
    dataFeeds: ['expenses', 'fuel'],
  },
  monthly_expenditure_chart: {
    id: 'monthly_expenditure_chart',
    title: 'Monthly Expenditure Trend',
    description: 'Monthly bar chart comparing fuel, maintenance, and operational expenses.',
    span: 'wide',
    requiredPermission: 'analytics:read',
    dataFeeds: ['analytics'],
  },
  cost_breakdown_chart: {
    id: 'cost_breakdown_chart',
    title: 'Operational Cost Breakdown',
    description: 'Donut breakdown of approved operational expenditure by category.',
    span: 'narrow',
    requiredPermission: 'analytics:read',
    dataFeeds: ['analytics'],
  },
  compliance_alerts_feed: {
    id: 'compliance_alerts_feed',
    title: 'Compliance & System Alerts',
    description: 'NTSA expiry warnings, inspection alerts, and live workspace notifications.',
    span: 'narrow',
    dataFeeds: ['notifications'],
  },
  driver_shift_snapshot: {
    id: 'driver_shift_snapshot',
    title: 'Driver Shift Readiness',
    description: 'Driver-scoped daily routes, pending pre-trip checklists, and recent fuel fill submissions.',
    span: 'full',
    requiredPermission: 'trips:read',
    dataFeeds: ['trips', 'vehicles', 'drivers', 'inspections', 'fuel'],
  },
  audit_compliance_summary: {
    id: 'audit_compliance_summary',
    title: 'Governance & Audit Trail Snapshot',
    description: 'Recent organization audit events, compliance flags, and anomaly verification counts.',
    span: 'half',
    requiredPermission: 'audit:read',
    dataFeeds: ['audit', 'analytics'],
  },
  utilization_heatmap: {
    id: 'utilization_heatmap',
    title: 'Fleet Utilization Heatmap',
    description: '24-hour D3 matrix showing hourly vehicle activity density vs. idle standby time.',
    span: 'full',
    requiredPermission: 'analytics:read',
    dataFeeds: ['analytics'],
  },
};

export const ALL_WIDGET_IDS = Object.keys(DASHBOARD_WIDGETS) as DashboardWidgetId[];

export const ROLE_DASHBOARD_PRESETS: Record<RoleKey, DashboardWidgetId[]> = {
  ORGANIZATION_OWNER: [
    'kpi_command_strip',
    'utilization_heatmap',
    'operational_summary_row',
    'monthly_expenditure_chart',
    'cost_breakdown_chart',
    'active_corridors_table',
    'compliance_alerts_feed',
    'pending_approvals_ledger',
  ],
  SUPER_ADMIN: [
    'kpi_command_strip',
    'operational_summary_row',
    'audit_compliance_summary',
    'pending_approvals_ledger',
    'monthly_expenditure_chart',
    'cost_breakdown_chart',
    'compliance_alerts_feed',
  ],
  FLEET_MANAGER: [
    'kpi_command_strip',
    'utilization_heatmap',
    'operational_summary_row',
    'roadworthiness_watchlist',
    'workshop_work_orders',
    'active_corridors_table',
    'compliance_alerts_feed',
    'monthly_expenditure_chart',
  ],
  OPERATIONS_MANAGER: [
    'dispatch_approval_queue',
    'compliance_alerts_feed',
    'utilization_heatmap',
    'active_corridors_table',
    'kpi_command_strip',
    'operational_summary_row',
  ],
  MAINTENANCE_OFFICER: [
    'workshop_work_orders',
    'roadworthiness_watchlist',
    'operational_summary_row',
    'monthly_expenditure_chart',
    'compliance_alerts_feed',
  ],
  FINANCE_OFFICER: [
    'pending_approvals_ledger',
    'cost_breakdown_chart',
    'monthly_expenditure_chart',
    'compliance_alerts_feed',
    'kpi_command_strip',
  ],
  DRIVER: [
    'driver_shift_snapshot',
    'active_corridors_table',
    'compliance_alerts_feed',
  ],
  AUDITOR: [
    'audit_compliance_summary',
    'pending_approvals_ledger',
    'monthly_expenditure_chart',
    'cost_breakdown_chart',
    'compliance_alerts_feed',
  ],
};

export const ROLE_DASHBOARD_FOCUS: Record<RoleKey, { badge: string; subtitle: string }> = {
  ORGANIZATION_OWNER: {
    badge: 'Executive Command',
    subtitle: 'Full-fleet expenditure, asset utilization, approvals, and compliance posture',
  },
  SUPER_ADMIN: {
    badge: 'Platform & Governance',
    subtitle: 'Tenant audit trail, financial controls, and multi-module fleet telemetry',
  },
  FLEET_MANAGER: {
    badge: 'Fleet Manager View',
    subtitle: 'Vehicle readiness, roadworthiness watchlists, workshop turnaround, and utilization',
  },
  OPERATIONS_MANAGER: {
    badge: 'Dispatcher Control',
    subtitle: 'Trip approval queue, corridor execution, and live dispatch capacity',
  },
  MAINTENANCE_OFFICER: {
    badge: 'Maintenance Lead View',
    subtitle: 'Active workshop job cards, service thresholds, and critical safety defects',
  },
  FINANCE_OFFICER: {
    badge: 'Finance Control View',
    subtitle: 'Expense approvals, fuel anomaly flags, and monthly operational cost tracking',
  },
  DRIVER: {
    badge: 'Driver Shift Command',
    subtitle: 'Assigned daily routes, pre-trip roadworthiness checks, and fuel logs',
  },
  AUDITOR: {
    badge: 'Audit & Compliance View',
    subtitle: 'Immutable activity trail, financial variance review, and exception monitoring',
  },
};

export const PREVIEWABLE_ROLES: RoleKey[] = [
  'ORGANIZATION_OWNER',
  'FLEET_MANAGER',
  'OPERATIONS_MANAGER',
  'MAINTENANCE_OFFICER',
  'FINANCE_OFFICER',
  'DRIVER',
  'AUDITOR',
];

export function canPreviewDashboardRoles(role?: string | null): boolean {
  return (
    role === 'ORGANIZATION_OWNER' ||
    role === 'SUPER_ADMIN' ||
    role === 'FLEET_MANAGER' ||
    role === 'OPERATIONS_MANAGER'
  );
}

export interface DashboardLayoutPref {
  order: DashboardWidgetId[];
  hidden: DashboardWidgetId[];
}

export interface ResolvedDashboardLayout {
  order: DashboardWidgetId[];
  hidden: DashboardWidgetId[];
  visibleIds: DashboardWidgetId[];
}

export function isValidWidgetId(value: unknown): value is DashboardWidgetId {
  return typeof value === 'string' && value in DASHBOARD_WIDGETS;
}

export function getDefaultRoleLayout(role?: string | null): ResolvedDashboardLayout {
  const safeRole = (role && role in ROLE_DASHBOARD_PRESETS ? role : 'FLEET_MANAGER') as RoleKey;
  const preset = ROLE_DASHBOARD_PRESETS[safeRole];
  const presetSet = new Set<DashboardWidgetId>(preset);
  const optionalHidden = ALL_WIDGET_IDS.filter((id) => !presetSet.has(id));
  return {
    order: [...preset, ...optionalHidden],
    hidden: optionalHidden,
    visibleIds: [...preset],
  };
}

export function resolveDashboardLayout(
  role?: string | null,
  savedPref?: Partial<DashboardLayoutPref> | null
): ResolvedDashboardLayout {
  const defaults = getDefaultRoleLayout(role);
  if (!savedPref || !Array.isArray(savedPref.order)) {
    return defaults;
  }

  const seen = new Set<DashboardWidgetId>();
  const order: DashboardWidgetId[] = [];
  for (const rawId of savedPref.order) {
    if (isValidWidgetId(rawId) && !seen.has(rawId)) {
      seen.add(rawId);
      order.push(rawId);
    }
  }
  for (const id of defaults.order) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }

  const savedHidden = new Set<DashboardWidgetId>(
    Array.isArray(savedPref.hidden) ? savedPref.hidden.filter(isValidWidgetId) : defaults.hidden
  );

  // Any newly introduced optional widget that wasn't in savedPref.order stays hidden unless in preset
  const savedOrderSet = new Set(savedPref.order.filter(isValidWidgetId));
  const defaultHiddenSet = new Set(defaults.hidden);
  for (const id of defaults.order) {
    if (!savedOrderSet.has(id) && defaultHiddenSet.has(id)) {
      savedHidden.add(id);
    }
  }

  const hidden = order.filter((id) => savedHidden.has(id));
  const visibleIds = order.filter((id) => !savedHidden.has(id));
  return { order, hidden, visibleIds };
}

export function moveWidgetInLayout(
  order: DashboardWidgetId[],
  widgetId: DashboardWidgetId,
  direction: 'up' | 'down'
): DashboardWidgetId[] {
  const idx = order.indexOf(widgetId);
  if (idx === -1) return order;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= order.length) return order;
  const next = [...order];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function toggleWidgetVisibility(
  hidden: DashboardWidgetId[],
  widgetId: DashboardWidgetId
): DashboardWidgetId[] {
  const exists = hidden.includes(widgetId);
  if (exists) {
    return hidden.filter((id) => id !== widgetId);
  }
  return [...hidden, widgetId];
}

export function collectRequiredDataFeeds(widgetIds: DashboardWidgetId[]): Set<DashboardDataFeed> {
  const feeds = new Set<DashboardDataFeed>();
  for (const id of widgetIds) {
    const meta = DASHBOARD_WIDGETS[id];
    if (!meta) continue;
    for (const f of meta.dataFeeds) {
      feeds.add(f);
    }
  }
  return feeds;
}

export function buildDashboardStorageKey(
  userId?: string | number | null,
  orgId?: string | null,
  role?: string | null
): string {
  const u = userId ? String(userId) : 'anon';
  const o = orgId || 'default-org';
  const r = role || 'FLEET_MANAGER';
  return `fleetcore.dashboard.layout.v1.${u}.${o}.${r}`;
}

export function readDashboardLayoutPref(storageKey: string): DashboardLayoutPref | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      order: Array.isArray(parsed.order) ? parsed.order.filter(isValidWidgetId) : [],
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden.filter(isValidWidgetId) : [],
    };
  } catch {
    return null;
  }
}

export function writeDashboardLayoutPref(storageKey: string, pref: DashboardLayoutPref): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(pref));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function clearDashboardLayoutPref(storageKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore
  }
}

export function getSpanClass(span: WidgetGridSpan): string {
  switch (span) {
    case 'full':
      return 'lg:col-span-12';
    case 'wide':
      return 'lg:col-span-8';
    case 'narrow':
      return 'lg:col-span-4';
    case 'half':
      return 'lg:col-span-6';
  }
}
