import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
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
import { AlertTriangle, ArrowUpRight, Bell, CheckCircle2, Route, Truck, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
import { Button, EmptyState, GlassCard, StatusText } from '../components/ui/primitives.tsx';

const PIE_COLORS = ['#10B981', '#38BDF8', '#F59E0B', '#F43F5E', '#A78BFA', '#94A3B8'];

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
  boxShadow: '0 16px 32px rgba(0, 0, 0, 0.5)',
};

export function DashboardPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const navigate = useNavigate();

  const { data: analytics, isLoading, error } = useQuery({
    queryKey: ['dashboard-analytics', activeOrg?.id],
    queryFn: () => apiFetch<any>('/analytics/overview'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: tripsData } = useQuery({
    queryKey: ['dashboard-trips', activeOrg?.id],
    queryFn: () => apiFetch<{ trips: any[] }>('/trips'),
    enabled: Boolean(activeOrg?.id) && can('trips:read'),
  });

  const { data: notifData } = useQuery({
    queryKey: ['dashboard-notifs', activeOrg?.id],
    queryFn: () => apiFetch<{ notifications: any[]; unreadCount: number }>('/notifications'),
    enabled: Boolean(activeOrg?.id),
  });

  if (isLoading) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
          ))}
        </div>
        <div className="h-80 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Unable to load dashboard telemetry"
        description={(error as Error).message}
      />
    );
  }

  const kpis = analytics && typeof analytics === 'object' ? analytics.kpis : undefined;
  const currency = activeOrg?.currency || 'KES';
  const monthlySeries = Array.isArray(analytics?.monthlySeries) ? analytics.monthlySeries : [];
  const breakdown = Array.isArray(analytics?.expenseBreakdown) ? analytics.expenseBreakdown : [];
  const recentTrips = (Array.isArray(tripsData?.trips) ? tripsData.trips : []).slice(0, 5);
  const alerts = (Array.isArray(notifData?.notifications) ? notifData.notifications : []).slice(0, 4);

  if (kpis && kpis.totalVehicles === 0) {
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Fleet Operations Command</h1>
          <p className="text-xs text-slate-300 mt-1">
            {activeOrg?.name} · Currency {currency} · Distance {activeOrg?.distanceUnit}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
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
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard>
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Fleet Utilization</span>
            <Truck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
            {kpis?.utilizationRate ?? 0}%
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
            {kpis?.availableVehicles ?? 0} available · {kpis?.onTripVehicles ?? 0} on trip · {kpis?.maintenanceVehicles ?? 0} workshop
          </div>
        </GlassCard>

        <GlassCard>
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Operational Spend</span>
            <span className="font-mono-tabular text-amber-400 font-semibold">{currency}</span>
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
            {formatMoney(kpis?.totalOperationalExpenditure ?? 0, currency)}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
            Fuel {formatMoney(kpis?.fuelExpenditure ?? 0, currency)}
          </div>
        </GlassCard>

        <GlassCard>
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Dispatch &amp; Distance</span>
            <Route className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold font-mono-tabular text-white">
            {(kpis?.totalDistanceKm ?? 0).toLocaleString()} km
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono-tabular">
            {kpis?.activeTrips ?? 0} active · {kpis?.completedTrips ?? 0} completed
          </div>
        </GlassCard>

        <GlassCard>
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Drivers &amp; Anomalies</span>
            <Users className="w-4 h-4 text-slate-300" />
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
        </GlassCard>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-8">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-white">Monthly Expenditure Trend</h2>
              <p className="text-xs text-slate-400">Aggregated from live PostgreSQL fuel, maintenance &amp; expense records</p>
            </div>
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
        </GlassCard>

        <GlassCard className="lg:col-span-4">
          <h2 className="text-base font-bold text-white">Cost Breakdown</h2>
          <p className="text-xs text-slate-400 mb-3">Approved operational spend by category</p>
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
        </GlassCard>
      </div>

      {/* Bottom Split: Recent Trips + Live Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-7">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-white">Active &amp; Recent Dispatch Trips</h2>
            <Link to="/app/trips" className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline flex items-center gap-1">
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
                    <tr key={t.id} className="border-b border-white/10 hover:bg-white/[0.05]">
                      <td className="py-2.5 pr-3 font-mono-tabular font-semibold">
                        <Link to={`/app/trips/${t.id}`} className="text-emerald-400 hover:text-emerald-300 hover:underline">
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
        </GlassCard>

        <GlassCard className="lg:col-span-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-white">Compliance &amp; System Alerts</h2>
            <Link to="/app/notifications" className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline">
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
                <div key={n.id} className="p-3 rounded-lg bg-white/[0.04] border border-white/12">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-amber-400" />
                      {n.title}
                    </span>
                    <StatusText status={n.severity} />
                  </div>
                  <p className="text-xs text-slate-300 mt-1">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
