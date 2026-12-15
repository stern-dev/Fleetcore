import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, FileCheck2, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  formatTurnaroundDuration,
  type ComplianceAnalyticsResponse,
  type ComplianceClassRiskBucket,
  type ComplianceTurnaroundMetric,
} from '../shared/compliance.ts';
import { Button, GlassCard } from './ui/primitives.tsx';

const RISK_COLORS = {
  expired: '#F43F5E',
  expiringSoon: '#F59E0B',
  compliant: '#10B981',
  notSet: '#64748B',
} as const;

const TURNAROUND_COLORS = {
  avg: '#38BDF8',
  median: '#10B981',
} as const;

function TurnaroundTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ComplianceTurnaroundMetric }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="rounded-lg border border-white/15 bg-[#0A1324]/95 px-3 py-2.5 text-xs text-slate-100 shadow-2xl space-y-1.5 min-w-[190px]">
      <div className="font-semibold text-white">{row.label}</div>
      {row.completedCount === 0 ? (
        <div className="text-slate-400">No completed reviews in range</div>
      ) : (
        <div className="space-y-1 font-mono-tabular">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sky-300">Average</span>
            <span className="font-semibold text-white">{formatTurnaroundDuration(row.avgHours)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-emerald-300">Median</span>
            <span className="font-semibold text-white">{formatTurnaroundDuration(row.medianHours)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-[11px] text-slate-400 pt-1 border-t border-white/10">
            <span>Range</span>
            <span>
              {formatTurnaroundDuration(row.minHours)} – {formatTurnaroundDuration(row.maxHours)}
            </span>
          </div>
          <div className="text-[11px] text-slate-400">
            {row.completedCount} completed ({row.approvedCount} approved · {row.changesRequestedCount} returned · {row.rejectedCount} rejected)
          </div>
        </div>
      )}
    </div>
  );
}

function ExpiryRiskTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ComplianceClassRiskBucket }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const riskPct = row.total > 0 ? Math.round((row.atRiskCount / row.total) * 100) : 0;
  const assetUnit =
    row.groupType === 'DRIVERS'
      ? row.assetCount === 1
        ? 'driver'
        : 'drivers'
      : row.assetCount === 1
        ? 'vehicle'
        : 'vehicles';
  return (
    <div className="rounded-lg border border-white/15 bg-[#0A1324]/95 px-3 py-2.5 text-xs text-slate-100 shadow-2xl space-y-1.5 min-w-[200px]">
      <div>
        <div className="font-semibold text-white">{row.label}</div>
        <div className="text-[11px] text-slate-400 font-mono-tabular">
          {row.assetCount} {assetUnit} · {row.total} obligations ({riskPct}% at risk)
        </div>
      </div>
      <div className="space-y-1 font-mono-tabular pt-1 border-t border-white/10">
        <div className="flex items-center justify-between gap-4">
          <span className="text-rose-400">Expired</span>
          <span className="font-semibold text-white">{row.expired}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-amber-400">Expiring ≤30d</span>
          <span className="font-semibold text-white">{row.expiringSoon}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-emerald-400">Compliant</span>
          <span className="font-semibold text-white">{row.compliant}</span>
        </div>
        {row.notSet > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Date not set</span>
            <span className="font-semibold text-white">{row.notSet}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function formatDateRangeCaption(from: string, to: string): string {
  if (from && to) return `Turnaround: ${from} – ${to}`;
  if (from) return `Turnaround: From ${from}`;
  if (to) return `Turnaround: Through ${to}`;
  return 'Turnaround: All time';
}

function getRiskChartHeightClass(count: number): string {
  if (count <= 4) return 'h-56';
  if (count <= 6) return 'h-72';
  if (count <= 8) return 'h-80';
  return 'h-96';
}

export function ComplianceAnalyticsCard({
  vehicleId,
  from,
  to,
  selectedVehicleLabel,
}: {
  vehicleId: string;
  from: string;
  to: string;
  selectedVehicleLabel?: string;
}) {
  const { activeOrg, apiFetch, can } = useAuth();
  const navigate = useNavigate();

  const canView =
    Boolean(activeOrg?.id) && can('analytics:read') && activeOrg?.role !== 'DRIVER';
  const canOpenHub =
    activeOrg?.role !== 'DRIVER' &&
    (can('documents:read') || can('vehicles:read') || can('drivers:read'));

  const params = new URLSearchParams();
  if (vehicleId) params.set('vehicleId', vehicleId);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const queryString = params.toString();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['compliance-analytics', activeOrg?.id, vehicleId, from, to],
    queryFn: () =>
      apiFetch<ComplianceAnalyticsResponse>(
        `/analytics/compliance${queryString ? `?${queryString}` : ''}`
      ),
    enabled: canView,
  });

  if (!canView) return null;

  const activeVehicleText =
    data?.filters.vehicleLabel || selectedVehicleLabel || (vehicleId ? 'Selected vehicle' : null);
  const scopeParts = [
    formatDateRangeCaption(from, to),
    'Expiry risk: Current active obligations',
    ...(activeVehicleText ? [`Vehicle: ${activeVehicleText}`] : []),
  ];

  const handleBarDrilldown = (
    bucket: ComplianceClassRiskBucket | undefined,
    status?: 'EXPIRED' | 'EXPIRING_SOON' | 'COMPLIANT' | 'NOT_SET'
  ) => {
    if (!canOpenHub || !bucket) return;
    const next = new URLSearchParams();
    next.set('tab', 'register');
    if (bucket.groupType === 'DRIVERS') {
      next.set('type', 'DRIVER_LICENCE');
    } else if (activeVehicleText && vehicleId) {
      next.set('q', activeVehicleText);
    }
    if (status) {
      next.set('status', status);
    }
    navigate(`/app/compliance?${next.toString()}`);
  };

  if (isLoading) {
    return (
      <GlassCard className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1.5">
            <div className="h-5 w-44 rounded bg-white/[0.08] animate-pulse" />
            <div className="h-3.5 w-72 rounded bg-white/[0.06] animate-pulse" />
          </div>
          <div className="h-8 w-36 rounded-lg bg-white/[0.06] animate-pulse" />
        </div>
        <div className="h-14 rounded-lg bg-white/[0.05] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 h-64 rounded-lg bg-white/[0.05] animate-pulse" />
          <div className="lg:col-span-7 h-64 rounded-lg bg-white/[0.05] animate-pulse" />
        </div>
      </GlassCard>
    );
  }

  if (error || !data) {
    return (
      <GlassCard className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Compliance Analytics</span>
          </h2>
          <p className="text-xs text-rose-300 mt-1">
            {(error as Error)?.message || 'Unable to load compliance turnaround and expiry risk analytics.'}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </Button>
      </GlassCard>
    );
  }

  const { turnaround, expiryRiskByClass, summary } = data;
  const turnaroundChartData = turnaround.byRequirement.map((r) => ({
    ...r,
    avgPlot: r.avgHours ?? 0,
    medianPlot: r.medianHours ?? 0,
  }));
  const riskChartHeightClass = getRiskChartHeightClass(expiryRiskByClass.length);
  const atRiskPct = summary.total > 0 ? Math.round((summary.atRiskCount / summary.total) * 100) : 0;

  return (
    <GlassCard className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-white font-display flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Compliance Analytics</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
            {scopeParts.join(' · ')}
          </p>
        </div>
        {canOpenHub && (
          <Link
            to="/app/compliance"
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline whitespace-nowrap shrink-0"
          >
            <span>Open Compliance Hub</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>

      {/* Headline Metrics Strip (flat, hairline-divided — no nested cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3.5 border-y border-white/10">
        <div>
          <div className="text-xs text-slate-400">Average Turnaround</div>
          <div className="text-xl font-bold font-mono-tabular tabular-nums text-white mt-0.5">
            {formatTurnaroundDuration(turnaround.avgHours)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Submission to decision</div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Median Turnaround</div>
          <div className="text-xl font-bold font-mono-tabular tabular-nums text-emerald-400 mt-0.5">
            {formatTurnaroundDuration(turnaround.medianHours)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Typical review cycle</div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Reviews Completed</div>
          <div className="text-xl font-bold font-mono-tabular tabular-nums text-white mt-0.5">
            {turnaround.completedCount}
          </div>
          <div className="text-[11px] text-slate-400 font-mono-tabular tabular-nums mt-0.5">
            {turnaround.pendingCount} currently pending
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400">Obligations at Risk</div>
          <div
            className={`text-xl font-bold font-mono-tabular tabular-nums mt-0.5 ${
              summary.expired > 0
                ? 'text-rose-400'
                : summary.expiringSoon > 0
                  ? 'text-amber-400'
                  : 'text-emerald-400'
            }`}
          >
            {summary.atRiskCount} / {summary.total}
          </div>
          <div className="text-[11px] text-slate-400 font-mono-tabular tabular-nums mt-0.5">
            {summary.expired} expired · {summary.expiringSoon} expiring ≤30d ({atRiskPct}%)
          </div>
        </div>
      </div>

      {/* Dual Analytics Body */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Renewal Turnaround Times */}
        <div className="lg:col-span-5 flex flex-col justify-between space-y-4 lg:pr-6 lg:border-r lg:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Renewal Turnaround by Document Type</h3>
              <p className="text-[11px] text-slate-400">Average vs. median review hours</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#38BDF8] shrink-0" aria-hidden="true" />
                <span>Average</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#10B981] shrink-0" aria-hidden="true" />
                <span>Median</span>
              </span>
            </div>
          </div>

          {turnaround.completedCount === 0 ? (
            <div className="py-10 px-4 text-center space-y-2 border border-dashed border-white/12 rounded-xl">
              <div className="text-sm font-semibold text-white">No completed renewal reviews yet</div>
              <p className="text-xs text-slate-400 max-w-xs mx-auto">
                {from || to || vehicleId
                  ? 'No completed compliance reviews match the active vehicle or date-range filters.'
                  : 'Turnaround averages and medians populate automatically as submitted renewals are approved or reviewed.'}
              </p>
              {canOpenHub && (
                <div className="pt-1">
                  <Link
                    to="/app/compliance"
                    className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline whitespace-nowrap"
                  >
                    Go to Compliance Hub
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={turnaroundChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={4}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fontSize: 11, fill: '#94A3B8' }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#94A3B8' }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                    tickLine={false}
                    unit="h"
                  />
                  <Tooltip
                    content={<TurnaroundTooltip />}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  />
                  <Bar
                    dataKey="avgPlot"
                    name="Average (hrs)"
                    fill={TURNAROUND_COLORS.avg}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={26}
                  />
                  <Bar
                    dataKey="medianPlot"
                    name="Median (hrs)"
                    fill={TURNAROUND_COLORS.median}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={26}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-2 pr-2 font-medium">Document Type</th>
                  <th className="py-2 px-2 text-right font-medium">Reviews</th>
                  <th className="py-2 px-2 text-right font-medium">Avg</th>
                  <th className="py-2 pl-2 text-right font-medium">Median</th>
                </tr>
              </thead>
              <tbody>
                {turnaround.byRequirement.map((row) => (
                  <tr key={row.requirementType} className="border-b border-white/10 last:border-b-0">
                    <td className="py-2 pr-2 text-slate-200 font-medium whitespace-nowrap">
                      {row.shortLabel}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular tabular-nums text-slate-300">
                      {row.completedCount}
                    </td>
                    <td className="py-2 px-2 text-right font-mono-tabular tabular-nums text-sky-300">
                      {formatTurnaroundDuration(row.avgHours)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono-tabular tabular-nums text-emerald-300 font-semibold">
                      {formatTurnaroundDuration(row.medianHours)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Expiry Risk Distribution Across Vehicle Classes + Drivers */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Current Expiry Risk by Vehicle Class</h3>
              <p className="text-[11px] text-slate-400">
                {vehicleId
                  ? 'Insurance and NTSA inspection standing for the selected vehicle'
                  : 'Vehicle insurance & NTSA inspections grouped by class, plus driving licences'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#F43F5E] shrink-0" aria-hidden="true" />
                <span>Expired</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#F59E0B] shrink-0" aria-hidden="true" />
                <span>Expiring ≤30d</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#10B981] shrink-0" aria-hidden="true" />
                <span>Compliant</span>
              </span>
              {summary.notSet > 0 && (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#64748B] shrink-0" aria-hidden="true" />
                  <span>Not set</span>
                </span>
              )}
            </div>
          </div>

          {expiryRiskByClass.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2 border border-dashed border-white/12 rounded-xl">
              <div className="text-sm font-semibold text-white">No active compliance obligations</div>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Register active vehicles or drivers with insurance, NTSA inspection, and licence dates to visualize expiry risk distribution.
              </p>
            </div>
          ) : (
            <div className={`${riskChartHeightClass} w-full`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={expiryRiskByClass}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                  barSize={20}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#94A3B8' }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={132}
                    tick={{ fontSize: 11, fill: '#CBD5E1' }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                    tickLine={false}
                  />
                  <Tooltip
                    content={<ExpiryRiskTooltip />}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  />
                  <Bar
                    dataKey="expired"
                    name="Expired"
                    stackId="risk"
                    fill={RISK_COLORS.expired}
                    className={canOpenHub ? 'cursor-pointer' : undefined}
                    onClick={(entry) =>
                      handleBarDrilldown(entry?.payload as ComplianceClassRiskBucket | undefined, 'EXPIRED')
                    }
                  />
                  <Bar
                    dataKey="expiringSoon"
                    name="Expiring ≤30d"
                    stackId="risk"
                    fill={RISK_COLORS.expiringSoon}
                    className={canOpenHub ? 'cursor-pointer' : undefined}
                    onClick={(entry) =>
                      handleBarDrilldown(entry?.payload as ComplianceClassRiskBucket | undefined, 'EXPIRING_SOON')
                    }
                  />
                  <Bar
                    dataKey="compliant"
                    name="Compliant"
                    stackId="risk"
                    fill={RISK_COLORS.compliant}
                    className={canOpenHub ? 'cursor-pointer' : undefined}
                    onClick={(entry) =>
                      handleBarDrilldown(entry?.payload as ComplianceClassRiskBucket | undefined, 'COMPLIANT')
                    }
                  />
                  <Bar
                    dataKey="notSet"
                    name="Not set"
                    stackId="risk"
                    fill={RISK_COLORS.notSet}
                    radius={[0, 3, 3, 0]}
                    className={canOpenHub ? 'cursor-pointer' : undefined}
                    onClick={(entry) =>
                      handleBarDrilldown(entry?.payload as ComplianceClassRiskBucket | undefined, 'NOT_SET')
                    }
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            {canOpenHub
              ? 'Click any bar segment to open matching obligations in the Compliance Hub. Sorted by highest immediate risk.'
              : 'Sorted by highest immediate expiry risk (expired first, then expiring within 30 days).'}
          </p>
        </div>
      </div>
    </GlassCard>
  );
}
