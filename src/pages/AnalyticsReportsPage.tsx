import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { AlertTriangle, ArrowUpRight, Download, FileText, Printer, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useCardNavigate } from '../lib/navigation.ts';
import { formatMoney } from '../shared/rbac.ts';
import { Button, EmptyState, FieldLabel, GlassCard, Input, SelectInput } from '../components/ui/primitives.tsx';

const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
  boxShadow: '0 16px 32px rgba(0, 0, 0, 0.5)',
};

export function AnalyticsPage() {
  const { activeOrg, apiFetch } = useAuth();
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

  const currency = activeOrg?.currency || 'KES';
  const vehiclePerformance = Array.isArray(data?.vehiclePerformance) ? data.vehiclePerformance : [];
  const mostExpensiveVehicles = Array.isArray(data?.mostExpensiveVehicles) ? data.mostExpensiveVehicles : [];
  const driverPerformance = Array.isArray(data?.driverPerformance) ? data.driverPerformance : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-white font-display">Analytics &amp; Business Intelligence</h1>
        <p className="text-xs text-slate-300 mt-0.5">
          Real PostgreSQL aggregations across cost per kilometre, fuel efficiency, downtime, and driver performance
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

export function ReportsDocumentsPage() {
  const { activeOrg, apiFetch, token, can } = useAuth();
  const qc = useQueryClient();
  const [previewReport, setPreviewReport] = useState<{ title: string; organizationName: string; generatedAt: string; headers: string[]; rows: any[][] } | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docEntityType, setDocEntityType] = useState('ORGANIZATION');
  const [docFile, setDocFile] = useState<File | null>(null);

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

  const openPdfView = async (type: string) => {
    try {
      const payload = await apiFetch<any>(`/reports/export?type=${type}&format=pdf`);
      setPreviewReport(payload);
    } catch (err: any) {
      toast.error(err.message);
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
          title: docTitle || docFile.name,
          fileName: docFile.name,
          mimeType: docFile.type || 'application/pdf',
          dataBase64: base64,
        }),
      });
    },
    onSuccess: () => {
      toast.success('Document uploaded securely');
      qc.invalidateQueries({ queryKey: ['documents'] });
      setDocTitle('');
      setDocFile(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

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
          Export verified operational datasets as CSV or print-ready PDF, and store compliance certificates
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        {REPORT_TYPES.map((rep) => (
          <GlassCard key={rep.key} className="flex flex-col justify-between gap-4">
            <div>
              <FileText className="w-5 h-5 text-emerald-400 mb-2" />
              <div className="text-sm font-bold text-white">{rep.label}</div>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="flex-1" onClick={() => downloadCsv(rep.key)}>
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </Button>
              <Button variant="emerald" size="sm" className="flex-1" onClick={() => openPdfView(rep.key)}>
                <Printer className="w-3.5 h-3.5" />
                <span>PDF</span>
              </Button>
            </div>
          </GlassCard>
        ))}
      </div>

      {previewReport && (
        <GlassCard className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-white/15 pb-4 print:border-slate-300">
            <div>
              <h2 className="text-lg font-bold text-white print:text-slate-900">{previewReport.title}</h2>
              <p className="text-xs text-slate-400 print:text-slate-600">
                {previewReport.organizationName} · Generated {new Date(previewReport.generatedAt).toLocaleString()}
              </p>
            </div>
            <div className="flex gap-2 no-print">
              <Button size="sm" variant="emerald" onClick={() => window.print()}>
                Print / Save PDF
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
                    <th key={h} className="py-2 pr-3 font-semibold">{h}</th>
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
            <p className="text-xs text-slate-400">PDF, JPG, PNG, WEBP, or CSV up to 2 MB</p>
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
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Select File</FieldLabel>
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.csv"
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
              <span>Upload to Vault</span>
            </Button>
          </GlassCard>
        )}

        <GlassCard className={can('documents:write') ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <h2 className="text-base font-bold text-white mb-3">Stored Organization Documents</h2>
          {(docsData?.documents || []).length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No documents uploaded yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {(docsData?.documents || []).map((doc) => (
                <div key={doc.id} className="flex items-center justify-between p-3 rounded-lg bg-white/[0.04] border border-white/12">
                  <div>
                    <div className="font-semibold text-white">{doc.title}</div>
                    <div className="text-slate-400 font-mono-tabular">
                      {doc.fileName} · {(doc.fileSizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => downloadAuthorizedDoc(doc)}>
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  );
}
