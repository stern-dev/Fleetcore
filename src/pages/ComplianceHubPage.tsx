import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { invalidateComplianceQueries } from '../lib/fleetSync.ts';
import { downloadFleetReportPdf } from '../lib/reportPdf.ts';
import {
  COMPLIANCE_REQUIREMENT_META,
  COMPLIANCE_REQUIREMENT_TYPES,
  getRequirementMeta,
  type ComplianceObligationItem,
  type ComplianceOverviewResponse,
  type ComplianceReviewRecord,
} from '../shared/compliance.ts';
import {
  ComplianceRenewalModal,
  ComplianceReviewDecisionModal,
  type ComplianceRenewalTarget,
} from '../components/ComplianceModals.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  MaasaiDivider,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

type HubTab = 'register' | 'queue' | 'history';

function csvEscape(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadComplianceCsv(
  rows: ComplianceObligationItem[],
  organizationName: string
) {
  const headers = [
    'Asset',
    'Details',
    'Asset Type',
    'Requirement',
    'Reference',
    'Expiry Date',
    'Status',
    'Countdown',
    'Latest Review',
  ];
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) =>
      [
        r.assetLabel,
        r.assetSublabel || '',
        r.assetType,
        r.requirementLabel,
        r.currentReference || '',
        r.currentExpiryDate || 'Not set',
        r.expiryStatus === 'NONE' ? 'NOT_SET' : r.expiryStatus === 'VALID' ? 'COMPLIANT' : r.expiryStatus,
        r.expiryLabel,
        r.latestReview ? r.latestReview.status.replace(/_/g, ' ') : 'None',
      ]
        .map(csvEscape)
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'fleet';
  a.href = url;
  a.download = `fleetcore-compliance-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function toDisplayExpiryStatus(status: ComplianceObligationItem['expiryStatus']): string {
  if (status === 'VALID') return 'COMPLIANT';
  if (status === 'NONE') return 'NOT_SET';
  return status;
}

function assetDetailPath(assetType: 'VEHICLE' | 'DRIVER', assetId: string): string {
  return assetType === 'VEHICLE' ? `/app/vehicles/${assetId}` : `/app/drivers/${assetId}`;
}

export function ComplianceHubPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = (['register', 'queue', 'history'].includes(searchParams.get('tab') || '')
    ? searchParams.get('tab')
    : 'register') as HubTab;

  const [activeTab, setActiveTab] = useState<HubTab>(initialTab);
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [requirementFilter, setRequirementFilter] = useState(searchParams.get('type') || 'ALL');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'ALL');
  const [queueFilter, setQueueFilter] = useState<'PENDING_REVIEW' | 'NEEDS_ACTION'>('PENDING_REVIEW');

  const [renewalOpen, setRenewalOpen] = useState(false);
  const [renewalTarget, setRenewalTarget] = useState<ComplianceRenewalTarget | null>(null);
  const [activeReview, setActiveReview] = useState<ComplianceReviewRecord | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const isDriverRole = activeOrg?.role === 'DRIVER';
  const canSubmit = !isDriverRole && can('documents:write');
  const canApprove = can('compliance:approve');

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab === 'register' || paramTab === 'queue' || paramTab === 'history') {
      setActiveTab(paramTab);
    }
  }, [searchParams]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['compliance-overview', activeOrg?.id],
    queryFn: () => apiFetch<ComplianceOverviewResponse>('/compliance/overview'),
    enabled: Boolean(activeOrg?.id) && !isDriverRole,
  });

  // Auto-open review modal when navigated from notification (?reviewId=...)
  useEffect(() => {
    const targetReviewId = searchParams.get('reviewId');
    if (!targetReviewId || !data?.reviews?.length) return;
    const matched = data.reviews.find((r) => r.id === targetReviewId);
    if (matched) {
      setActiveReview(matched);
      const next = new URLSearchParams(searchParams);
      next.delete('reviewId');
      setSearchParams(next, { replace: true });
    }
  }, [data?.reviews, searchParams, setSearchParams]);

  const scanMutation = useMutation({
    mutationFn: () => apiFetch<{ newAlerts: number }>('/notifications/scan', { method: 'POST' }),
    onSuccess: (res) => {
      if (res.newAlerts > 0) {
        toast.success(`Compliance scan complete — ${res.newAlerts} new alert${res.newAlerts === 1 ? '' : 's'} created`);
      } else {
        toast.success('Compliance scan complete — no new expiry alerts');
      }
      invalidateComplianceQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleTabChange = (nextTab: HubTab) => {
    setActiveTab(nextTab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  };

  const filteredObligations = useMemo(() => {
    const list = data?.obligations || [];
    const q = search.trim().toLowerCase();
    return list.filter((item) => {
      if (requirementFilter !== 'ALL' && item.requirementType !== requirementFilter) return false;
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'COMPLIANT' && item.expiryStatus !== 'VALID') return false;
        if (statusFilter === 'NOT_SET' && item.expiryStatus !== 'NONE') return false;
        if (statusFilter === 'EXPIRED' && item.expiryStatus !== 'EXPIRED') return false;
        if (statusFilter === 'EXPIRING_SOON' && item.expiryStatus !== 'EXPIRING_SOON') return false;
      }
      if (!q) return true;
      return (
        item.assetLabel.toLowerCase().includes(q) ||
        (item.assetSublabel || '').toLowerCase().includes(q) ||
        item.requirementLabel.toLowerCase().includes(q) ||
        (item.currentReference || '').toLowerCase().includes(q)
      );
    });
  }, [data?.obligations, requirementFilter, statusFilter, search]);

  const queueReviews = useMemo(() => {
    const list = data?.reviews || [];
    if (queueFilter === 'PENDING_REVIEW') {
      return list.filter((r) => r.status === 'PENDING_REVIEW');
    }
    return list.filter((r) => r.status === 'PENDING_REVIEW' || r.status === 'CHANGES_REQUESTED');
  }, [data?.reviews, queueFilter]);

  const historyReviews = useMemo(() => {
    const list = data?.reviews || [];
    const q = search.trim().toLowerCase();
    return list.filter((r) => {
      if (r.status === 'PENDING_REVIEW') return false;
      if (requirementFilter !== 'ALL' && r.requirementType !== requirementFilter) return false;
      if (!q) return true;
      return (
        r.assetLabel.toLowerCase().includes(q) ||
        getRequirementMeta(r.requirementType).label.toLowerCase().includes(q) ||
        (r.submittedByEmail || '').toLowerCase().includes(q) ||
        (r.reviewedByEmail || '').toLowerCase().includes(q)
      );
    });
  }, [data?.reviews, requirementFilter, search]);

  const selectableOptions = useMemo(
    () =>
      (data?.obligations || []).map((o) => ({
        key: o.key,
        assetType: o.assetType,
        assetId: o.assetId,
        assetLabel: o.assetLabel,
        requirementType: o.requirementType,
        currentExpiryDate: o.currentExpiryDate,
        currentReference: o.currentReference,
        currentIssuer: o.currentIssuer,
      })),
    [data?.obligations]
  );

  const openRenewalFor = (item: ComplianceObligationItem | null) => {
    if (item) {
      setRenewalTarget({
        assetType: item.assetType,
        assetId: item.assetId,
        assetLabel: item.assetLabel,
        requirementType: item.requirementType,
        currentExpiryDate: item.currentExpiryDate,
        currentReference: item.currentReference,
        currentIssuer: item.currentIssuer,
      });
    } else {
      setRenewalTarget(null);
    }
    setRenewalOpen(true);
  };

  const handleExportPdf = async () => {
    if (!data) return;
    setExportingPdf(true);
    try {
      await downloadFleetReportPdf(
        {
          type: 'compliance-register',
          title: 'Fleet Compliance & Expiry Register',
          organizationName: activeOrg?.name || 'FleetCore Workspace',
          generatedAt: new Date().toLocaleString(),
          headers: [
            'Asset',
            'Requirement',
            'Reference',
            'Expiry Date',
            'Status',
            'Countdown',
            'Latest Review',
          ],
          rows: filteredObligations.map((r) => [
            r.assetSublabel ? `${r.assetLabel} (${r.assetSublabel})` : r.assetLabel,
            getRequirementMeta(r.requirementType).shortLabel,
            r.currentReference || '—',
            r.currentExpiryDate || 'Not set',
            toDisplayExpiryStatus(r.expiryStatus).replace(/_/g, ' '),
            r.expiryLabel,
            r.latestReview ? r.latestReview.status.replace(/_/g, ' ') : '—',
          ]),
        },
        'compliance-register'
      );
      toast.success('Compliance PDF report downloaded');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to generate PDF report');
    } finally {
      setExportingPdf(false);
    }
  };

  if (isDriverRole) {
    return (
      <div className="space-y-4">
        <EmptyState
          icon={FileCheck2}
          title="Driver Licence Compliance Lives in Your Driver Portal"
          description="View your NTSA driving licence expiry countdown, upload a renewed licence scan, and check manager review feedback directly in the Driver Portal."
          action={
            <Link to="/driver">
              <Button variant="emerald" size="sm">
                Open Driver Portal
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white font-display">Compliance Hub</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Automated 30-day warnings, expired alerts, and renewal approvals for vehicle insurance, NTSA inspections, and driving licences
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={scanMutation.isPending}
              onClick={() => scanMutation.mutate()}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
              <span>Run Compliance Scan</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!data || filteredObligations.length === 0}
              onClick={() => downloadComplianceCsv(filteredObligations, activeOrg?.name || 'FleetCore')}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!data || filteredObligations.length === 0 || exportingPdf}
              onClick={() => void handleExportPdf()}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingPdf ? 'Exporting...' : 'Export PDF'}</span>
            </Button>
            {canSubmit && (
              <Button
                variant="emerald"
                size="sm"
                disabled={selectableOptions.length === 0}
                onClick={() => openRenewalFor(null)}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Submit Renewal</span>
              </Button>
            )}
          </div>
        </div>
        <MaasaiDivider className="opacity-70" />
      </div>

      <QueryErrorBanner
        title="Unable to load compliance records"
        error={error}
        onRetry={() => void refetch()}
      />

      {/* 4 KPI Summary Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === 'EXPIRED' ? 'ALL' : 'EXPIRED');
            handleTabChange('register');
          }}
          className={`glass-panel rounded-xl p-4 text-left transition-colors cursor-pointer hover:border-white/25 ${
            activeTab === 'register' && statusFilter === 'EXPIRED' ? 'border-rose-400/50 bg-rose-500/[0.06]' : ''
          }`}
        >
          <div className="text-xs text-slate-400">Expired</div>
          <div className={`text-2xl font-bold font-mono-tabular mt-1 ${(summary?.expiredCount ?? 0) > 0 ? 'text-rose-400' : 'text-white'}`}>
            {summary?.expiredCount ?? '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Requires dispatch override</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === 'EXPIRING_SOON' ? 'ALL' : 'EXPIRING_SOON');
            handleTabChange('register');
          }}
          className={`glass-panel rounded-xl p-4 text-left transition-colors cursor-pointer hover:border-white/25 ${
            activeTab === 'register' && statusFilter === 'EXPIRING_SOON' ? 'border-amber-400/50 bg-amber-500/[0.06]' : ''
          }`}
        >
          <div className="text-xs text-slate-400">Expiring in 30 Days</div>
          <div className={`text-2xl font-bold font-mono-tabular mt-1 ${(summary?.expiringSoonCount ?? 0) > 0 ? 'text-amber-400' : 'text-white'}`}>
            {summary?.expiringSoonCount ?? '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Single 30-day warning window</div>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange('queue')}
          className={`glass-panel rounded-xl p-4 text-left transition-colors cursor-pointer hover:border-white/25 ${
            activeTab === 'queue' ? 'border-sky-400/50 bg-sky-500/[0.06]' : ''
          }`}
        >
          <div className="text-xs text-slate-400">Pending Review</div>
          <div className={`text-2xl font-bold font-mono-tabular mt-1 ${(summary?.pendingReviewCount ?? 0) > 0 ? 'text-sky-400' : 'text-white'}`}>
            {summary?.pendingReviewCount ?? '—'}
          </div>
          <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
            {summary ? `${summary.changesRequestedCount} awaiting resubmission` : 'Renewal queue'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === 'COMPLIANT' ? 'ALL' : 'COMPLIANT');
            handleTabChange('register');
          }}
          className={`glass-panel rounded-xl p-4 text-left transition-colors cursor-pointer hover:border-white/25 ${
            activeTab === 'register' && statusFilter === 'COMPLIANT' ? 'border-emerald-400/50 bg-emerald-500/[0.06]' : ''
          }`}
        >
          <div className="text-xs text-slate-400">Compliant</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">
            {summary?.validCount ?? '—'}
          </div>
          <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
            {summary ? `${summary.missingDateCount} date not set · ${summary.totalObligations} total` : 'Active obligations'}
          </div>
        </button>
      </div>

      {/* Segmented Tabs + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
          {(
            [
              { id: 'register', label: `Compliance Register (${data?.obligations.length ?? 0})` },
              { id: 'queue', label: `Review Queue (${summary?.pendingReviewCount ?? 0})` },
              { id: 'history', label: `Review History (${historyReviews.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabChange(tab.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'queue' ? (
          <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setQueueFilter('PENDING_REVIEW')}
              className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                queueFilter === 'PENDING_REVIEW' ? 'bg-white/15 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Pending Review
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('NEEDS_ACTION')}
              className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                queueFilter === 'NEEDS_ACTION' ? 'bg-white/15 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              All Open ({(summary?.pendingReviewCount ?? 0) + (summary?.changesRequestedCount ?? 0)})
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full lg:w-auto lg:min-w-[540px]">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <Input
                className="pl-9"
                placeholder="Search plate, driver, policy..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <SelectInput
              aria-label="Filter by document requirement"
              value={requirementFilter}
              onChange={(e) => setRequirementFilter(e.target.value)}
            >
              <option value="ALL">All Requirements</option>
              {COMPLIANCE_REQUIREMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {COMPLIANCE_REQUIREMENT_META[type].label}
                </option>
              ))}
            </SelectInput>
            {activeTab === 'register' ? (
              <SelectInput
                aria-label="Filter by expiry status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">All Statuses</option>
                <option value="EXPIRED">Expired</option>
                <option value="EXPIRING_SOON">Expiring in 30 Days</option>
                <option value="COMPLIANT">Compliant</option>
                <option value="NOT_SET">Not Set</option>
              </SelectInput>
            ) : (
              <div className="hidden sm:block" />
            )}
          </div>
        )}
      </div>

      {/* Main Content Table */}
      {isLoading ? (
        <div className="h-72 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : activeTab === 'register' ? (
        filteredObligations.length === 0 ? (
          <EmptyState
            icon={FileCheck2}
            title="No compliance obligations match"
            description="Adjust the search or status filter, or add vehicles and drivers to begin tracking expiry dates."
          />
        ) : (
          <GlassCard className="p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                    <th className="py-2.5 px-4 font-semibold">Asset</th>
                    <th className="py-2.5 px-4 font-semibold">Requirement</th>
                    <th className="py-2.5 px-4 font-semibold">Reference</th>
                    <th className="py-2.5 px-4 font-semibold">Expiry Date</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold">Review State</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredObligations.map((item) => (
                    <tr key={item.key} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-2.5 px-4">
                        <Link
                          to={assetDetailPath(item.assetType, item.assetId)}
                          className="font-semibold text-white hover:text-emerald-400 hover:underline font-mono-tabular"
                        >
                          {item.assetLabel}
                        </Link>
                        <div className="text-[11px] text-slate-400">
                          {item.assetType === 'VEHICLE' ? 'Vehicle' : 'Driver'}
                          {item.assetSublabel ? ` · ${item.assetSublabel}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-200 whitespace-nowrap">
                        {getRequirementMeta(item.requirementType).shortLabel}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                        {item.currentReference || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular text-slate-200 whitespace-nowrap">
                        <div>{item.currentExpiryDate || 'Not set'}</div>
                        <div className="text-[11px] text-slate-400">{item.expiryLabel}</div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusText status={toDisplayExpiryStatus(item.expiryStatus)} />
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {item.latestReview ? (
                          <div>
                            <StatusText status={item.latestReview.status} />
                            <div className="text-[11px] text-slate-400 font-mono-tabular">
                              {item.latestReview.status === 'PENDING_REVIEW'
                                ? `Proposed ${item.latestReview.proposedExpiryDate}`
                                : item.latestReview.reviewedAt
                                  ? new Date(item.latestReview.reviewedAt).toLocaleDateString()
                                  : new Date(item.latestReview.submittedAt).toLocaleDateString()}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2 justify-end">
                          {item.openReview?.status === 'PENDING_REVIEW' ? (
                            <Button
                              size="sm"
                              variant={canApprove ? 'primary' : 'outline'}
                              onClick={() => setActiveReview(item.openReview)}
                            >
                              {canApprove ? 'Review' : 'View'}
                            </Button>
                          ) : (
                            <>
                              {item.latestReview && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setActiveReview(item.latestReview)}
                                >
                                  View
                                </Button>
                              )}
                              {canSubmit && (
                                <Button
                                  size="sm"
                                  variant={item.expiryStatus === 'EXPIRED' ? 'danger' : 'outline'}
                                  onClick={() => openRenewalFor(item)}
                                >
                                  {item.openReview?.status === 'CHANGES_REQUESTED' ? 'Resubmit' : 'Submit Renewal'}
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        )
      ) : activeTab === 'queue' ? (
        queueReviews.length === 0 ? (
          <EmptyState
            icon={FileCheck2}
            title="Review queue is clear"
            description="Uploaded insurance policies, NTSA inspection certificates, and driver licences awaiting verification appear here."
          />
        ) : (
          <GlassCard className="p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                    <th className="py-2.5 px-4 font-semibold">Asset</th>
                    <th className="py-2.5 px-4 font-semibold">Requirement</th>
                    <th className="py-2.5 px-4 font-semibold">Expiry Change</th>
                    <th className="py-2.5 px-4 font-semibold">Submitted By</th>
                    <th className="py-2.5 px-4 font-semibold">Attachment</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {queueReviews.map((rev) => (
                    <tr key={rev.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-2.5 px-4">
                        <Link
                          to={assetDetailPath(rev.assetType, rev.assetId)}
                          className="font-semibold text-white hover:text-emerald-400 hover:underline font-mono-tabular"
                        >
                          {rev.assetLabel}
                        </Link>
                        {rev.assetSublabel && <div className="text-[11px] text-slate-400">{rev.assetSublabel}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-200 whitespace-nowrap">
                        {getRequirementMeta(rev.requirementType).shortLabel}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tabular whitespace-nowrap">
                        <span className="text-slate-400">{rev.previousExpiryDate || 'Not set'}</span>
                        <span className="text-slate-500 mx-1">→</span>
                        <span className="text-emerald-400 font-semibold">{rev.proposedExpiryDate}</span>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="text-slate-200">{rev.submittedByEmail || 'Unknown'}</div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">
                          {new Date(rev.submittedAt).toLocaleDateString()}
                          {rev.submittedByRole === 'DRIVER' ? ' · Driver Self-Upload' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-300 max-w-[180px] truncate">
                        {rev.document ? (
                          <span className="inline-flex items-center gap-1">
                            <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="truncate">{rev.document.fileName}</span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusText status={rev.status} />
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <Button
                          size="sm"
                          variant={rev.status === 'PENDING_REVIEW' && canApprove ? 'emerald' : 'outline'}
                          onClick={() => setActiveReview(rev)}
                        >
                          {rev.status === 'PENDING_REVIEW' && canApprove ? 'Inspect & Decide' : 'Inspect'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        )
      ) : historyReviews.length === 0 ? (
        <EmptyState
          icon={FileCheck2}
          title="No completed compliance reviews yet"
          description="Approved, rejected, and returned renewal submissions are logged here with reviewer decisions and dates."
        />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-2.5 px-4 font-semibold">Asset</th>
                  <th className="py-2.5 px-4 font-semibold">Requirement</th>
                  <th className="py-2.5 px-4 font-semibold">Decision</th>
                  <th className="py-2.5 px-4 font-semibold">Expiry Applied</th>
                  <th className="py-2.5 px-4 font-semibold">Reviewer</th>
                  <th className="py-2.5 px-4 font-semibold">Notes</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Record</th>
                </tr>
              </thead>
              <tbody>
                {historyReviews.map((rev) => (
                  <tr key={rev.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                    <td className="py-2.5 px-4">
                      <Link
                        to={assetDetailPath(rev.assetType, rev.assetId)}
                        className="font-semibold text-white hover:text-emerald-400 hover:underline font-mono-tabular"
                      >
                        {rev.assetLabel}
                      </Link>
                    </td>
                    <td className="py-2.5 px-4 text-slate-200 whitespace-nowrap">
                      {getRequirementMeta(rev.requirementType).shortLabel}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <StatusText status={rev.status} />
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-200 whitespace-nowrap">
                      {rev.approvedExpiryDate || rev.proposedExpiryDate}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="text-slate-200">{rev.reviewedByEmail || '—'}</div>
                      <div className="text-[11px] text-slate-400 font-mono-tabular">
                        {rev.reviewedAt ? new Date(rev.reviewedAt).toLocaleDateString() : '—'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 max-w-[240px] truncate">
                      {rev.reviewerNotes || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => setActiveReview(rev)}>
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      <ComplianceRenewalModal
        open={renewalOpen}
        onOpenChange={setRenewalOpen}
        target={renewalTarget}
        options={renewalTarget ? undefined : selectableOptions}
      />

      <ComplianceReviewDecisionModal
        open={Boolean(activeReview)}
        onOpenChange={(open) => {
          if (!open) setActiveReview(null);
        }}
        review={activeReview}
        canApprove={canApprove}
      />
    </div>
  );
}
