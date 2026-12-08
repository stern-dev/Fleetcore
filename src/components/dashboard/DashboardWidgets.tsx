import React from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  Fuel,
  Lock,
  Receipt,
  Route,
  ShieldAlert,
  Truck,
  Users,
  Wrench,
} from 'lucide-react';
import { formatMoney, type Permission } from '../../shared/rbac.ts';
import { buildDriverPortalSummary } from '../../shared/driverPortalSummary.ts';
import {
  DASHBOARD_WIDGETS,
  type DashboardWidgetId,
} from '../../shared/dashboardWidgets.ts';
import { resolveEntityRoute, useCardNavigate } from '../../lib/navigation.ts';
import { Button, GlassCard, InteractiveGlassCard, StatusText } from '../ui/primitives.tsx';
import { UtilizationHeatmapWidget } from './UtilizationHeatmapWidget.tsx';

const PIE_COLORS = ['#10B981', '#38BDF8', '#F59E0B', '#F43F5E', '#A78BFA', '#94A3B8'];

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
  boxShadow: '0 16px 32px rgba(0, 0, 0, 0.5)',
};

export interface DashboardWidgetContext {
  currency: string;
  analytics: any;
  trips: any[];
  notifications: any[];
  maintenanceRecords: any[];
  maintenanceSchedules: any[];
  inspections: any[];
  incidents: any[];
  fuelTransactions: any[];
  expenses: any[];
  vehicles: any[];
  drivers: any[];
  auditLogs: any[];
  user: any;
  can: (permission: Permission) => boolean;
  cardNavigate: ReturnType<typeof useCardNavigate>;
}

export function renderDashboardWidget(
  widgetId: DashboardWidgetId,
  ctx: DashboardWidgetContext
): React.ReactNode {
  const meta = DASHBOARD_WIDGETS[widgetId];
  if (meta.requiredPermission && !ctx.can(meta.requiredPermission)) {
    return (
      <GlassCard className="h-full flex flex-col justify-center gap-2 py-6">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <Lock className="w-4 h-4 text-slate-400 shrink-0" />
          <span>{meta.title}</span>
        </div>
        <p className="text-xs text-slate-400">
          Preview unavailable for this account because it requires the{' '}
          <span className="font-mono-tabular text-slate-300">{meta.requiredPermission}</span> permission.
        </p>
      </GlassCard>
    );
  }

  switch (widgetId) {
    case 'kpi_command_strip':
      return <KpiCommandStrip ctx={ctx} />;
    case 'operational_summary_row':
      return <OperationalSummaryRow ctx={ctx} />;
    case 'dispatch_approval_queue':
      return <DispatchApprovalQueueWidget ctx={ctx} />;
    case 'active_corridors_table':
      return <ActiveCorridorsWidget ctx={ctx} />;
    case 'workshop_work_orders':
      return <WorkshopWorkOrdersWidget ctx={ctx} />;
    case 'roadworthiness_watchlist':
      return <RoadworthinessWatchlistWidget ctx={ctx} />;
    case 'pending_approvals_ledger':
      return <PendingApprovalsWidget ctx={ctx} />;
    case 'monthly_expenditure_chart':
      return <MonthlyExpenditureWidget ctx={ctx} />;
    case 'cost_breakdown_chart':
      return <CostBreakdownWidget ctx={ctx} />;
    case 'compliance_alerts_feed':
      return <ComplianceAlertsWidget ctx={ctx} />;
    case 'driver_shift_snapshot':
      return <DriverShiftSnapshotWidget ctx={ctx} />;
    case 'audit_compliance_summary':
      return <AuditComplianceWidget ctx={ctx} />;
    case 'utilization_heatmap':
      return (
        <UtilizationHeatmapWidget
          heatmap={ctx.analytics?.utilizationHeatmap}
          cardNavigate={ctx.cardNavigate}
        />
      );
  }
}

