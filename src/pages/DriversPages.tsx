import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { ArrowLeft, FileCheck2, Plus, Search, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ComplianceRenewalModal,
  ComplianceReviewDecisionModal,
  type ComplianceRenewalTarget,
} from '../components/ComplianceModals.tsx';
import type {
  ComplianceOverviewResponse,
  ComplianceReviewRecord,
} from '../shared/compliance.ts';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

const driverFormSchema = z.object({
  fullName: z.string().min(2),
  phone: z.string().min(6),
  email: z.string().email().optional().or(z.literal('')),
  nationalId: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),
  licenceNumber: z.string().min(4),
  licenceClass: z.string().min(1),
  licenceExpiry: z.string().min(8),
});

export function DriversListPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['drivers', activeOrg?.id, search],
    queryFn: () => apiFetch<{ drivers: any[] }>(`/drivers?search=${encodeURIComponent(search)}`),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: scorecardData } = useQuery({
    queryKey: ['driver-scorecards', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        scorecards: Array<{
          driverId: string;
          overallScore: number;
          ecoScore: number;
          safetyScore: number;
          dvirPassRatePct: number;
          tier: 'ELITE' | 'SOLID' | 'COACHING';
        }>;
      }>('/analytics/driver-scorecards'),
    enabled: Boolean(activeOrg?.id),
  });
  const scorecardByDriver = new Map((scorecardData?.scorecards || []).map((s) => [s.driverId, s]));

  const syncScoresMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ updatedCount: number }>('/analytics/driver-scorecards/sync', { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(`Synced eco & safety scores for ${res.updatedCount} drivers`);
      qc.invalidateQueries({ queryKey: ['drivers'] });
      qc.invalidateQueries({ queryKey: ['driver-scorecards'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const form = useForm<z.infer<typeof driverFormSchema>>({
    resolver: zodResolver(driverFormSchema),
    defaultValues: {
      fullName: '',
      phone: '+254 7',
      email: '',
      licenceNumber: 'DL-KE-',
      licenceClass: 'BCE',
      licenceExpiry: '2027-06-30',
    },
  });

  const createMutation = useMutation({
    mutationFn: (vals: z.infer<typeof driverFormSchema>) =>
      apiFetch('/drivers', {
        method: 'POST',
        body: JSON.stringify({ ...vals, email: vals.email || null }),
      }),
    onSuccess: () => {
      toast.success('Driver registered');
      qc.invalidateQueries({ queryKey: ['drivers'] });
      setCreateOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const drivers = data?.drivers || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Driver Directory</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            {drivers.length} registered drivers · NTSA driving licence &amp; safety monitoring
          </p>
        </div>
        {can('drivers:write') && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={syncScoresMutation.isPending}
              onClick={() => syncScoresMutation.mutate()}
            >
              Sync Eco Scores
            </Button>
            <Button variant="emerald" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Register Driver</span>
            </Button>
          </div>
        )}
      </div>

      <GlassCard className="p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <Input
            className="pl-9"
            placeholder="Search driver name, phone, or NTSA licence..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </GlassCard>

      {isLoading ? (
        <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : drivers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No drivers registered"
          description="Register drivers to assign vehicles, verify NTSA licences, and dispatch trips."
        />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-3 px-4 font-semibold">Driver</th>
                  <th className="py-3 px-4 font-semibold">Phone</th>
                  <th className="py-3 px-4 font-semibold">NTSA Licence</th>
                  <th className="py-3 px-4 font-semibold text-right">Safety Score</th>
                  <th className="py-3 px-4 font-semibold">Availability</th>
                  <th className="py-3 px-4 font-semibold text-right">Profile</th>
                </tr>
              </thead>
              <tbody>
                {drivers.map((d) => {
                  const sc = scorecardByDriver.get(d.id);
                  return (
                    <tr key={d.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-3 px-4">
                        <Link to={`/app/drivers/${d.id}`} className="font-semibold text-white hover:text-emerald-400 hover:underline">
                          {d.fullName}
                        </Link>
                        <div className="text-slate-400">{d.email || 'No email'}</div>
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-200">{d.phone}</td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-300">
                        {d.licenceNumber} ({d.licenceClass}) · Exp {d.licenceExpiry}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular">
                        <div className="font-semibold text-emerald-400">{Number(d.safetyScore).toFixed(1)}%</div>
                        {sc && (
                          <div className="text-[11px] text-slate-400">
                            {sc.tier} · Eco {sc.ecoScore}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={d.availabilityStatus} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Link to={`/app/drivers/${d.id}`} className="text-emerald-400 font-semibold hover:text-emerald-300 hover:underline">
                          View Details
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Register Driver">
        <form onSubmit={form.handleSubmit((vals) => createMutation.mutate(vals))} className="space-y-3">
          <div>
            <FieldLabel>Full Name</FieldLabel>
            <Input {...form.register('fullName')} placeholder="e.g. Samuel Kiprop" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Phone</FieldLabel>
              <Input {...form.register('phone')} />
            </div>
            <div>
              <FieldLabel>National ID</FieldLabel>
              <Input {...form.register('nationalId')} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Licence Number</FieldLabel>
              <Input {...form.register('licenceNumber')} />
            </div>
            <div>
              <FieldLabel>Class</FieldLabel>
              <SelectInput {...form.register('licenceClass')}>
                <option>BCE</option>
                <option>CE</option>
                <option>B</option>
                <option>PSV</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Licence Expiry</FieldLabel>
              <Input type="date" {...form.register('licenceExpiry')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Emergency Contact Name</FieldLabel>
              <Input {...form.register('emergencyContactName')} />
            </div>
            <div>
              <FieldLabel>Emergency Contact Phone</FieldLabel>
              <Input {...form.register('emergencyContactPhone')} />
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="emerald" disabled={createMutation.isPending}>
              Register Driver
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function DriverDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { activeOrg, apiFetch, can } = useAuth();
  const [renewalTarget, setRenewalTarget] = useState<ComplianceRenewalTarget | null>(null);
  const [activeReview, setActiveReview] = useState<ComplianceReviewRecord | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['driver-detail', activeOrg?.id, id],
    queryFn: () => apiFetch<any>(`/drivers/${id}`),
    enabled: Boolean(activeOrg?.id && id),
  });

  const { data: complianceData } = useQuery({
    queryKey: ['compliance-asset', activeOrg?.id, 'DRIVER', id],
    queryFn: () => apiFetch<ComplianceOverviewResponse>(`/compliance/asset/DRIVER/${id}`),
    enabled: Boolean(activeOrg?.id && id),
  });

  if (isLoading || !data) {
    return <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />;
  }

  const d = data.driver;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => navigate('/app/drivers')}>
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-white font-display">{d.fullName}</h1>
          <p className="text-xs text-slate-300">
            Licence {d.licenceNumber} ({d.licenceClass}) · <StatusText status={d.availabilityStatus} />
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <GlassCard>
          <div className="text-xs text-slate-400">Safety Score</div>
          <div className="text-2xl font-bold font-mono-tabular text-emerald-400 mt-1">{Number(d.safetyScore).toFixed(1)}%</div>
        </GlassCard>
        <GlassCard>
          <div className="text-xs text-slate-400">Completed Trips</div>
          <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
            {data.stats.completedTrips} / {data.stats.totalTrips}
          </div>
        </GlassCard>
        <GlassCard>
          <div className="text-xs text-slate-400">Distance Logged</div>
          <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
            {data.stats.totalDistanceKm.toLocaleString()} km
          </div>
        </GlassCard>
      </div>

      {(() => {
        const ob = complianceData?.obligations?.[0];
        const isDriverSelf = activeOrg?.role === 'DRIVER';
        const displayStatus = ob
          ? ob.expiryStatus === 'VALID'
            ? 'COMPLIANT'
            : ob.expiryStatus === 'NONE'
              ? 'NOT_SET'
              : ob.expiryStatus
          : 'NOT_SET';
        return (
          <GlassCard className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-white">Driving Licence Compliance</h2>
                  <p className="text-xs text-slate-400">
                    NTSA licence validity and renewal verification · Approval updates licence expiry automatically
                  </p>
                </div>
              </div>
              {!isDriverSelf && (
                <Link
                  to={`/app/compliance?q=${encodeURIComponent(d.fullName)}`}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline whitespace-nowrap shrink-0"
                >
                  Open Compliance Hub
                </Link>
              )}
            </div>
            {ob ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/10 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular font-semibold text-white">
                      {d.licenceNumber} (Class {d.licenceClass})
                    </span>
                    <StatusText status={displayStatus} />
                    {ob.latestReview && (
                      <span className="text-[11px] text-slate-400">
                        · Review: <StatusText status={ob.latestReview.status} />
                      </span>
                    )}
                  </div>
                  <div className="text-slate-300 font-mono-tabular">
                    Expiry: {ob.currentExpiryDate || 'Not set'} · {ob.expiryLabel}
                  </div>
                  {ob.latestReview?.reviewerNotes && (
                    <div className="text-[11px] text-amber-200/90">
                      Reviewer note: {ob.latestReview.reviewerNotes}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {ob.openReview?.status === 'PENDING_REVIEW' ? (
                    <Button
                      size="sm"
                      variant={can('compliance:approve') ? 'primary' : 'outline'}
                      onClick={() => setActiveReview(ob.openReview)}
                    >
                      {can('compliance:approve') ? 'Review Renewal' : 'View Pending'}
                    </Button>
                  ) : (
                    <>
                      {ob.latestReview && (
                        <Button size="sm" variant="ghost" onClick={() => setActiveReview(ob.latestReview)}>
                          History
                        </Button>
                      )}
                      {!isDriverSelf && can('documents:write') && (
                        <Button
                          size="sm"
                          variant={ob.expiryStatus === 'EXPIRED' ? 'danger' : 'outline'}
                          onClick={() =>
                            setRenewalTarget({
                              assetType: 'DRIVER',
                              assetId: d.id,
                              assetLabel: d.fullName,
                              requirementType: 'DRIVER_LICENCE',
                              currentExpiryDate: ob.currentExpiryDate,
                              currentReference: ob.currentReference,
                            })
                          }
                        >
                          {ob.openReview?.status === 'CHANGES_REQUESTED' ? 'Resubmit' : 'Submit Renewal'}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-400 pt-1">Loading licence compliance status...</div>
            )}
          </GlassCard>
        );
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard>
          <h2 className="text-base font-bold text-white mb-3">Driver Profile &amp; Emergency Contact</h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Phone</span>
              <span className="font-mono-tabular font-medium text-white">{d.phone}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">National ID</span>
              <span className="font-mono-tabular font-medium text-white">{d.nationalId || 'Not recorded'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Licence Expiry</span>
              <span className="font-mono-tabular font-medium text-white">{d.licenceExpiry}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Emergency Contact</span>
              <span className="font-medium text-white">
                {d.emergencyContactName || 'N/A'} · {d.emergencyContactPhone || ''}
              </span>
            </div>
          </div>
        </GlassCard>

        <GlassCard>
          <h2 className="text-base font-bold text-white mb-3">Assigned Vehicles &amp; Trip History</h2>
          {!(data.trips?.length) ? (
            <p className="text-xs text-slate-400">No trips recorded for this driver yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {(data.trips || []).slice(0, 6).map((t: any) => (
                <div key={t.id} className="flex items-center justify-between py-1.5 border-b border-white/10">
                  <Link to={`/app/trips/${t.id}`} className="font-mono-tabular font-semibold text-emerald-400 hover:text-emerald-300 hover:underline">
                    {t.tripCode} · {t.departureLocation} → {t.destination}
                  </Link>
                  <StatusText status={t.status} />
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
      <ComplianceRenewalModal
        open={Boolean(renewalTarget)}
        onOpenChange={(open) => {
          if (!open) setRenewalTarget(null);
        }}
        target={renewalTarget}
      />
      <ComplianceReviewDecisionModal
        open={Boolean(activeReview)}
        onOpenChange={(open) => {
          if (!open) setActiveReview(null);
        }}
        review={activeReview}
        canApprove={can('compliance:approve')}
      />
    </div>
  );
}
