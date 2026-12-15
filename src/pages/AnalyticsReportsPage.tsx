import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { AlertTriangle, ArrowUpRight, Download, Eye, FileText, Printer, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { FleetCoreLogo } from '../components/FleetCoreLogo.tsx';
import { useCardNavigate } from '../lib/navigation.ts';
import { downloadFleetReportPdf } from '../lib/reportPdf.ts';
import {
  evaluateDocumentExpiry,
  normalizeDocumentMime,
  parseCsvPreview,
  type CsvPreviewData,
} from '../shared/documents.ts';
import { formatMoney } from '../shared/rbac.ts';
import { Button, EmptyState, FieldLabel, GlassCard, Input, Modal, SelectInput } from '../components/ui/primitives.tsx';
import { ComplianceAnalyticsCard } from '../components/ComplianceAnalyticsCard.tsx';

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
  boxShadow: '0 16px 32px rgba(0, 0, 0, 0.5)',
};

export function AnalyticsPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const cardNavigate = useCardNavigate();
  const [vehicleId, setVehicleId] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-an', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['analytics-full', activeOrg?.id, vehicleId, expenseCategory, from, to],
    queryFn: () =>
      apiFetch<any>(
        `/analytics/overview?vehicleId=${vehicleId}&expenseCategory=${encodeURIComponent(expenseCategory)}&from=${from}&to=${to}`
      ),
    enabled: Boolean(activeOrg?.id),
  });

  const scorecardsQuery = useQuery({
    queryKey: ['driver-scorecards', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        scorecards: Array<{
          driverId: string;
          fullName: string;
          licenceNumber: string;
          overallScore: number;
          ecoScore: number;
          safetyScore: number;
          complianceScore: number;
          completedTrips: number;
          totalDistanceKm: number;
          avgKmPerL: number | null;
          dvirPassRatePct: number;
          incidentCount: number;
          telematicsAlertCount: number;
          tier: 'ELITE' | 'SOLID' | 'COACHING';
        }>;
        summary: {
          driverCount: number;
          avgFleetScore: number;
          eliteCount: number;
          coachingCount: number;
        };
      }>('/analytics/driver-scorecards'),
    enabled: Boolean(activeOrg?.id) && can('drivers:read'),
  });

  const syncScorecardsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ updatedCount: number }>('/analytics/driver-scorecards/sync', { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(`Synced eco & safety scores for ${res.updatedCount} drivers`);
      qc.invalidateQueries({ queryKey: ['driver-scorecards'] });
      qc.invalidateQueries({ queryKey: ['drivers'] });
      qc.invalidateQueries({ queryKey: ['analytics-full'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const currency = activeOrg?.currency || 'KES';
  const vehiclePerformance = Array.isArray(data?.vehiclePerformance) ? data.vehiclePerformance : [];
  const mostExpensiveVehicles = Array.isArray(data?.mostExpensiveVehicles) ? data.mostExpensiveVehicles : [];
  const driverPerformance = Array.isArray(data?.driverPerformance) ? data.driverPerformance : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-white font-display">Analytics &amp; Business Intelligence</h1>
        <p className="text-xs text-slate-300 mt-0.5">
          Real PostgreSQL aggregations across cost per kilometre, fuel efficiency, downtime, compliance turnaround, and driver performance
        </p>
      </div>

      {/* Filters */}
      <GlassCard className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <FieldLabel>Vehicle</FieldLabel>
            <SelectInput value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">All Fleet Vehicles</option>
              {(vehData?.vehicles || []).map((v) => (
                <option key={v.id} value={v.id}>{v.registrationNumber}</option>
              ))}
            </SelectInput>
          </div>
          <div>
            <FieldLabel>Expense Category</FieldLabel>
            <SelectInput value={expenseCategory} onChange={(e) => setExpenseCategory(e.target.value)}>
              <option value="ALL">All Categories</option>
              <option value="Fuel">Fuel</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Tolls">Tolls</option>
              <option value="Insurance">Insurance</option>
              <option value="Driver allowances">Driver allowances</option>
            </SelectInput>
          </div>
          <div>
            <FieldLabel>From Date</FieldLabel>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <FieldLabel>To Date</FieldLabel>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </GlassCard>

      {error ? (
        <EmptyState
          icon={AlertTriangle}
          title="Unable to load fleet analytics"
          description={(error as Error).message}
        />
      ) : isLoading || !data || typeof data !== 'object' ? (
        <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <GlassCard>
              <h2 className="text-base font-bold text-white mb-3">Fuel Efficiency by Vehicle (km/L)</h2>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={vehiclePerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.09)" />
                    <XAxis
                      dataKey="registrationNumber"
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#94A3B8' }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      itemStyle={{ color: '#F8FAFC' }}
                      labelStyle={{ color: '#94A3B8' }}
                      cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                    />
                    <Bar dataKey="avgEfficiencyKmPerL" name="Avg km/L" fill="#10B981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </GlassCard>

            <GlassCard>
              <h2 className="text-base font-bold text-white mb-3">Most Expensive Vehicles to Operate</h2>
              <div className="space-y-2.5 text-xs">
                {mostExpensiveVehicles.length === 0 ? (
                  <p className="text-slate-400 py-4">No vehicle operating cost records match the current filters.</p>
                ) : (
                  mostExpensiveVehicles.map((v: any) => (
                    <div
                      key={v.vehicleId}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        cardNavigate(`/app/vehicles/${v.vehicleId}`, 'vehicles:read', 'Fleet Vehicles')
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          cardNavigate(`/app/vehicles/${v.vehicleId}`, 'vehicles:read', 'Fleet Vehicles');
                        }
                      }}
                      className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex items-center justify-between hover:bg-white/[0.08] hover:border-white/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 group"
                    >
                      <div>
                        <div className="font-mono-tabular font-bold text-emerald-400 flex items-center gap-1.5">
                          <span>{v.registrationNumber}</span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
                        </div>
                        <div className="text-slate-300">
                          {v.name} · {v.downtimeHours}h downtime · {v.avgCostPerKm ? `${currency} ${v.avgCostPerKm}/km` : 'No fuel km/L'}
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular font-bold text-white">
                        {formatMoney(v.totalOperatingCost, currency)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </GlassCard>
          </div>

          <ComplianceAnalyticsCard
            vehicleId={vehicleId}
            from={from}
            to={to}
            selectedVehicleLabel={
              vehicleId
                ? (vehData?.vehicles || []).find((v) => v.id === vehicleId)?.registrationNumber
                : undefined
            }
          />

          <GlassCard>
            <h2 className="text-base font-bold text-white mb-3">Driver Performance Leaderboard</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-3">Driver</th>
                    <th className="py-2 pr-3 text-right">Completed Trips</th>
                    <th className="py-2 pr-3 text-right">Distance Logged</th>
                    <th className="py-2 text-right">Safety Score</th>
                  </tr>
                </thead>
                <tbody>
                  {driverPerformance.map((d: any) => (
                    <tr key={d.driverId} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-2.5 pr-3 font-semibold text-white">{d.fullName}</td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-200">{d.completedTrips} / {d.tripCount}</td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-200">{d.distanceKm.toLocaleString()} km</td>
                      <td className="py-2.5 text-right font-mono-tabular font-semibold text-emerald-400">{Number(d.safetyScore || 0).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>

          {can('drivers:read') && (
            <GlassCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">Driver Eco-Driving &amp; Safety Scorecards</h2>
                  <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                    Fleet avg {scorecardsQuery.data?.summary.avgFleetScore ?? 0}/100 ·{' '}
                    {scorecardsQuery.data?.summary.eliteCount ?? 0} Elite ·{' '}
                    {scorecardsQuery.data?.summary.coachingCount ?? 0} Coaching
                  </p>
                </div>
                {can('drivers:write') && (
                  <Button
                    size="sm"
                    variant="emerald"
                    disabled={syncScorecardsMutation.isPending}
                    onClick={() => syncScorecardsMutation.mutate()}
                  >
                    Sync Scores to Driver Profiles
                  </Button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3">Driver</th>
                      <th className="py-2 pr-3">Tier</th>
                      <th className="py-2 pr-3 text-right">Overall</th>
                      <th className="py-2 pr-3 text-right">Eco</th>
                      <th className="py-2 pr-3 text-right">Safety</th>
                      <th className="py-2 pr-3 text-right">Compliance</th>
                      <th className="py-2 pr-3 text-right">Fuel km/L</th>
                      <th className="py-2 text-right">DVIR Pass</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(scorecardsQuery.data?.scorecards || []).map((sc) => (
                      <tr key={sc.driverId} className="border-b border-white/10 hover:bg-white/[0.04]">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-white">{sc.fullName}</div>
                          <div className="font-mono-tabular text-[11px] text-slate-400">{sc.licenceNumber}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-semibold">
                          <span
                            className={
                              sc.tier === 'ELITE'
                                ? 'text-emerald-400'
                                : sc.tier === 'SOLID'
                                  ? 'text-sky-300'
                                  : 'text-amber-300'
                            }
                          >
                            {sc.tier}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular font-bold text-white">
                          {sc.overallScore}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular text-emerald-300">{sc.ecoScore}</td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular text-sky-300">{sc.safetyScore}</td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-200">{sc.complianceScore}</td>
                        <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-200">
                          {sc.avgKmPerL !== null ? `${sc.avgKmPerL} km/L` : '—'}
                        </td>
                        <td className="py-2.5 text-right font-mono-tabular text-slate-200">{sc.dvirPassRatePct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassCard>
          )}
        </>
      )}
    </div>
  );
}

const REPORT_TYPES = [
  { key: 'vehicles', label: 'Vehicle Registry & Compliance' },
  { key: 'drivers', label: 'Drivers & NTSA Licences' },
  { key: 'trips', label: 'Trips & Dispatch Performance' },
  { key: 'fuel', label: 'Fuel Consumption & Efficiency' },
  { key: 'expenses', label: 'Operational Expenses' },
  { key: 'maintenance', label: 'Maintenance & Workshop' },
  { key: 'inspections', label: 'Vehicle Safety Inspections' },
  { key: 'performance', label: 'Fleet Performance Summary' },
];

interface DocumentPreviewState {
  doc: any;
  loading: boolean;
  error: string | null;
  mimeType: string;
  objectUrl: string | null;
  csvData: CsvPreviewData | null;
  textContent: string | null;
}

export function ReportsDocumentsPage() {
  const { activeOrg, apiFetch, token, can } = useAuth();
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewReport, setPreviewReport] = useState<{
    type?: string;
    title: string;
    organizationName: string;
    generatedAt: string;
    headers: string[];
    rows: any[][];
  } | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docEntityType, setDocEntityType] = useState('ORGANIZATION');
  const [docExpiryDate, setDocExpiryDate] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docPreview, setDocPreview] = useState<DocumentPreviewState | null>(null);
  const [deletingDoc, setDeletingDoc] = useState<any | null>(null);

  useEffect(() => {
    const activeUrl = docPreview?.objectUrl;
    return () => {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [docPreview?.objectUrl]);

  const { data: docsData } = useQuery({
    queryKey: ['documents', activeOrg?.id],
    queryFn: () => apiFetch<{ documents: any[] }>('/documents'),
    enabled: Boolean(activeOrg?.id) && can('documents:read'),
  });

  const downloadCsv = async (type: string) => {
    try {
      const csvText = await apiFetch<string>(`/reports/export?type=${type}&format=csv`);
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fleetcore-${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${type} CSV`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const openReportPreview = async (type: string) => {
    try {
      const payload = await apiFetch<any>(`/reports/export?type=${type}&format=pdf`);
      setPreviewReport({ ...payload, type });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const downloadBrandedPdf = async (type: string) => {
    setExportingKey(type);
    try {
      const payload = await apiFetch<any>(`/reports/export?type=${type}&format=pdf`);
      await downloadFleetReportPdf({ ...payload, type }, type);
      toast.success(`Downloaded branded ${type} PDF`);
    } catch (err: any) {
      toast.error(err.message || 'Unable to generate PDF');
    } finally {
      setExportingKey(null);
    }
  };

  const uploadDocMutation = useMutation({
    mutationFn: async () => {
      if (!docFile) throw new Error('Select a file first');
      if (docFile.size > 2 * 1024 * 1024) throw new Error('Maximum file size is 2 MB');
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(docFile);
      });
      return apiFetch('/documents', {
        method: 'POST',
        body: JSON.stringify({
          entityType: docEntityType,
          entityId: activeOrg?.id || 'org',
          title: docTitle.trim() || docFile.name,
          fileName: docFile.name,
          mimeType: docFile.type || 'application/pdf',
          dataBase64: base64,
          expiryDate: docExpiryDate || null,
        }),
      });
    },
    onSuccess: () => {
      toast.success('Document uploaded securely');
      qc.invalidateQueries({ queryKey: ['documents'] });
      setDocTitle('');
      setDocExpiryDate('');
      setDocFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteDocMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Document removed from vault');
      setDeletingDoc(null);
      qc.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openDocumentPreview = async (doc: any) => {
    const mimeType = normalizeDocumentMime(doc.mimeType);
    setDocPreview({
      doc,
      loading: true,
      error: null,
      mimeType,
      objectUrl: null,
      csvData: null,
      textContent: null,
    });
    try {
      const res = await fetch(`/api/v1/documents/${doc.id}/preview`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-organization-id': activeOrg?.id || '',
        },
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || 'Preview unavailable');
      }
      const blob = await res.blob();
      if (mimeType === 'text/csv' || mimeType === 'application/vnd.ms-excel') {
        const text = await blob.text();
        setDocPreview({
          doc,
          loading: false,
          error: null,
          mimeType,
          objectUrl: null,
          csvData: parseCsvPreview(text, 100),
          textContent: null,
        });
      } else if (mimeType === 'text/plain') {
        const text = await blob.text();
        setDocPreview({
          doc,
          loading: false,
          error: null,
          mimeType,
          objectUrl: null,
          csvData: null,
          textContent: text.slice(0, 40_000),
        });
      } else {
        const url = URL.createObjectURL(blob);
        setDocPreview({
          doc,
          loading: false,
          error: null,
          mimeType,
          objectUrl: url,
          csvData: null,
          textContent: null,
        });
      }
    } catch (err: any) {
      setDocPreview({
        doc,
        loading: false,
        error: err.message || 'Unable to load preview',
        mimeType,
        objectUrl: null,
        csvData: null,
        textContent: null,
      });
    }
  };

  const downloadAuthorizedDoc = async (doc: any) => {
    try {
      const res = await fetch(`/api/v1/documents/${doc.id}/download`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-organization-id': activeOrg?.id || '',
        },
      });
      if (!res.ok) throw new Error('Download denied');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white font-display">Reports &amp; Document Vault</h1>
        <p className="text-xs text-slate-300 mt-0.5">
          Export verified operational datasets as CSV or branded A4 PDF, and track compliance certificates with expiry alerts
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        {REPORT_TYPES.map((rep) => (
          <GlassCard key={rep.key} className="flex flex-col justify-between gap-4">
            <div>
              <FileText className="w-5 h-5 text-emerald-400 mb-2" />
              <div className="text-sm font-bold text-white">{rep.label}</div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" className="flex-1 whitespace-nowrap" onClick={() => downloadCsv(rep.key)}>
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>CSV</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="px-2.5 shrink-0"
                title={`Preview ${rep.label}`}
                onClick={() => openReportPreview(rep.key)}
              >
                <Eye className="w-3.5 h-3.5" />
              </Button>
              <Button
                variant="emerald"
                size="sm"
                className="flex-1 whitespace-nowrap"
                disabled={exportingKey === rep.key}
                onClick={() => downloadBrandedPdf(rep.key)}
              >
                <Printer className="w-3.5 h-3.5 shrink-0" />
                <span>{exportingKey === rep.key ? 'Saving...' : 'PDF'}</span>
              </Button>
            </div>
          </GlassCard>
        ))}
      </div>

      {previewReport && (
        <GlassCard className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4 print:border-slate-300">
            <div className="flex items-center gap-3 min-w-0">
              <FleetCoreLogo size="xs" showWordmark={false} />
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-white print:text-slate-900 truncate">{previewReport.title}</h2>
                <p className="text-xs text-slate-400 print:text-slate-600 font-mono-tabular">
                  {previewReport.organizationName} · Generated {new Date(previewReport.generatedAt).toLocaleString()} · {previewReport.rows.length} records
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 no-print shrink-0">
              <Button
                size="sm"
                variant="emerald"
                disabled={exportingKey === 'preview'}
                onClick={async () => {
                  setExportingKey('preview');
                  try {
                    await downloadFleetReportPdf(previewReport, previewReport.type);
                    toast.success('Branded A4 PDF downloaded');
                  } catch (err: any) {
                    toast.error(err.message || 'Unable to generate PDF');
                  } finally {
                    setExportingKey(null);
                  }
                }}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{exportingKey === 'preview' ? 'Saving...' : 'Download PDF'}</span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                Print
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPreviewReport(null)}>
                Close
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/15 text-slate-300 print:border-slate-300 print:text-slate-700">
                  {(Array.isArray(previewReport.headers) ? previewReport.headers : []).map((h) => (
                    <th key={h} className="py-2 pr-3 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(previewReport.rows) ? previewReport.rows : []).map((row, rIdx) => (
                  <tr key={rIdx} className="border-b border-white/10 print:border-slate-200">
                    {(Array.isArray(row) ? row : []).map((cell, cIdx) => (
                      <td key={cIdx} className="py-2 pr-3 font-mono-tabular text-slate-200 print:text-slate-900">
                        {String(cell ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {/* Document Vault */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 no-print">
        {can('documents:write') && (
          <GlassCard className="lg:col-span-4 space-y-3">
            <h2 className="text-base font-bold text-white">Upload Compliance Document</h2>
            <p className="text-xs text-slate-400">PDF, JPG, PNG, WEBP, CSV, or TXT up to 2 MB</p>
            <div>
              <FieldLabel>Document Title</FieldLabel>
              <Input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="e.g. NTSA Inspection Certificate" />
            </div>
            <div>
              <FieldLabel>Category</FieldLabel>
              <SelectInput value={docEntityType} onChange={(e) => setDocEntityType(e.target.value)}>
                <option value="ORGANIZATION">Organization Compliance</option>
                <option value="VEHICLE">Vehicle Document</option>
                <option value="DRIVER">Driver Licence / ID</option>
                <option value="INSURANCE">Insurance Policy</option>
                <option value="MAINTENANCE">Maintenance Record</option>
                <option value="EXPENSE">Expense Receipt</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Expiry Date (Optional)</FieldLabel>
              <Input
                type="date"
                value={docExpiryDate}
                onChange={(e) => setDocExpiryDate(e.target.value)}
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Documents expiring within 30 days automatically trigger compliance watchdog alerts.
              </p>
            </div>
            <div>
              <FieldLabel>Select File</FieldLabel>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.txt"
                onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                className="text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-white/15 file:bg-white/10 file:text-slate-100 hover:file:bg-white/15 cursor-pointer"
              />
            </div>
            <Button
              variant="emerald"
              className="w-full"
              disabled={!docFile || uploadDocMutation.isPending}
              onClick={() => uploadDocMutation.mutate()}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadDocMutation.isPending ? 'Uploading...' : 'Upload to Vault'}</span>
            </Button>
          </GlassCard>
        )}

        <GlassCard className={can('documents:write') ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-white">Stored Organization Documents</h2>
            <span className="text-xs text-slate-400 font-mono-tabular">
              {(docsData?.documents || []).length} stored
            </span>
          </div>
          {(docsData?.documents || []).length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No documents uploaded yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {(docsData?.documents || []).map((doc) => {
                const expiry = evaluateDocumentExpiry(doc.expiryDate);
                const expiryTone =
                  expiry.status === 'EXPIRED'
                    ? 'text-rose-400 font-semibold'
                    : expiry.status === 'EXPIRING_SOON'
                      ? 'text-amber-400 font-semibold'
                      : expiry.status === 'VALID'
                        ? 'text-emerald-400 font-medium'
                        : 'text-slate-500';
                return (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-white/[0.04] border border-white/12"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold text-white truncate">{doc.title}</div>
                      <div className="text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-slate-300 uppercase tracking-wide text-[11px]">{doc.entityType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[220px]">{doc.fileName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{(Number(doc.fileSizeBytes || 0) / 1024).toFixed(1)} KB</span>
                        {expiry.status !== 'NONE' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={expiryTone}>{expiry.label}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => openDocumentPreview(doc)}>
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => downloadAuthorizedDoc(doc)}>
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </Button>
                      {can('documents:write') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 px-2.5"
                          title={`Delete ${doc.title}`}
                          onClick={() => setDeletingDoc(doc)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Inline Document Preview Modal */}
      <Modal
        open={Boolean(docPreview)}
        onOpenChange={(open) => {
          if (!open) setDocPreview(null);
        }}
        title={docPreview?.doc?.title || 'Document Preview'}
        description={
          docPreview?.doc
            ? `${docPreview.doc.entityType} · ${docPreview.doc.fileName}${
                docPreview.doc.expiryDate ? ` · Expires ${docPreview.doc.expiryDate}` : ''
              }`
            : undefined
        }
        maxWidthClass="max-w-4xl"
      >
        {docPreview?.loading && (
          <div className="py-16 text-center text-xs text-slate-300">Loading authorized document preview...</div>
        )}
        {docPreview?.error && (
          <div className="py-10 text-center space-y-3">
            <p className="text-xs text-rose-300">{docPreview.error}</p>
            <Button size="sm" variant="outline" onClick={() => docPreview.doc && downloadAuthorizedDoc(docPreview.doc)}>
              <Download className="w-3.5 h-3.5" />
              <span>Download Instead</span>
            </Button>
          </div>
        )}
        {docPreview && !docPreview.loading && !docPreview.error && (
          <div className="space-y-3">
            {docPreview.mimeType.startsWith('image/') && docPreview.objectUrl && (
              <div className="rounded-xl bg-slate-950/70 border border-white/10 p-2 flex justify-center">
                <img
                  src={docPreview.objectUrl}
                  alt={docPreview.doc.title}
                  className="max-h-[65vh] w-auto object-contain rounded-lg"
                />
              </div>
            )}
            {docPreview.mimeType === 'application/pdf' && docPreview.objectUrl && (
              <iframe
                src={docPreview.objectUrl}
                title={docPreview.doc.title}
                className="w-full h-[68vh] rounded-xl border border-white/10 bg-white"
              />
            )}
            {docPreview.csvData && (
              <div className="overflow-auto max-h-[60vh] rounded-xl border border-white/10 bg-slate-950/60 p-3">
                {docPreview.csvData.headers.length === 0 ? (
                  <p className="text-xs text-slate-400">CSV file is empty.</p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/15 text-slate-300">
                        {docPreview.csvData.headers.map((h, i) => (
                          <th key={i} className="py-1.5 pr-3 font-semibold whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {docPreview.csvData.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="border-b border-white/10">
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="py-1.5 pr-3 font-mono-tabular text-slate-200 whitespace-nowrap">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {docPreview.csvData.truncated && (
                  <p className="text-[11px] text-amber-300 mt-2">
                    Showing first 100 rows. Download the file to view all rows.
                  </p>
                )}
              </div>
            )}
            {docPreview.textContent !== null && (
              <pre className="overflow-auto max-h-[60vh] rounded-xl border border-white/10 bg-slate-950/60 p-3 text-xs font-mono-tabular text-slate-200 whitespace-pre-wrap">
                {docPreview.textContent}
              </pre>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => downloadAuthorizedDoc(docPreview.doc)}>
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </Button>
              <Button size="sm" variant="emerald" onClick={() => setDocPreview(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Document Confirmation Modal */}
      <Modal
        open={Boolean(deletingDoc)}
        onOpenChange={(open) => {
          if (!open) setDeletingDoc(null);
        }}
        title="Delete Compliance Document"
        description="This permanently removes the file from your organization vault and records an audit entry."
      >
        {deletingDoc && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200">
              <div className="font-semibold text-white">{deletingDoc.title}</div>
              <div className="text-rose-200/80 font-mono-tabular mt-0.5">{deletingDoc.fileName}</div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDeletingDoc(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={deleteDocMutation.isPending}
                onClick={() => deleteDocMutation.mutate(deletingDoc.id)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deleteDocMutation.isPending ? 'Deleting...' : 'Delete Permanently'}</span>
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