function KpiCommandStrip({ ctx }: { ctx: DashboardWidgetContext }) {
  const { analytics, currency, cardNavigate } = ctx;
  const kpis = analytics?.kpis;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <InteractiveGlassCard
        ariaLabel="Open Fleet Vehicles"
        onClick={() => cardNavigate('/app/vehicles', 'vehicles:read', 'Fleet Vehicles')}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span>Fleet Utilization</span>
          <span className="flex items-center gap-1.5 shrink-0">
            <Truck className="w-4 h-4 text-emerald-400" />
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
          {kpis?.utilizationRate ?? 0}%
        </div>
        <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
          {kpis?.availableVehicles ?? 0} available · {kpis?.onTripVehicles ?? 0} on trip · {kpis?.maintenanceVehicles ?? 0} workshop
        </div>
      </InteractiveGlassCard>

      <InteractiveGlassCard
        ariaLabel="Open Operational Expenses"
        onClick={() => cardNavigate('/app/expenses', 'expenses:read', 'Operational Expenses')}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span>Operational Spend</span>
          <span className="flex items-center gap-1.5 shrink-0">
            <span className="font-mono-tabular text-amber-400 font-semibold">{currency}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
          {formatMoney(kpis?.totalOperationalExpenditure ?? 0, currency)}
        </div>
        <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
          Fuel {formatMoney(kpis?.fuelExpenditure ?? 0, currency)}
        </div>
      </InteractiveGlassCard>

      <InteractiveGlassCard
        ariaLabel="Open Trips and Dispatch"
        onClick={() => cardNavigate('/app/trips', 'trips:read', 'Trips & Dispatch')}
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span>Dispatch &amp; Distance</span>
          <span className="flex items-center gap-1.5 shrink-0">
            <Route className="w-4 h-4 text-sky-400" />
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
          {(kpis?.totalDistanceKm ?? 0).toLocaleString()} km
        </div>
        <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
          {kpis?.activeTrips ?? 0} active · {kpis?.completedTrips ?? 0} completed
        </div>
      </InteractiveGlassCard>

      <InteractiveGlassCard
        ariaLabel={analytics?.fuelAnomaliesCount > 0 ? 'Inspect Fuel Anomalies' : 'Open Drivers'}
        onClick={() =>
          analytics?.fuelAnomaliesCount > 0
            ? cardNavigate('/app/fuel', 'fuel:read', 'Fuel Control')
            : cardNavigate('/app/drivers', 'drivers:read', 'Drivers')
        }
      >
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span>Drivers &amp; Anomalies</span>
          <span className="flex items-center gap-1.5 shrink-0">
            <Users className="w-4 h-4 text-slate-300" />
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </span>
        </div>
        <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
          {kpis?.totalDrivers ?? 0} Drivers
        </div>
        <div className="mt-1 text-xs font-mono-tabular">
          {analytics?.fuelAnomaliesCount > 0 ? (
            <span className="text-rose-400 font-semibold">
              {analytics.fuelAnomaliesCount} fuel anomaly flagged
            </span>
          ) : (
            <span className="text-emerald-400 font-semibold">No active fuel anomalies</span>
          )}
        </div>
      </InteractiveGlassCard>
    </div>
  );
}

