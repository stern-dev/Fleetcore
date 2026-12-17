import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, CheckCircle2, Compass, Play, Plus, Printer, Route, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useOfflineSync } from '../context/OfflineSyncContext.tsx';
import { isOfflineNetworkError } from '../shared/offlineSync.ts';
import { formatMoney } from '../shared/rbac.ts';
import {
  assessCombinedDispatchCompliance,
  assessDriverDispatchCompliance,
  assessVehicleDispatchCompliance,
  validateMonotonicOdometer,
} from '../shared/fleetIntegrity.ts';
import { COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH } from '../shared/compliance.ts';
import { buildTripReceipt, type ReceiptDocument } from '../shared/receipts.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import { PaginationBar, type PaginationMeta } from '../components/PaginationBar.tsx';
import { TripRouteReplay } from '../components/TripRouteReplay.tsx';
import { TripStopsPanel } from '../components/TripStopsPanel.tsx';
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

export function TripsListPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const navigate = useNavigate();
  const { isOnline, snapshot, saveTripsSnapshot } = useOfflineSync();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  const [departureLocation, setDepartureLocation] = useState('Nairobi ICD Embakasi');
  const [destination, setDestination] = useState('Mombasa Port Gate 18');
  const [plannedDeparture, setPlannedDeparture] = useState(() => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16));
  const [plannedArrival, setPlannedArrival] = useState(() => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16));
  const [purpose, setPurpose] = useState('');
  const [cargoOrPassengers, setCargoOrPassengers] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['trips', activeOrg?.id, statusFilter, page],
    queryFn: () =>
      apiFetch<{ trips: any[]; pagination?: PaginationMeta }>(
        `/trips?status=${statusFilter}&page=${page}&limit=25`
      ),
    enabled: Boolean(activeOrg?.id),
  });

  useEffect(() => {
    if (data?.trips && statusFilter === 'ALL') {
      void saveTripsSnapshot(data.trips);
    }
  }, [data?.trips, saveTripsSnapshot, statusFilter]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/trips', {
        method: 'POST',
        body: JSON.stringify({
          departureLocation,
          destination,
          plannedDeparture,
          plannedArrival,
          purpose,
          cargoOrPassengers,
        }),
      }),
    onSuccess: () => {
      toast.success('Trip request submitted');
      qc.invalidateQueries({ queryKey: ['trips'] });
      setCreateOpen(false);
      setPurpose('');
      setCargoOrPassengers('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const usingOfflineTrips =
    !data?.trips && (!isOnline || isOfflineNetworkError(error)) && Boolean(snapshot);
  const offlineFilteredTrips = usingOfflineTrips
    ? (snapshot?.activeTrips || []).filter((t) => statusFilter === 'ALL' || t.status === statusFilter)
    : [];
  const trips = data?.trips ?? offlineFilteredTrips;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Trips &amp; Dispatch</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Lifecycle governance: Requested → Approved → Assigned → In Progress → Completed → Reviewed
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeOrg?.role !== 'DRIVER' && can('trips:read') && (
            <Button variant="outline" size="sm" onClick={() => navigate('/app/route-optimizer')}>
              <Compass className="w-3.5 h-3.5" />
              <span>Optimize Route</span>
            </Button>
          )}
          {can('trips:request') && (
            <Button variant="emerald" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Request Trip</span>
            </Button>
          )}
        </div>
      </div>

      {usingOfflineTrips && snapshot && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-2.5 text-xs text-amber-200">
          Offline Snapshot ({new Date(snapshot.cachedAt).toLocaleTimeString()}) · Showing locally cached active trips.
        </div>
      )}

      <QueryErrorBanner
        title="Unable to load dispatch trips"
        error={usingOfflineTrips ? null : error}
        onRetry={() => void refetch()}
      />

      {/* Segmented Status Filter */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
        {['ALL', 'REQUESTED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'REVIEWED'].map((st) => (
          <button
            key={st}
            onClick={() => {
              setStatusFilter(st);
              setPage(1);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === st
                ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            {st.replace('_', ' ')}
          </button>
        ))}
      </div>

      {isLoading && !usingOfflineTrips ? (
        <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : trips.length === 0 ? (
        <EmptyState
          icon={Route}
          title="No trips in this queue"
          description="Submit a trip request to start dispatch approvals and corridor tracking."
        />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-3 px-4 font-semibold">Trip Code</th>
                  <th className="py-3 px-4 font-semibold">Route</th>
                  <th className="py-3 px-4 font-semibold">Vehicle &amp; Driver</th>
                  <th className="py-3 px-4 font-semibold text-right">Distance</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Manage</th>
                </tr>
              </thead>
              <tbody>
                {trips.map((t) => (
                  <tr key={t.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                    <td className="py-3 px-4 font-mono-tabular font-bold">
                      <Link to={`/app/trips/${t.id}`} className="text-emerald-400 hover:text-emerald-300 hover:underline">
                        {t.tripCode}
                      </Link>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-white">
                        {t.departureLocation} → {t.destination}
                      </div>
                      <div className="text-slate-400 truncate max-w-xs">
                        {t.purpose}
                        {Number(t.stopCount || 0) > 0 && (
                          <span className="text-slate-300 font-mono-tabular">
                            {' '}· {t.completedStopCount ?? 0}/{t.stopCount} stops
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-300">
                      {t.vehicleReg || 'Unassigned'} · {t.driverName || 'Pending'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">
                      {t.distanceTravelledKm > 0 ? `${t.distanceTravelledKm} km` : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={t.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2 justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setActiveReceipt(
                              buildTripReceipt({
                                trip: t,
                                organizationName: activeOrg?.name || 'FleetCore Workspace',
                                currency: activeOrg?.currency || 'KES',
                              })
                            )
                          }
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Receipt</span>
                        </Button>
                        <Link to={`/app/trips/${t.id}`} className="text-emerald-400 font-semibold hover:text-emerald-300 hover:underline">
                          Open Dispatch
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!usingOfflineTrips && (
            <PaginationBar pagination={data?.pagination} onPageChange={setPage} itemLabel="trips" />
          )}
        </GlassCard>
      )}

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="New Trip Request">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Departure Location</FieldLabel>
              <Input required value={departureLocation} onChange={(e) => setDepartureLocation(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Destination</FieldLabel>
              <Input required value={destination} onChange={(e) => setDestination(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Planned Departure</FieldLabel>
              <Input type="datetime-local" required value={plannedDeparture} onChange={(e) => setPlannedDeparture(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Planned Arrival</FieldLabel>
              <Input type="datetime-local" required value={plannedArrival} onChange={(e) => setPlannedArrival(e.target.value)} />
            </div>
          </div>
          <div>
            <FieldLabel>Trip Purpose</FieldLabel>
            <Input
              required
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="e.g. Regional cold-chain distribution to Mombasa"
            />
          </div>
          <div>
            <FieldLabel>Cargo / Passengers</FieldLabel>
            <Input
              value={cargoOrPassengers}
              onChange={(e) => setCargoOrPassengers(e.target.value)}
              placeholder="e.g. 6.5T palletized goods"
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="emerald" disabled={createMutation.isPending}>
              Submit Request
            </Button>
          </div>
        </form>
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}

export function TripDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { activeOrg, apiFetch, can } = useAuth();
  const { isOnline, snapshot, saveTripDetailSnapshot, getCachedTripDetail } = useOfflineSync();

  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [complianceOverrideConfirmed, setComplianceOverrideConfirmed] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [reason, setReason] = useState('');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['trip-detail', activeOrg?.id, id],
    queryFn: () => apiFetch<any>(`/trips/${id}`),
    enabled: Boolean(activeOrg?.id && id),
  });

  useEffect(() => {
    if (id && data?.trip) {
      void saveTripDetailSnapshot(id, data);
    }
  }, [data, id, saveTripDetailSnapshot]);

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-dispatch', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id) && can('trips:approve'),
  });

  const { data: drvData } = useQuery({
    queryKey: ['drivers-dispatch', activeOrg?.id],
    queryFn: () => apiFetch<{ drivers: any[] }>('/drivers'),
    enabled: Boolean(activeOrg?.id) && can('trips:approve'),
  });

  const transitionMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch(`/trips/${id}/transition`, { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      toast.success('Trip workflow updated');
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const cachedDetail = id ? getCachedTripDetail(id) : null;
  const effectiveData =
    data ?? ((!isOnline || isOfflineNetworkError(error)) ? cachedDetail : null);
  const usingOfflineDetail = Boolean(!data && effectiveData);

  if (isLoading && !effectiveData) {
    return <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />;
  }

  if (!effectiveData) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" onClick={() => navigate('/app/trips')}>
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Trips</span>
        </Button>
        <QueryErrorBanner
          title="Unable to load trip dispatch record"
          error={error || new Error('Trip record could not be loaded.')}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const trip = effectiveData.trip;
  const currency = activeOrg?.currency || 'KES';

  return (
    <div className="space-y-5">
      {usingOfflineDetail && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-2.5 text-xs text-amber-200">
          Offline Cached Trip View ({snapshot?.cachedAt ? new Date(snapshot.cachedAt).toLocaleTimeString() : 'local snapshot'}) · Showing locally saved trip details.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate('/app/trips')}>
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </Button>
          <div>
            <h1 className="text-2xl font-bold font-mono-tabular text-white font-display">{trip.tripCode}</h1>
            <p className="text-xs text-slate-300">
              {trip.departureLocation} → {trip.destination} · <StatusText status={trip.status} />
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setActiveReceipt(
              buildTripReceipt({
                trip,
                vehicle: effectiveData.vehicle,
                driver: effectiveData.driver,
                fuelTransactions: effectiveData.fuelTransactions,
                expenses: effectiveData.expenses,
                organizationName: activeOrg?.name || 'FleetCore Workspace',
                currency,
              })
            )
          }
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Trip Receipt / PDF</span>
        </Button>
      </div>

      {/* Dispatch Workflow Actions */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-white">Dispatch Lifecycle Control</h2>
            <p className="text-xs text-slate-300 mt-0.5">{trip.purpose}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {trip.status === 'REQUESTED' && can('trips:approve') && (
              <>
                <Button
                  variant="emerald"
                  size="sm"
                  onClick={() => transitionMutation.mutate({ targetStatus: 'APPROVED' })}
                  disabled={transitionMutation.isPending}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Approve Request</span>
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() =>
                    transitionMutation.mutate({
                      targetStatus: 'REJECTED',
                      rejectionReason: reason || 'Insufficient operational capacity',
                    })
                  }
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Reject</span>
                </Button>
              </>
            )}

            {trip.status === 'ASSIGNED' && can('trips:execute') && (
              <Button
                variant="emerald"
                size="sm"
                disabled={!isOnline || transitionMutation.isPending}
                onClick={() =>
                  transitionMutation.mutate({
                    targetStatus: 'IN_PROGRESS',
                    startOdometerKm: effectiveData.vehicle?.currentOdometerKm || 0,
                  })
                }
              >
                <Play className="w-3.5 h-3.5" />
                <span>Start Trip</span>
              </Button>
            )}

            {trip.status === 'COMPLETED' && can('trips:approve') && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => transitionMutation.mutate({ targetStatus: 'REVIEWED' })}
              >
                Mark Reviewed
              </Button>
            )}
          </div>
        </div>

        {trip.status === 'REQUESTED' && can('trips:approve') && (
          <div className="max-w-md">
            <FieldLabel>Rejection / Cancellation Reason (if rejecting)</FieldLabel>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional reason..." />
          </div>
        )}

        {trip.status === 'APPROVED' && can('trips:approve') && (() => {
          const selectedVehicle = (vehData?.vehicles || []).find((v) => v.id === vehicleId) || null;
          const selectedDriver = (drvData?.drivers || []).find((d) => d.id === driverId) || null;
          const combinedCompliance = assessCombinedDispatchCompliance(selectedVehicle, selectedDriver);
          const trimmedOverrideReason = overrideReason.trim();
          const needsOverrideReason =
            combinedCompliance.hasExpiredDocuments &&
            trimmedOverrideReason.length < COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH;
          const blockedByUnconfirmedOverride =
            (Boolean(vehicleId) || Boolean(driverId)) &&
            combinedCompliance.requiresOverride &&
            (!complianceOverrideConfirmed || needsOverrideReason);

          return (
            <div className="space-y-3 pt-3 border-t border-white/10">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <FieldLabel>Assign Vehicle (Blocks unsafe/workshop units)</FieldLabel>
                  <SelectInput
                    value={vehicleId}
                    onChange={(e) => {
                      const nextVehId = e.target.value;
                      setVehicleId(nextVehId);
                      setComplianceOverrideConfirmed(false);
                      setOverrideReason('');
                      const chosen = (vehData?.vehicles || []).find((v) => v.id === nextVehId);
                      if (chosen?.assignedDriverId) {
                        setDriverId(chosen.assignedDriverId);
                      }
                    }}
                  >
                    <option value="">Select available vehicle...</option>
                    {(vehData?.vehicles || []).map((v) => {
                      const vCheck = assessVehicleDispatchCompliance(v);
                      const tag = vCheck.hasExpiredDocuments
                        ? ' — Expired doc'
                        : vCheck.advisories.length > 0
                          ? ' — Expiring ≤30d'
                          : '';
                      return (
                        <option key={v.id} value={v.id}>
                          {v.registrationNumber} · {v.make} {v.model} ({v.status}){tag}
                        </option>
                      );
                    })}
                  </SelectInput>
                </div>
                <div>
                  <FieldLabel>Assign Driver</FieldLabel>
                  <SelectInput
                    value={driverId}
                    onChange={(e) => {
                      setDriverId(e.target.value);
                      setComplianceOverrideConfirmed(false);
                      setOverrideReason('');
                    }}
                  >
                    <option value="">Select driver...</option>
                    {(drvData?.drivers || []).map((d) => {
                      const dCheck = assessDriverDispatchCompliance(d);
                      const tag = dCheck.isLicenceExpired
                        ? ' — Expired licence'
                        : dCheck.isLicenceExpiringSoon
                          ? ' — Licence ≤30d'
                          : '';
                      return (
                        <option key={d.id} value={d.id}>
                          {d.fullName} ({d.availabilityStatus}){tag}
                        </option>
                      );
                    })}
                  </SelectInput>
                </div>
                <Button
                  variant={combinedCompliance.hasExpiredDocuments ? 'danger' : 'emerald'}
                  disabled={!vehicleId || !driverId || blockedByUnconfirmedOverride || transitionMutation.isPending}
                  onClick={() =>
                    transitionMutation.mutate({
                      targetStatus: 'ASSIGNED',
                      vehicleId,
                      driverId,
                      ...(combinedCompliance.requiresOverride
                        ? {
                            complianceOverrideConfirmed: true,
                            overrideReason: trimmedOverrideReason || undefined,
                          }
                        : {}),
                    })
                  }
                >
                  {combinedCompliance.requiresOverride ? 'Override & Dispatch' : 'Assign & Dispatch'}
                </Button>
              </div>

              {(vehicleId || driverId) && combinedCompliance.advisories.length > 0 && (
                <div className="rounded-xl bg-sky-500/10 border border-sky-400/25 px-3.5 py-2.5 text-xs text-sky-200 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold text-sky-300">Upcoming Renewal Advisory (30-day window): </span>
                    <span>{combinedCompliance.advisories.join(' · ')}</span>
                  </div>
                  <Link
                    to="/app/compliance"
                    className="text-sky-300 font-semibold hover:text-sky-200 hover:underline whitespace-nowrap shrink-0"
                  >
                    Open Compliance Hub
                  </Link>
                </div>
              )}

              {(vehicleId || driverId) && combinedCompliance.requiresOverride && (
                <div
                  className={`rounded-xl p-3.5 text-xs space-y-2.5 border ${
                    combinedCompliance.hasExpiredDocuments
                      ? 'bg-rose-500/10 border-rose-400/35'
                      : 'bg-amber-500/10 border-amber-400/30'
                  }`}
                >
                  <div
                    className={`flex items-start justify-between gap-3 font-semibold ${
                      combinedCompliance.hasExpiredDocuments ? 'text-rose-300' : 'text-amber-300'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div>
                          {combinedCompliance.hasExpiredDocuments
                            ? 'Expired Compliance Document — Logged Override Required'
                            : `Dispatch Compliance Warning · ${selectedDriver?.fullName || selectedVehicle?.registrationNumber || 'Selection'}`}
                        </div>
                        <ul
                          className={`list-disc pl-4 mt-1 font-normal space-y-0.5 ${
                            combinedCompliance.hasExpiredDocuments ? 'text-rose-200' : 'text-amber-200'
                          }`}
                        >
                          {combinedCompliance.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <Link
                      to="/app/compliance"
                      className="text-slate-100 underline hover:text-white whitespace-nowrap shrink-0 font-medium"
                    >
                      Review in Hub
                    </Link>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start pt-1">
                    <label className="flex items-start gap-2 cursor-pointer text-slate-200 select-none pt-1">
                      <input
                        type="checkbox"
                        checked={complianceOverrideConfirmed}
                        onChange={(e) => setComplianceOverrideConfirmed(e.target.checked)}
                        className="h-4 w-4 mt-0.5 rounded border-white/25 bg-slate-900 accent-rose-500"
                      />
                      <span>
                        {combinedCompliance.hasExpiredDocuments
                          ? 'I confirm a manager override to dispatch despite expired compliance documents (logged to audit trail).'
                          : 'Confirm manager override to dispatch this assignment.'}
                      </span>
                    </label>
                    <div>
                      <Input
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        required={combinedCompliance.hasExpiredDocuments}
                        maxLength={300}
                        placeholder={
                          combinedCompliance.hasExpiredDocuments
                            ? `Required reason (min ${COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH} chars) for audit log...`
                            : 'Optional override note for audit log...'
                        }
                      />
                      {needsOverrideReason && (
                        <p className="text-[11px] text-rose-300 mt-1">
                          Enter at least {COMPLIANCE_OVERRIDE_MIN_REASON_LENGTH} characters explaining why this expired-document dispatch is authorized.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {trip.status === 'IN_PROGRESS' && can('trips:execute') && (() => {
          const minOdo = Math.max(trip.startOdometerKm ?? 0, effectiveData.vehicle?.currentOdometerKm ?? 0);
          const endOdoCheck =
            endOdo !== ''
              ? validateMonotonicOdometer(Number(endOdo), effectiveData.vehicle?.currentOdometerKm ?? 0, trip.startOdometerKm ?? 0)
              : null;
          return (
            <div className="space-y-2 pt-3 border-t border-white/10">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <FieldLabel>Ending Odometer (Min: {minOdo.toLocaleString()} km)</FieldLabel>
                  <Input
                    type="number"
                    min={minOdo}
                    value={endOdo}
                    onChange={(e) => setEndOdo(e.target.value)}
                    placeholder={String(minOdo + 120)}
                  />
                </div>
                <Button
                  variant="emerald"
                  disabled={!isOnline || !endOdo || transitionMutation.isPending || Boolean(endOdoCheck && !endOdoCheck.valid)}
                  onClick={() =>
                    transitionMutation.mutate({
                      targetStatus: 'COMPLETED',
                      endOdometerKm: Number(endOdo),
                      completionNotes: 'Trip completed cleanly.',
                    })
                  }
                >
                  Complete Trip
                </Button>
              </div>
              {endOdoCheck && !endOdoCheck.valid && (
                <p className="text-xs text-rose-400">{endOdoCheck.reason}</p>
              )}
            </div>
          );
        })()}
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard>
          <h2 className="text-base font-bold text-white mb-3">Allocation &amp; Telemetry</h2>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Assigned Vehicle</span>
              <span className="font-mono-tabular font-semibold text-white">
                {effectiveData.vehicle ? `${effectiveData.vehicle.registrationNumber} (${effectiveData.vehicle.make || 'Fleet Unit'})` : 'Unassigned'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Assigned Driver</span>
              <span className="font-medium text-white">{effectiveData.driver?.fullName || 'Pending'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Cargo / Passengers</span>
              <span className="font-medium text-white">{trip.cargoOrPassengers || '—'}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-white/10">
              <span className="text-slate-400">Distance Travelled</span>
              <span className="font-mono-tabular font-semibold text-emerald-400">{trip.distanceTravelledKm ?? 0} km</span>
            </div>
          </div>
        </GlassCard>

        <GlassCard>
          <h2 className="text-base font-bold text-white mb-3">Trip Expenses &amp; Fuel</h2>
          {!(effectiveData.expenses?.length) && !(effectiveData.fuelTransactions?.length) ? (
            <p className="text-xs text-slate-400">No expenses or fuel transactions linked to this trip yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {(effectiveData.fuelTransactions || []).map((f: any) => (
                <div key={f.id} className="flex justify-between py-1.5 border-b border-white/10 font-mono-tabular text-slate-200">
                  <span>Fuel · {f.station} ({f.litres}L)</span>
                  <span className="text-white font-semibold">{formatMoney(f.totalAmount, currency)}</span>
                </div>
              ))}
              {(effectiveData.expenses || []).map((e: any) => (
                <div key={e.id} className="flex justify-between py-1.5 border-b border-white/10 font-mono-tabular text-slate-200">
                  <span>{e.category} · {e.description}</span>
                  <span className="text-white font-semibold">{formatMoney(e.amount, currency)}</span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {Array.isArray(effectiveData.stops) && effectiveData.stops.length > 0 && (
        <TripStopsPanel
          tripId={trip.id}
          tripStatus={trip.status}
          stops={effectiveData.stops}
          routePlan={effectiveData.routePlan ?? null}
          canUpdate={isOnline && (can('trips:execute') || can('trips:approve'))}
        />
      )}

      {!usingOfflineDetail && <TripRouteReplay tripId={trip.id} />}

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}
