import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  LayoutGrid,
  RotateCcw,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import {
  buildDashboardStorageKey,
  canPreviewDashboardRoles,
  clearDashboardLayoutPref,
  collectRequiredDataFeeds,
  DASHBOARD_WIDGETS,
  getSpanClass,
  moveWidgetInLayout,
  PREVIEWABLE_ROLES,
  readDashboardLayoutPref,
  resolveDashboardLayout,
  ROLE_DASHBOARD_FOCUS,
  toggleWidgetVisibility,
  writeDashboardLayoutPref,
  type DashboardLayoutPref,
  type DashboardWidgetId,
} from '../shared/dashboardWidgets.ts';
import { useCardNavigate } from '../lib/navigation.ts';
import { renderDashboardWidget } from '../components/dashboard/DashboardWidgets.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  Modal,
  SelectInput,
} from '../components/ui/primitives.tsx';

export function DashboardPage() {
  const { user, activeOrg, apiFetch, can } = useAuth();
  const navigate = useNavigate();
  const cardNavigate = useCardNavigate();

  const actualRole = (activeOrg?.role || (user?.isSuperAdmin ? 'SUPER_ADMIN' : 'FLEET_MANAGER')) as RoleKey;
  const allowRolePreview = canPreviewDashboardRoles(actualRole);
  const [previewRole, setPreviewRole] = useState<RoleKey | null>(null);
  const effectiveRole: RoleKey = allowRolePreview && previewRole ? previewRole : actualRole;

  const storageKey = buildDashboardStorageKey(user?.id, activeOrg?.id, effectiveRole);
  const [layoutPref, setLayoutPref] = useState<DashboardLayoutPref | null>(() =>
    readDashboardLayoutPref(storageKey)
  );
  const [customizeOpen, setCustomizeOpen] = useState(false);

  useEffect(() => {
    setPreviewRole(null);
  }, [activeOrg?.id]);

  useEffect(() => {
    setLayoutPref(readDashboardLayoutPref(storageKey));
  }, [storageKey]);

  const resolvedLayout = useMemo(
    () => resolveDashboardLayout(effectiveRole, layoutPref),
    [effectiveRole, layoutPref]
  );

  const requiredFeeds = useMemo(
    () => collectRequiredDataFeeds(resolvedLayout.visibleIds),
    [resolvedLayout.visibleIds]
  );

  const analyticsQuery = useQuery({
    queryKey: ['dashboard-analytics', activeOrg?.id],
    queryFn: () => apiFetch<any>('/analytics/overview'),
    enabled: Boolean(activeOrg?.id) && can('analytics:read') && requiredFeeds.has('analytics'),
  });

  const tripsQuery = useQuery({
    queryKey: ['dashboard-trips', activeOrg?.id],
    queryFn: () => apiFetch<{ trips: any[] }>('/trips'),
    enabled: Boolean(activeOrg?.id) && can('trips:read') && requiredFeeds.has('trips'),
  });

  const notifQuery = useQuery({
    queryKey: ['dashboard-notifs', activeOrg?.id],
    queryFn: () => apiFetch<{ notifications: any[]; unreadCount: number }>('/notifications'),
    enabled: Boolean(activeOrg?.id) && requiredFeeds.has('notifications'),
  });

  const maintQuery = useQuery({
    queryKey: ['dashboard-maintenance', activeOrg?.id],
    queryFn: () => apiFetch<{ records: any[]; schedules: any[] }>('/maintenance'),
    enabled: Boolean(activeOrg?.id) && can('maintenance:read') && requiredFeeds.has('maintenance'),
  });

  const inspQuery = useQuery({
    queryKey: ['dashboard-inspections', activeOrg?.id],
    queryFn: () => apiFetch<{ inspections: any[]; incidents: any[] }>('/inspections'),
    enabled: Boolean(activeOrg?.id) && can('inspections:read') && requiredFeeds.has('inspections'),
  });

  const fuelQuery = useQuery({
    queryKey: ['dashboard-fuel', activeOrg?.id],
    queryFn: () => apiFetch<{ transactions: any[] }>('/fuel'),
    enabled: Boolean(activeOrg?.id) && can('fuel:read') && requiredFeeds.has('fuel'),
  });

  const expQuery = useQuery({
    queryKey: ['dashboard-expenses', activeOrg?.id],
    queryFn: () => apiFetch<{ expenses: any[] }>('/expenses'),
    enabled: Boolean(activeOrg?.id) && can('expenses:read') && requiredFeeds.has('expenses'),
  });

  const vehQuery = useQuery({
    queryKey: ['dashboard-vehicles', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id) && can('vehicles:read') && requiredFeeds.has('vehicles'),
  });

  const drvQuery = useQuery({
    queryKey: ['dashboard-drivers', activeOrg?.id],
    queryFn: () => apiFetch<{ drivers: any[] }>('/drivers'),
    enabled: Boolean(activeOrg?.id) && can('drivers:read') && requiredFeeds.has('drivers'),
  });

  const auditQuery = useQuery({
    queryKey: ['dashboard-audit', activeOrg?.id],
    queryFn: () => apiFetch<{ logs: any[] }>('/audit-logs'),
    enabled: Boolean(activeOrg?.id) && can('audit:read') && requiredFeeds.has('audit'),
  });

  const digestQuery = useQuery({
    queryKey: ['dashboard-daily-digest', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        activeTrips: number;
        fuelAnomaliesAndTheft: number;
        expiringCompliance14d: number;
        overdueMaintenance: number;
        silentGateways: number;
        unreadCriticalNotifications: number;
        totalOpenTelematicsAlerts: number;
      }>('/analytics/daily-digest'),
    enabled: Boolean(activeOrg?.id),
    refetchInterval: 45_000,
  });

  const persistPref = (next: DashboardLayoutPref) => {
    setLayoutPref(next);
    writeDashboardLayoutPref(storageKey, next);
  };

  const handleMoveWidget = (widgetId: DashboardWidgetId, direction: 'up' | 'down') => {
    const nextOrder = moveWidgetInLayout(resolvedLayout.order, widgetId, direction);
    persistPref({ order: nextOrder, hidden: resolvedLayout.hidden });
  };

  const handleToggleWidget = (widgetId: DashboardWidgetId) => {
    const nextHidden = toggleWidgetVisibility(resolvedLayout.hidden, widgetId);
    persistPref({ order: resolvedLayout.order, hidden: nextHidden });
  };

  const handleResetLayout = () => {
    clearDashboardLayoutPref(storageKey);
    setLayoutPref(null);
  };

  const primaryLoading =
    (requiredFeeds.has('analytics') && can('analytics:read') && analyticsQuery.isLoading) ||
    (effectiveRole === 'DRIVER' && tripsQuery.isLoading);

  if (primaryLoading) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[5, 6, 7, 8].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      </div>
    );
  }

  const analytics = analyticsQuery.data;
  const kpis = analytics && typeof analytics === 'object' ? analytics.kpis : undefined;

  if (effectiveRole !== 'DRIVER' && kpis && kpis.totalVehicles === 0) {
    return (
      <EmptyState
        icon={Truck}
        title="Your Fleet Workspace Is Ready"
        description="Register your first vehicle and driver to unlock live utilization metrics, fuel analytics, and dispatch operations."
        action={
          can('vehicles:write') ? (
            <Button variant="emerald" onClick={() => navigate('/app/vehicles?new=1')}>
              Register First Vehicle
            </Button>
          ) : undefined
        }
      />
    );
  }

  const currency = activeOrg?.currency || 'KES';
  const roleFocus = ROLE_DASHBOARD_FOCUS[effectiveRole] || ROLE_DASHBOARD_FOCUS.FLEET_MANAGER;
  const activeQueryError =
    analyticsQuery.error ||
    tripsQuery.error ||
    notifQuery.error ||
    maintQuery.error ||
    inspQuery.error ||
    fuelQuery.error ||
    expQuery.error ||
    vehQuery.error ||
    auditQuery.error;

  const widgetContext = {
    currency,
    analytics,
    trips: Array.isArray(tripsQuery.data?.trips) ? tripsQuery.data.trips : [],
    notifications: Array.isArray(notifQuery.data?.notifications) ? notifQuery.data.notifications : [],
    maintenanceRecords: Array.isArray(maintQuery.data?.records) ? maintQuery.data.records : [],
    maintenanceSchedules: Array.isArray(maintQuery.data?.schedules) ? maintQuery.data.schedules : [],
    inspections: Array.isArray(inspQuery.data?.inspections) ? inspQuery.data.inspections : [],
    incidents: Array.isArray(inspQuery.data?.incidents) ? inspQuery.data.incidents : [],
    fuelTransactions: Array.isArray(fuelQuery.data?.transactions) ? fuelQuery.data.transactions : [],
    expenses: Array.isArray(expQuery.data?.expenses) ? expQuery.data.expenses : [],
    vehicles: Array.isArray(vehQuery.data?.vehicles) ? vehQuery.data.vehicles : [],
    drivers: Array.isArray(drvQuery.data?.drivers) ? drvQuery.data.drivers : [],
    auditLogs: Array.isArray(auditQuery.data?.logs) ? auditQuery.data.logs : [],
    user,
    can,
    cardNavigate,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-white font-display">Fleet Operations Command</h1>
            <span className="text-xs font-semibold text-emerald-400 font-mono-tabular">
              · {roleFocus.badge}
            </span>
          </div>
          <p className="text-xs text-slate-300 mt-1">
            {activeOrg?.name} · {roleFocus.subtitle} · {currency} · {activeOrg?.distanceUnit}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowRolePreview && (
            <div className="flex items-center gap-2">
              <SelectInput
                aria-label="Preview role dashboard layout"
                value={previewRole || ''}
                onChange={(e) => {
                  const val = e.target.value as RoleKey | '';
                  setPreviewRole(val === '' || val === actualRole ? null : val);
                }}
                className="h-9 text-xs py-1.5 min-w-[190px]"
              >
                <option value="">My Role ({ROLE_LABELS[actualRole] || actualRole})</option>
                {PREVIEWABLE_ROLES.filter((r) => r !== actualRole).map((role) => (
                  <option key={role} value={role}>
                    Preview: {ROLE_LABELS[role]}
                  </option>
                ))}
              </SelectInput>
              {previewRole && (
                <Button variant="ghost" size="sm" onClick={() => setPreviewRole(null)}>
                  Exit Preview
                </Button>
              )}
            </div>
          )}

          <Button variant="outline" size="sm" onClick={() => setCustomizeOpen(true)}>
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Customize Widgets</span>
          </Button>

          {effectiveRole === 'DRIVER' ? (
            <Button variant="emerald" size="sm" onClick={() => navigate('/driver')}>
              Driver Portal
            </Button>
          ) : (
            <>
              {can('vehicles:write') && (
                <Button variant="outline" size="sm" onClick={() => navigate('/app/vehicles?new=1')}>
                  Add Vehicle
                </Button>
              )}
              {can('analytics:read') && (
                <Button variant="emerald" size="sm" onClick={() => navigate('/app/analytics')}>
                  Full Analytics
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {previewRole && (
        <div className="rounded-xl bg-sky-500/10 border border-sky-400/25 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-sky-200">
            Previewing <span className="font-semibold text-white">{ROLE_LABELS[previewRole]}</span> layout preset ({resolvedLayout.visibleIds.length} active widgets).
          </span>
          <button
            type="button"
            onClick={() => setPreviewRole(null)}
            className="text-sky-300 hover:text-white font-semibold underline cursor-pointer"
          >
            Return to {ROLE_LABELS[actualRole]}
          </button>
        </div>
      )}

      {digestQuery.data && (
        <div className="rounded-xl bg-white/[0.04] border border-white/12 px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
          <span className="font-semibold text-white">Daily Fleet Digest</span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-300">
            <button
              type="button"
              onClick={() => navigate('/app/trips')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="font-mono-tabular font-semibold text-emerald-300">{digestQuery.data.activeTrips}</span> Active Trips
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => navigate('/app/fuel')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`font-mono-tabular font-semibold ${digestQuery.data.fuelAnomaliesAndTheft > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                {digestQuery.data.fuelAnomaliesAndTheft}
              </span>{' '}
              CAN Fuel Alerts
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => navigate('/app/maintenance')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`font-mono-tabular font-semibold ${digestQuery.data.overdueMaintenance > 0 ? 'text-amber-300' : 'text-slate-200'}`}>
                {digestQuery.data.overdueMaintenance}
              </span>{' '}
              Service & Open Work Orders
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => navigate('/app/notifications')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`font-mono-tabular font-semibold ${digestQuery.data.expiringCompliance14d > 0 ? 'text-amber-300' : 'text-slate-200'}`}>
                {digestQuery.data.expiringCompliance14d}
              </span>{' '}
              Expiring Docs (14d)
            </button>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => navigate('/app/telematics-gateways')}
              className="hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className={`font-mono-tabular font-semibold ${digestQuery.data.silentGateways > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                {digestQuery.data.silentGateways}
              </span>{' '}
              Offline Gateways
            </button>
          </div>
        </div>
      )}

      <QueryErrorBanner
        title="Some dashboard metrics could not be refreshed"
        error={activeQueryError}
        onRetry={() => {
          if (analyticsQuery.isError) void analyticsQuery.refetch();
          if (tripsQuery.isError) void tripsQuery.refetch();
          if (notifQuery.isError) void notifQuery.refetch();
          if (maintQuery.isError) void maintQuery.refetch();
          if (inspQuery.isError) void inspQuery.refetch();
          if (fuelQuery.isError) void fuelQuery.refetch();
          if (expQuery.isError) void expQuery.refetch();
          if (vehQuery.isError) void vehQuery.refetch();
          if (auditQuery.isError) void auditQuery.refetch();
        }}
      />

      {resolvedLayout.visibleIds.length === 0 ? (
        <EmptyState
          icon={LayoutGrid}
          title="All dashboard widgets are currently hidden"
          description="Restore your role's default layout or toggle widgets back on in Customize Widgets."
          action={
            <Button variant="emerald" onClick={handleResetLayout}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore {ROLE_LABELS[effectiveRole]} Default</span>
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {resolvedLayout.visibleIds.map((widgetId) => (
            <div key={widgetId} className={getSpanClass(DASHBOARD_WIDGETS[widgetId].span)}>
              {renderDashboardWidget(widgetId, widgetContext)}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        title={`Customize ${ROLE_LABELS[effectiveRole]} Layout`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
            <span>
              Show, hide, or reorder widgets for <span className="font-semibold text-white">{ROLE_LABELS[effectiveRole]}</span>. Saved automatically in this browser.
            </span>
            {layoutPref !== null && (
              <Button variant="ghost" size="sm" onClick={handleResetLayout}>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to Default</span>
              </Button>
            )}
          </div>

          <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
            {resolvedLayout.order.map((widgetId, idx) => {
              const meta = DASHBOARD_WIDGETS[widgetId];
              const isHidden = resolvedLayout.hidden.includes(widgetId);
              const missingPerm = meta.requiredPermission && !can(meta.requiredPermission);

              return (
                <div
                  key={widgetId}
                  className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
                    isHidden
                      ? 'bg-white/[0.02] border-white/10 opacity-65'
                      : 'bg-white/[0.05] border-white/15'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-white flex items-center gap-2">
                      <span>{meta.title}</span>
                      {missingPerm && (
                        <span className="text-[11px] font-mono-tabular text-amber-300">
                          (Needs {meta.requiredPermission})
                        </span>
                      )}
                    </div>
                    <div className="text-slate-400 mt-0.5">{meta.description}</div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Move ${meta.title} up`}
                      disabled={idx === 0}
                      onClick={() => handleMoveWidget(widgetId, 'up')}
                      className="p-1.5 rounded-lg bg-white/[0.06] border border-white/12 text-slate-200 hover:bg-white/[0.12] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${meta.title} down`}
                      disabled={idx === resolvedLayout.order.length - 1}
                      onClick={() => handleMoveWidget(widgetId, 'down')}
                      className="p-1.5 rounded-lg bg-white/[0.06] border border-white/12 text-slate-200 hover:bg-white/[0.12] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <Button
                      type="button"
                      size="sm"
                      variant={isHidden ? 'outline' : 'emerald'}
                      onClick={() => handleToggleWidget(widgetId)}
                    >
                      {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{isHidden ? 'Hidden' : 'Visible'}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-between items-center pt-2 border-t border-white/10">
            <Button variant="outline" size="sm" onClick={handleResetLayout}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Role Default</span>
            </Button>
            <Button variant="emerald" size="sm" onClick={() => setCustomizeOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