function OperationalSummaryRow({ ctx }: { ctx: DashboardWidgetContext }) {
  const { analytics, currency, cardNavigate } = ctx;
  const kpis = analytics?.kpis;

  const cards = [
    {
      key: 'active-vehicles',
      label: 'Active Vehicles',
      value: (kpis?.activeVehicles ?? 0).toLocaleString(),
      subtext: `${kpis?.totalVehicles ?? 0} total · ${kpis?.maintenanceVehicles ?? 0} workshop`,
      to: '/app/vehicles',
      permission: 'vehicles:read' as const,
      permissionLabel: 'Fleet Vehicles',
      icon: Truck,
      iconTone: 'text-emerald-400',
    },
    {
      key: 'fuel-month',
      label: 'Fuel Consumption This Month',
      value: `${Number(kpis?.fuelLitresThisMonth ?? 0).toLocaleString(undefined, { maximumFractionDigits: 1 })} L`,
      subtext: `${formatMoney(kpis?.fuelExpenditureThisMonth ?? 0, currency)} · ${kpis?.fuelTransactionsThisMonth ?? 0} fills`,
      to: '/app/fuel',
      permission: 'fuel:read' as const,
      permissionLabel: 'Fuel Control',
      icon: Fuel,
      iconTone: 'text-amber-400',
    },
    {
      key: 'upcoming-maintenance',
      label: 'Upcoming Maintenance Tasks',
      value: (kpis?.upcomingMaintenanceTasks ?? 0).toLocaleString(),
      subtext: `${kpis?.scheduledMaintenanceCount ?? 0} scheduled · ${kpis?.openMaintenanceCount ?? 0} open workshop`,
      to: '/app/maintenance',
      permission: 'maintenance:read' as const,
      permissionLabel: 'Maintenance & Workshop',
      icon: Wrench,
      iconTone: (kpis?.upcomingMaintenanceTasks ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400',
    },
    {
      key: 'total-trips',
      label: 'Total Trips',
      value: (kpis?.totalTrips ?? 0).toLocaleString(),
      subtext: `${kpis?.activeTrips ?? 0} active · ${kpis?.completedTrips ?? 0} completed`,
      to: '/app/trips',
      permission: 'trips:read' as const,
      permissionLabel: 'Trips & Dispatch',
      icon: ClipboardList,
      iconTone: 'text-sky-400',
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {cards.map((card) => {
        const IconComponent = card.icon;
        return (
          <InteractiveGlassCard
            key={card.key}
            ariaLabel={`Open ${card.label}`}
            onClick={() => cardNavigate(card.to, card.permission, card.permissionLabel)}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
              <span className="truncate">{card.label}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                <IconComponent className={`w-4 h-4 ${card.iconTone}`} />
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
              {card.value}
            </div>
            <div className="mt-1 text-xs text-slate-400 font-mono-tabular truncate">
              {card.subtext}
            </div>
          </InteractiveGlassCard>
        );
      })}
    </div>
  );
}

function DispatchApprovalQueueWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { trips, cardNavigate } = ctx;
  const requested = trips.filter((t) => t.status === 'REQUESTED');
  const approvedUnassigned = trips.filter((t) => t.status === 'APPROVED');
  const inProgress = trips.filter((t) => t.status === 'IN_PROGRESS');
  const queue = [...requested, ...approvedUnassigned, ...inProgress].slice(0, 5);

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Trips Dispatch Queue"
      onClick={() => cardNavigate('/app/trips', 'trips:read', 'Trips & Dispatch')}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Dispatch &amp; Assignment Queue</h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            {requested.length} pending approval · {approvedUnassigned.length} awaiting vehicle/driver · {inProgress.length} in transit
          </p>
        </div>
        <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-white shrink-0" />
      </div>

      {queue.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>No pending trip approvals or unassigned dispatches.</span>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {queue.map((t) => (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                cardNavigate(`/app/trips/${t.id}`, 'trips:read', 'Trips & Dispatch');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  cardNavigate(`/app/trips/${t.id}`, 'trips:read', 'Trips & Dispatch');
                }
              }}
              className="p-3 rounded-lg bg-white/[0.04] border border-white/12 hover:bg-white/[0.08] flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="font-mono-tabular font-bold text-emerald-400 truncate">
                  {t.tripCode} · <span className="text-white font-sans font-semibold">{t.departureLocation} → {t.destination}</span>
                </div>
                <div className="text-slate-400 truncate mt-0.5">
                  {t.vehicleReg || 'Needs vehicle'} · {t.driverName || 'Needs driver'}
                </div>
              </div>
              <StatusText status={t.status} />
            </div>
          ))}
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function ActiveCorridorsWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { trips, cardNavigate } = ctx;
  const recentTrips = trips.slice(0, 6);

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Active and Recent Dispatch Trips"
      onClick={() => cardNavigate('/app/trips', 'trips:read', 'Trips & Dispatch')}
    >
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-bold text-white">Active &amp; Recent Dispatch Trips</h2>
        <Link
          to="/app/trips"
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline flex items-center gap-1"
        >
          View all <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>
      {recentTrips.length === 0 ? (
        <p className="text-sm text-slate-400 py-6 text-center">No trips dispatched yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400">
                <th className="py-2 pr-3 font-medium">Trip</th>
                <th className="py-2 pr-3 font-medium">Corridor</th>
                <th className="py-2 pr-3 font-medium">Vehicle / Driver</th>
                <th className="py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {recentTrips.map((t) => (
                <tr
                  key={t.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    cardNavigate(`/app/trips/${t.id}`, 'trips:read', 'Trips & Dispatch');
                  }}
                  className="border-b border-white/10 hover:bg-white/[0.06] cursor-pointer transition-colors"
                >
                  <td className="py-2.5 pr-3 font-mono-tabular font-semibold">
                    <Link
                      to={`/app/trips/${t.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="text-emerald-400 hover:text-emerald-300 hover:underline"
                    >
                      {t.tripCode}
                    </Link>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-200">
                    {t.departureLocation} → {t.destination}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-300">
                    {t.vehicleReg || 'Unassigned'} · {t.driverName || 'Pending'}
                  </td>
                  <td className="py-2.5 text-right">
                    <StatusText status={t.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function WorkshopWorkOrdersWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { maintenanceRecords, maintenanceSchedules, currency, cardNavigate } = ctx;
  const openOrders = maintenanceRecords.filter((r) => !['COMPLETED', 'CANCELLED'].includes(r.status));
  const totalDowntime = openOrders.reduce((s, r) => s + Number(r.downtimeHours || 0), 0);
  const dueSchedules = maintenanceSchedules.slice(0, 3);

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Maintenance & Workshop"
      onClick={() => cardNavigate('/app/maintenance', 'maintenance:read', 'Maintenance & Workshop')}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Workshop Orders &amp; Service Due</h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            {openOrders.length} open work orders · {totalDowntime}h active downtime · {maintenanceSchedules.length} service schedules
          </p>
        </div>
        <Wrench className="w-4 h-4 text-amber-400 shrink-0" />
      </div>

      {openOrders.length === 0 && dueSchedules.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>Workshop clear — no open maintenance orders.</span>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {openOrders.slice(0, 3).map((r) => (
            <div
              key={r.id}
              onClick={(e) => {
                e.stopPropagation();
                if (r.vehicleId) {
                  cardNavigate(`/app/vehicles/${r.vehicleId}`, 'vehicles:read', 'Fleet Vehicles');
                }
              }}
              className="p-3 rounded-lg bg-white/[0.04] border border-white/12 hover:bg-white/[0.08] flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="font-mono-tabular font-bold text-emerald-400">
                  {r.vehicleReg} · <span className="text-white font-sans font-semibold">{r.title}</span>
                </div>
                <div className="text-slate-400 truncate mt-0.5">
                  {r.garageName} · {r.downtimeHours}h downtime · {formatMoney(r.totalCost, currency)}
                </div>
              </div>
              <StatusText status={r.status} />
            </div>
          ))}
          {dueSchedules.map((s) => {
            const left = s.nextDueOdometerKm ? s.nextDueOdometerKm - (s.currentOdometerKm || 0) : null;
            return (
              <div
                key={s.id}
                onClick={(e) => {
                  e.stopPropagation();
                  cardNavigate(`/app/vehicles/${s.vehicleId}`, 'vehicles:read', 'Fleet Vehicles');
                }}
                className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/10 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.07]"
              >
                <div className="min-w-0 truncate text-slate-200">
                  <span className="font-mono-tabular font-semibold text-sky-400">{s.vehicleReg}</span> · {s.serviceType}
                </div>
                {left !== null && (
                  <span className={`font-mono-tabular font-semibold shrink-0 ${left <= 1000 ? 'text-rose-400' : 'text-amber-300'}`}>
                    {left <= 0 ? 'Service Overdue' : `${left.toLocaleString()} km left`}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function RoadworthinessWatchlistWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { inspections, incidents, vehicles, cardNavigate } = ctx;
  const flaggedInsp = inspections.filter((i) => i.approvalStatus === 'FLAGGED' || i.hasCriticalFailure);
  const sidelinedVehicles = vehicles.filter(
    (v) => v.status === 'Under Maintenance' || v.status === 'Out of Service'
  );

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Inspections & Roadworthiness"
      onClick={() => cardNavigate('/app/inspections', 'inspections:read', 'Inspections & Roadworthiness')}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Roadworthiness &amp; Defect Watchlist</h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            {flaggedInsp.length} flagged checklists · {sidelinedVehicles.length} units sidelined · {incidents.length} incidents
          </p>
        </div>
        <ShieldAlert className={`w-4 h-4 shrink-0 ${flaggedInsp.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`} />
      </div>

      {flaggedInsp.length === 0 && sidelinedVehicles.length === 0 && incidents.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>All fleet vehicles cleared for dispatch.</span>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {flaggedInsp.slice(0, 3).map((insp) => (
            <div
              key={insp.id}
              onClick={(e) => {
                e.stopPropagation();
                cardNavigate('/app/inspections', 'inspections:read', 'Inspections & Roadworthiness');
              }}
              className="p-3 rounded-lg bg-rose-500/10 border border-rose-400/25 flex items-center justify-between gap-3 cursor-pointer hover:bg-rose-500/15"
            >
              <div className="min-w-0">
                <div className="font-mono-tabular font-bold text-rose-300">
                  {insp.vehicleReg} · Critical Safety Defect
                </div>
                <div className="text-slate-300 truncate mt-0.5">
                  {insp.damageNotes || 'Dispatch locked pending workshop clearance'}
                </div>
              </div>
              <StatusText status={insp.approvalStatus} />
            </div>
          ))}
          {sidelinedVehicles.slice(0, 3).map((v) => (
            <div
              key={v.id}
              onClick={(e) => {
                e.stopPropagation();
                cardNavigate(`/app/vehicles/${v.id}`, 'vehicles:read', 'Fleet Vehicles');
              }}
              className="px-3 py-2 rounded-lg bg-white/[0.04] border border-white/12 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.08]"
            >
              <span className="font-mono-tabular font-semibold text-white">
                {v.registrationNumber} · <span className="font-sans font-normal text-slate-300">{v.make} {v.model}</span>
              </span>
              <StatusText status={v.status} />
            </div>
          ))}
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function PendingApprovalsWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { expenses, fuelTransactions, currency, cardNavigate } = ctx;
  const pendingExp = expenses.filter((e) => e.status === 'PENDING');
  const pendingFuel = fuelTransactions.filter((f) => f.status === 'PENDING' || f.isAnomaly);
  const pendingAmount =
    pendingExp.reduce((s, e) => s + Number(e.amount || 0), 0) +
    pendingFuel.filter((f) => f.status === 'PENDING').reduce((s, f) => s + Number(f.totalAmount || 0), 0);

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Fuel & Expense Control"
      onClick={() => cardNavigate('/app/expenses', 'expenses:read', 'Operational Expenses')}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Finance Approvals &amp; Fuel Anomalies</h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            {pendingExp.length} pending expenses · {pendingFuel.length} fuel reviews/anomalies · {formatMoney(pendingAmount, currency)}
          </p>
        </div>
        <Receipt className="w-4 h-4 text-amber-400 shrink-0" />
      </div>

      {pendingExp.length === 0 && pendingFuel.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>No pending expense vouchers or fuel anomalies.</span>
        </div>
      ) : (
        <div className="space-y-2.5 text-xs">
          {pendingExp.slice(0, 3).map((e) => (
            <div
              key={e.id}
              onClick={(ev) => {
                ev.stopPropagation();
                cardNavigate('/app/expenses', 'expenses:read', 'Operational Expenses');
              }}
              className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.08]"
            >
              <div className="min-w-0">
                <div className="font-semibold text-white truncate">
                  {e.category} · {e.description}
                </div>
                <div className="text-slate-400 font-mono-tabular mt-0.5">
                  {e.vehicleReg || 'General'} · {e.expenseDate}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono-tabular font-bold text-amber-300">
                  {formatMoney(e.amount, e.currency || currency)}
                </div>
                <StatusText status={e.status} />
              </div>
            </div>
          ))}
          {pendingFuel.slice(0, 3).map((f) => (
            <div
              key={f.id}
              onClick={(ev) => {
                ev.stopPropagation();
                cardNavigate('/app/fuel', 'fuel:read', 'Fuel Control');
              }}
              className={`p-3 rounded-lg border flex items-center justify-between gap-3 cursor-pointer ${
                f.isAnomaly
                  ? 'bg-rose-500/10 border-rose-400/25 hover:bg-rose-500/15'
                  : 'bg-white/[0.04] border-white/12 hover:bg-white/[0.08]'
              }`}
            >
              <div className="min-w-0">
                <div className="font-mono-tabular font-bold text-emerald-400">
                  {f.vehicleReg} · <span className="font-sans font-semibold text-white">{f.station}</span>
                </div>
                <div className="text-slate-300 truncate mt-0.5">
                  {f.isAnomaly ? f.anomalyReason : `${Number(f.litres || 0).toFixed(1)} L @ ${f.odometerKm} km`}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono-tabular font-bold text-white">{formatMoney(f.totalAmount, currency)}</div>
                <StatusText status={f.status} />
              </div>
            </div>
          ))}
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function MonthlyExpenditureWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { analytics, currency, cardNavigate } = ctx;
  const monthlySeries = Array.isArray(analytics?.monthlySeries) ? analytics.monthlySeries : [];

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Analytics for Monthly Expenditure Trend"
      onClick={() => cardNavigate('/app/analytics', 'analytics:read', 'Analytics')}
    >
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-base font-bold text-white">Monthly Expenditure Trend</h2>
          <p className="text-xs text-slate-400">Aggregated from live PostgreSQL fuel, maintenance &amp; expense records</p>
        </div>
        <ArrowUpRight className="w-4 h-4 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0" />
      </div>
      {monthlySeries.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-sm text-slate-400">
          No monthly expenditure records logged yet.
        </div>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthlySeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.09)" />
              <XAxis
                dataKey="month"
                tick={{ fontSize: 12, fill: '#94A3B8' }}
                axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 12, fill: '#94A3B8' }}
                axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                tickLine={false}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                itemStyle={{ color: '#F8FAFC' }}
                labelStyle={{ color: '#94A3B8' }}
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                formatter={(val) => formatMoney(Number(val ?? 0), currency)}
              />
              <Bar dataKey="fuel" name="Fuel" fill="#10B981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="maintenance" name="Maintenance" fill="#38BDF8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="expenses" name="Other Expenses" fill="#F59E0B" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function CostBreakdownWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { analytics, currency, cardNavigate } = ctx;
  const breakdown = Array.isArray(analytics?.expenseBreakdown) ? analytics.expenseBreakdown : [];

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Operational Expenses for Cost Breakdown"
      onClick={() => cardNavigate('/app/expenses', 'expenses:read', 'Operational Expenses')}
    >
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Cost Breakdown</h2>
          <p className="text-xs text-slate-400">Approved operational spend by category</p>
        </div>
        <ArrowUpRight className="w-4 h-4 text-slate-400 transition-transform duration-150 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0 mt-0.5" />
      </div>
      {breakdown.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-sm text-slate-400">
          No expense categories recorded.
        </div>
      ) : (
        <>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={breakdown} dataKey="total" nameKey="category" innerRadius={42} outerRadius={70} paddingAngle={2}>
                  {breakdown.map((_: unknown, idx: number) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  itemStyle={{ color: '#F8FAFC' }}
                  labelStyle={{ color: '#94A3B8' }}
                  formatter={(val) => formatMoney(Number(val ?? 0), currency)}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5 mt-2">
            {breakdown.slice(0, 5).map((item: { category: string; total: number }, idx: number) => (
              <div key={item.category} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ background: PIE_COLORS[idx % PIE_COLORS.length] }} />
                  {item.category}
                </span>
                <span className="font-mono-tabular font-semibold text-white">
                  {formatMoney(item.total, currency)}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </InteractiveGlassCard>
  );
}

function ComplianceAlertsWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { notifications, cardNavigate } = ctx;
  const alerts = notifications.slice(0, 4);

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Notification Center"
      onClick={() => cardNavigate('/app/notifications')}
    >
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-bold text-white">Compliance &amp; System Alerts</h2>
        <Link
          to="/app/notifications"
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline"
        >
          Notification Center
        </Link>
      </div>
      {alerts.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>All compliance checks and vehicle inspections are nominal.</span>
        </div>
      ) : (
        <div className="space-y-3">
          {alerts.map((n) => (
            <div
              key={n.id}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                cardNavigate(resolveEntityRoute(n.entityType, n.entityId));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  cardNavigate(resolveEntityRoute(n.entityType, n.entityId));
                }
              }}
              className="p-3 rounded-lg bg-white/[0.04] border border-white/12 hover:bg-white/[0.08] hover:border-white/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5 text-amber-400" />
                  {n.title}
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <StatusText status={n.severity} />
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1">{n.message}</p>
            </div>
          ))}
        </div>
      )}
    </InteractiveGlassCard>
  );
}

function DriverShiftSnapshotWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { user, drivers, trips, vehicles, inspections, fuelTransactions, currency, cardNavigate } = ctx;
  const summary = buildDriverPortalSummary({
    user,
    drivers,
    trips,
    vehicles,
    inspections,
    fuelTransactions,
  });

  return (
    <GlassCard className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">Driver Shift Readiness</h2>
          <p className="text-xs text-slate-400">
            {summary.scopeMode === 'DRIVER_SCOPED' && summary.matchedDriver
              ? `Assigned Driver: ${summary.matchedDriver.fullName} · Licence ${summary.matchedDriver.licenceNumber}`
              : 'Driver Operations Preview · Open Driver Portal to run pre-trip checks and log fuel'}
          </p>
        </div>
        <Link to="/driver">
          <Button variant="emerald" size="sm">
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span>Open Driver Portal</span>
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <InteractiveGlassCard
          ariaLabel="Open Driver Portal Trips"
          onClick={() => cardNavigate('/driver')}
          className="p-3.5"
        >
          <div className="text-xs text-slate-400">Daily Routes</div>
          <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
            {summary.kpis.dailyRoutesCount}
          </div>
          <div className="text-xs text-sky-400 font-mono-tabular mt-0.5">
            {summary.kpis.activeInTransitCount} active or assigned
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard
          ariaLabel="Open Pending Vehicle Checklists"
          onClick={() => cardNavigate('/driver')}
          className="p-3.5"
        >
          <div className="text-xs text-slate-400">Pending Checklists</div>
          <div
            className={`text-2xl font-bold font-mono-tabular mt-1 ${
              summary.kpis.pendingChecklistsCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {summary.kpis.pendingChecklistsCount}
          </div>
          <div className="text-xs text-slate-300 mt-0.5">
            {summary.kpis.pendingChecklistsCount > 0 ? 'Pre-trip check due' : 'Units cleared today'}
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard
          ariaLabel="Open Fuel Submissions"
          onClick={() => cardNavigate('/driver')}
          className="p-3.5"
        >
          <div className="text-xs text-slate-400">Fuel Submissions</div>
          <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
            {summary.kpis.fuelSubmissionsCount}
          </div>
          <div className="text-xs text-slate-300 font-mono-tabular mt-0.5">
            {summary.fuelStats.pendingApprovalCount} awaiting approval
          </div>
        </InteractiveGlassCard>

        <InteractiveGlassCard
          ariaLabel="Open Fuel Spend"
          onClick={() => cardNavigate('/driver')}
          className="p-3.5"
        >
          <div className="text-xs text-slate-400">30d Fuel Total</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">
            {formatMoney(summary.kpis.fuelSpendTotal, currency)}
          </div>
          <div className="text-xs text-slate-300 font-mono-tabular mt-0.5">
            {summary.fuelStats.totalLitres.toFixed(1)} L recorded
          </div>
        </InteractiveGlassCard>
      </div>
    </GlassCard>
  );
}

function AuditComplianceWidget({ ctx }: { ctx: DashboardWidgetContext }) {
  const { auditLogs, analytics, cardNavigate } = ctx;
  const recentLogs = auditLogs.slice(0, 5);
  const anomalies = analytics?.fuelAnomaliesCount ?? 0;

  return (
    <InteractiveGlassCard
      className="h-full"
      ariaLabel="Open Immutable Audit Trail"
      onClick={() => cardNavigate('/app/audit', 'audit:read', 'Audit Trail')}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-bold text-white">Governance &amp; Audit Trail</h2>
          <p className="text-xs text-slate-400 font-mono-tabular">
            {auditLogs.length} recent events · {anomalies} fuel variance flags
          </p>
        </div>
        <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0" />
      </div>

      {recentLogs.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-slate-400" />
          <span>No audit events logged yet.</span>
        </div>
      ) : (
        <div className="space-y-2 text-xs">
          {recentLogs.map((log) => (
            <div
              key={log.id}
              className="py-2 px-3 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="font-mono-tabular font-semibold text-emerald-400 truncate">
                  {log.action}
                </div>
                <div className="text-slate-300 truncate">
                  {log.entityType} · {log.actorEmail || 'System'}
                </div>
              </div>
              <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                {log.createdAt ? new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </InteractiveGlassCard>
  );
}
