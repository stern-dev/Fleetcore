import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Fuel,
  LayoutDashboard,
  LayoutGrid,
  MapPin,
  Play,
  Printer,
  Route,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useOfflineSync } from '../context/OfflineSyncContext.tsx';
import {
  evaluateOfflineInspectionSummary,
  isOfflineNetworkError,
  mergeFuelWithQueue,
  mergeInspectionsWithQueue,
} from '../shared/offlineSync.ts';
import { useCardNavigate } from '../lib/navigation.ts';
import { formatMoney } from '../shared/rbac.ts';
import {
  resolveVehicleDispatchPrefill,
  validateMonotonicOdometer,
} from '../shared/fleetIntegrity.ts';
import {
  buildFuelReceipt,
  buildInspectionReceipt,
  buildTripReceipt,
  type ReceiptDocument,
} from '../shared/receipts.ts';
import { buildDriverPortalSummary } from '../shared/driverPortalSummary.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { ReceiptAttachmentInput, ReceiptAttachmentViewer } from '../components/ReceiptAttachmentInput.tsx';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
import {
  ComplianceRenewalModal,
  ComplianceReviewDecisionModal,
} from '../components/ComplianceModals.tsx';
import type { ComplianceReviewRecord } from '../shared/compliance.ts';
import type { DocumentExpiryEvaluation } from '../shared/documents.ts';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher.tsx';
import { HeaderConnectionSync, PWAInstallButton } from '../components/OfflineControls.tsx';
import { Elm327AdapterPanel } from '../components/TelematicsComponents.tsx';
import { TripStopsPanel } from '../components/TripStopsPanel.tsx';
import { FleetCoreLogo } from '../components/FleetCoreLogo.tsx';
import type { TripStopRecord } from '../shared/routeOptimization.ts';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  InteractiveGlassCard,
  MaasaiDivider,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

function ExpandableDriverTripStops({
  orgId,
  tripId,
  tripStatus,
  canUpdate,
}: {
  orgId: string | undefined;
  tripId: string;
  tripStatus: string;
  canUpdate: boolean;
}) {
  const { apiFetch } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['trip-detail', orgId, tripId],
    queryFn: () => apiFetch<{ stops?: TripStopRecord[] }>(`/trips/${tripId}`),
    enabled: Boolean(orgId && tripId),
  });

  if (isLoading) {
    return (
      <div className="border-t border-white/10 pt-3 text-xs text-slate-400">
        Loading planned stops...
      </div>
    );
  }
  if (error) {
    return (
      <div className="border-t border-white/10 pt-3 text-xs text-rose-300 flex items-center justify-between gap-2">
        <span>Unable to load planned stops.</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void refetch();
          }}
          className="underline font-semibold text-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }
  return (
    <TripStopsPanel
      tripId={tripId}
      tripStatus={tripStatus}
      stops={data?.stops ?? []}
      canUpdate={canUpdate}
      compact
      onUpdated={() => void refetch()}
    />
  );
}

export function DriverPortalPage() {
  const { user, activeOrg, apiFetch, can } = useAuth();
  const {
    isOnline,
    snapshot,
    pendingInspections,
    pendingFuel,
    pendingIncidents,
    queueInspection,
    removeQueuedInspection,
    queueFuel,
    removeQueuedFuel,
    queueIncident,
    removeQueuedIncident,
    saveTripsSnapshot,
    saveVehiclesSnapshot,
    saveInspectionsSnapshot,
  } = useOfflineSync();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<'summary' | 'trips' | 'inspect' | 'fuel' | 'incident'>('summary');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);
  const [lastSubmittedReceipt, setLastSubmittedReceipt] = useState<ReceiptDocument | null>(null);
  const [licenceUploadOpen, setLicenceUploadOpen] = useState(false);
  const [viewedLicenceReview, setViewedLicenceReview] = useState<ComplianceReviewRecord | null>(null);
  const [expandedStopTrips, setExpandedStopTrips] = useState<Record<string, boolean>>({});

  const [selectedVehicle, setSelectedVehicle] = useState('');
  const [odo, setOdo] = useState('');
  const [station, setStation] = useState('TotalEnergies Mombasa Rd');
  const [litres, setLitres] = useState('');
  const [unitPrice, setUnitPrice] = useState('171.50');
  const [fuelReceiptUrl, setFuelReceiptUrl] = useState<string | null>(null);
  const [incidentTitle, setIncidentTitle] = useState('');
  const [incidentDesc, setIncidentDesc] = useState('');
  const [incidentLoc, setIncidentLoc] = useState('');
  const [brakesOk, setBrakesOk] = useState<'PASS' | 'FAIL'>('PASS');
  const [tyresOk, setTyresOk] = useState<'PASS' | 'FAIL'>('PASS');
  const [lightsOk, setLightsOk] = useState<'PASS' | 'FAIL'>('PASS');

  const [completingTrip, setCompletingTrip] = useState<any | null>(null);
  const [endOdoInput, setEndOdoInput] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');

  const tripsQuery = useQuery({
    queryKey: ['driver-trips', activeOrg?.id],
    queryFn: () => apiFetch<{ trips: any[] }>('/trips'),
    enabled: Boolean(activeOrg?.id),
  });
  const tripsData = tripsQuery.data;

  const vehQuery = useQuery({
    queryKey: ['driver-vehicles', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });
  const vehData = vehQuery.data;

  const { data: driversData } = useQuery({
    queryKey: ['driver-drivers', activeOrg?.id],
    queryFn: () => apiFetch<{ drivers: any[] }>('/drivers'),
    enabled: Boolean(activeOrg?.id) && can('drivers:read'),
  });

  const inspQuery = useQuery({
    queryKey: ['inspections', activeOrg?.id],
    queryFn: () => apiFetch<{ inspections: any[]; incidents: any[] }>('/inspections'),
    enabled: Boolean(activeOrg?.id) && can('inspections:read'),
  });
  const inspData = inspQuery.data;

  const fuelQuery = useQuery({
    queryKey: ['fuel-logs', activeOrg?.id],
    queryFn: () => apiFetch<{ transactions: any[] }>('/fuel'),
    enabled: Boolean(activeOrg?.id) && can('fuel:read'),
  });
  const fuelData = fuelQuery.data;

  const myLicenceQuery = useQuery({
    queryKey: ['compliance-my-licence', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        driver: {
          id: string;
          fullName: string;
          licenceNumber: string;
          licenceClass: string;
          licenceExpiry: string;
          availabilityStatus: string;
        } | null;
        expiryEvaluation: DocumentExpiryEvaluation | null;
        reviews: ComplianceReviewRecord[];
      }>('/compliance/my-licence'),
    enabled: Boolean(activeOrg?.id),
  });
  const myLicenceData = myLicenceQuery.data;

  useEffect(() => {
    if (tripsData?.trips) {
      void saveTripsSnapshot(tripsData.trips);
    }
  }, [saveTripsSnapshot, tripsData?.trips]);

  useEffect(() => {
    if (vehData?.vehicles) {
      void saveVehiclesSnapshot(vehData.vehicles);
    }
  }, [saveVehiclesSnapshot, vehData?.vehicles]);

  useEffect(() => {
    if (inspData?.inspections) {
      void saveInspectionsSnapshot(inspData.inspections);
    }
  }, [inspData?.inspections, saveInspectionsSnapshot]);

  const vehicles = vehData?.vehicles ?? (snapshot?.assignedVehicles || []);
  const activeVehicleObj = vehicles.find((v) => v.id === selectedVehicle) || null;
  const dispatchPrefill = resolveVehicleDispatchPrefill(activeVehicleObj);
  const odoCheck =
    activeVehicleObj && odo !== ''
      ? validateMonotonicOdometer(Number(odo), Number(activeVehicleObj.currentOdometerKm || 0))
      : null;

  const completingTripVehicle = completingTrip
    ? vehicles.find((v) => v.id === completingTrip.vehicleId) || null
    : null;
  const completingMinOdo = completingTrip
    ? Math.max(Number(completingTrip.startOdometerKm || 0), Number(completingTripVehicle?.currentOdometerKm || 0))
    : 0;
  const completingOdoCheck =
    completingTrip && endOdoInput !== ''
      ? validateMonotonicOdometer(
          Number(endOdoInput),
          Number(completingTripVehicle?.currentOdometerKm || 0),
          Number(completingTrip.startOdometerKm || 0)
        )
      : null;

  const openCompleteTripModal = (trip: any) => {
    const v = vehicles.find((veh) => veh.id === trip.vehicleId);
    const minOdo = Math.max(Number(trip.startOdometerKm || 0), Number(v?.currentOdometerKm || 0));
    setCompletingTrip(trip);
    setEndOdoInput(String(minOdo > 0 ? minOdo + 150 : 150));
    setCompletionNotes('');
  };

  const handleSelectVehicle = (nextVehId: string) => {
    setSelectedVehicle(nextVehId);
    const veh = vehicles.find((v) => v.id === nextVehId) || null;
    const prefill = resolveVehicleDispatchPrefill(veh);
    setOdo(prefill.odometerKm);
  };

  const openInspectionForVehicle = (vehicleId?: string | null) => {
    if (vehicleId) handleSelectVehicle(vehicleId);
    setActiveTab('inspect');
  };

  const openFuelForVehicle = (vehicleId?: string | null) => {
    if (vehicleId) handleSelectVehicle(vehicleId);
    setActiveTab('fuel');
  };

  const tripAction = useMutation({
    mutationFn: ({ id, targetStatus, startOdometerKm, endOdometerKm, completionNotes: notes }: any) =>
      apiFetch(`/trips/${id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          targetStatus,
          startOdometerKm,
          endOdometerKm,
          completionNotes: notes || undefined,
        }),
      }),
    onSuccess: (_data, variables) => {
      toast.success('Trip status updated');
      if (variables?.targetStatus === 'COMPLETED') {
        setCompletingTrip(null);
        setCompletionNotes('');
      }
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitInspection = useMutation({
    mutationFn: async () => {
      const items = [
        { key: 'brakes', label: 'Service & Parking Brakes', category: 'Brakes', status: brakesOk, critical: true },
        { key: 'tyres', label: 'Tyres & Wheel Lugs', category: 'Tyres', status: tyresOk, critical: true },
        { key: 'lights', label: 'Headlamps & Signals', category: 'Lighting', status: lightsOk, critical: false },
      ];
      const queueLocally = () =>
        queueInspection({
          vehicleId: selectedVehicle,
          vehicleReg: activeVehicleObj?.registrationNumber || 'Vehicle',
          vehicleModel: activeVehicleObj ? `${activeVehicleObj.make} ${activeVehicleObj.model}` : undefined,
          driverId: dispatchPrefill.driverId || null,
          driverName: dispatchPrefill.driverName || user?.fullName || null,
          tripId: dispatchPrefill.tripId || null,
          inspectionType: 'PRE_TRIP',
          odometerKm: Number(odo),
          items,
        });

      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        const entry = await queueLocally();
        return { queued: true, entry };
      }

      try {
        const res = await apiFetch<any>('/inspections', {
          method: 'POST',
          body: JSON.stringify({
            vehicleId: selectedVehicle,
            driverId: dispatchPrefill.driverId || null,
            tripId: dispatchPrefill.tripId || null,
            inspectionType: 'PRE_TRIP',
            odometerKm: Number(odo),
            items,
          }),
        });
        return { queued: false, ...res };
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          const entry = await queueLocally();
          return { queued: true, entry };
        }
        throw err;
      }
    },
    onSuccess: (res: any) => {
      if (res.queued && res.entry) {
        const evalSummary = evaluateOfflineInspectionSummary(res.entry.items);
        toast.success('Pre-trip check saved offline · Will sync when connected');
        setLastSubmittedReceipt(
          buildInspectionReceipt({
            inspection: {
              id: res.entry.localId,
              vehicleReg: res.entry.vehicleReg,
              vehicleModel: res.entry.vehicleModel,
              driverName: res.entry.driverName || user?.fullName,
              inspectionType: res.entry.inspectionType,
              odometerKm: res.entry.odometerKm,
              overallResult: evalSummary.overallResult,
              approvalStatus: 'PENDING_SYNC',
              hasCriticalFailure: evalSummary.hasCriticalFailure,
              items: res.entry.items,
              inspectedAt: res.entry.queuedAt,
            },
            organizationName: activeOrg?.name || 'FleetCore Workspace',
            currency: activeOrg?.currency || 'KES',
          })
        );
        return;
      }
      if (res.inspection?.hasCriticalFailure) {
        toast.error('Critical defect reported — dispatch blocked for safety');
      } else {
        toast.success('Pre-trip inspection passed & odometer synced');
      }
      if (res.inspection) {
        setLastSubmittedReceipt(
          buildInspectionReceipt({
            inspection: {
              ...res.inspection,
              vehicleReg: activeVehicleObj?.registrationNumber,
              vehicleModel: activeVehicleObj ? `${activeVehicleObj.make} ${activeVehicleObj.model}` : undefined,
              driverName: dispatchPrefill.driverName || user?.fullName,
            },
            organizationName: activeOrg?.name || 'FleetCore Workspace',
            currency: activeOrg?.currency || 'KES',
          })
        );
      }
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitFuel = useMutation({
    mutationFn: async () => {
      const payload = {
        vehicleId: selectedVehicle,
        driverId: dispatchPrefill.driverId || null,
        tripId: dispatchPrefill.tripId || null,
        station,
        fuelType: dispatchPrefill.fuelType,
        litres: Number(litres),
        unitPrice: Number(unitPrice),
        odometerKm: Number(odo),
        receiptUrl: fuelReceiptUrl || null,
      };
      const queueLocally = () =>
        queueFuel({
          ...payload,
          vehicleReg: activeVehicleObj?.registrationNumber || 'Vehicle',
          driverName: dispatchPrefill.driverName || user?.fullName || null,
          tripCode: dispatchPrefill.tripCode || null,
        });

      if (!isOnline) {
        const entry = await queueLocally();
        return { queued: true, entry };
      }
      try {
        const res = await apiFetch<any>('/fuel', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return { queued: false, ...res };
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          const entry = await queueLocally();
          return { queued: true, entry };
        }
        throw err;
      }
    },
    onSuccess: (res: any) => {
      if (res?.queued && res.entry) {
        toast.success('Fuel fill saved offline · Will sync when connected');
        setLastSubmittedReceipt(
          buildFuelReceipt({
            tx: {
              id: res.entry.localId,
              vehicleReg: res.entry.vehicleReg,
              driverName: res.entry.driverName || user?.fullName,
              tripCode: res.entry.tripCode || null,
              station: res.entry.station,
              fuelType: res.entry.fuelType,
              litres: res.entry.litres,
              unitPrice: res.entry.unitPrice,
              totalAmount: res.entry.litres * res.entry.unitPrice,
              odometerKm: res.entry.odometerKm,
              status: 'PENDING_SYNC',
              purchasedAt: res.entry.queuedAt,
            },
            organizationName: activeOrg?.name || 'FleetCore Workspace',
            currency: activeOrg?.currency || 'KES',
          }),
        );
        setLitres('');
        setFuelReceiptUrl(null);
        return;
      }
      toast.success('Fuel fill logged & odometer synced');
      if (res?.transaction) {
        setLastSubmittedReceipt(
          buildFuelReceipt({
            tx: {
              ...res.transaction,
              vehicleReg: activeVehicleObj?.registrationNumber,
              driverName: dispatchPrefill.driverName || user?.fullName,
              tripCode: dispatchPrefill.tripCode || null,
            },
            organizationName: activeOrg?.name || 'FleetCore Workspace',
            currency: activeOrg?.currency || 'KES',
          })
        );
      }
      setLitres('');
      setFuelReceiptUrl(null);
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitIncident = useMutation({
    mutationFn: async () => {
      const payload = {
        vehicleId: selectedVehicle,
        severity: 'MEDIUM' as const,
        title: incidentTitle,
        description: incidentDesc,
        location: incidentLoc,
      };
      const queueLocally = () =>
        queueIncident({
          ...payload,
          vehicleReg: activeVehicleObj?.registrationNumber || 'Vehicle',
        });

      if (!isOnline) {
        const entry = await queueLocally();
        return { queued: true, entry };
      }
      try {
        const res = await apiFetch<any>('/incidents', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return { queued: false, ...res };
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          const entry = await queueLocally();
          return { queued: true, entry };
        }
        throw err;
      }
    },
    onSuccess: (res: any) => {
      if (res?.queued) {
        toast.success('Incident report saved offline · Will dispatch automatically when online');
      } else {
        toast.success('Incident reported to Fleet Control');
      }
      setIncidentTitle('');
      setIncidentDesc('');
      setIncidentLoc('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const trips = tripsData?.trips ?? (snapshot?.activeTrips || []);
  const serverInspections = inspData?.inspections ?? (snapshot?.recentInspections || []);
  const mergedInspections = mergeInspectionsWithQueue(serverInspections, pendingInspections);
  const mergedFuel = mergeFuelWithQueue(fuelData?.transactions || [], pendingFuel);
  const usingOfflineCache =
    (!isOnline ||
      isOfflineNetworkError(tripsQuery.error) ||
      isOfflineNetworkError(vehQuery.error) ||
      isOfflineNetworkError(inspQuery.error)) &&
    Boolean(snapshot);
  const portalQueryError = usingOfflineCache
    ? null
    : tripsQuery.error || vehQuery.error || inspQuery.error || fuelQuery.error;

  const currency = activeOrg?.currency || 'KES';
  const summary = buildDriverPortalSummary({
    user,
    drivers: driversData?.drivers || [],
    trips,
    vehicles,
    inspections: mergedInspections,
    fuelTransactions: mergedFuel,
  });

  const primaryQuickVehicleId =
    summary.pendingChecklists[0]?.vehicleId ||
    summary.dailyRoutes.find((t) => t.vehicleId)?.vehicleId ||
    vehicles[0]?.id ||
    '';

  return (
    <div className="min-h-screen kenya-ambient-bg pb-24 lg:pb-8 text-slate-100">
      <header className="sticky top-0 z-30 bg-[#060B14]/85 backdrop-blur-xl border-b border-white/10 text-white">
        <div className="h-14 px-3 sm:px-4 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <Link to="/" className="inline-flex items-center shrink-0" aria-label="FleetCore Home">
              <FleetCoreLogo size="xs" showWordmark={false} />
            </Link>
            <WorkspaceSwitcher />
            <span className="text-slate-600 hidden sm:inline shrink-0" aria-hidden="true">/</span>
            <div className="text-sm font-bold truncate font-display hidden sm:block">
              Driver Portal · {user?.fullName}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <HeaderConnectionSync />
            <PWAInstallButton variant="compact" />
            <Link
              to="/app/dashboard"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Console</span>
            </Link>
          </div>
        </div>
        <MaasaiDivider className="opacity-85" />
      </header>

      <main className="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
        {usingOfflineCache && snapshot && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              Viewing cached driver snapshot ({new Date(snapshot.cachedAt).toLocaleTimeString()}): active trips, assigned vehicles, and recent inspections remain available offline.
            </span>
          </div>
        )}
        <QueryErrorBanner
          title="Unable to sync driver portal records"
          error={portalQueryError}
          onRetry={() => {
            void tripsQuery.refetch();
            void vehQuery.refetch();
            if (can('inspections:read')) void inspQuery.refetch();
            if (can('fuel:read')) void fuelQuery.refetch();
          }}
        />
        <div className="hidden lg:flex items-center gap-1.5 p-1 bg-white/[0.06] border border-white/12 rounded-xl w-fit backdrop-blur-md">
          {[
            { id: 'summary', label: 'Summary' },
            { id: 'trips', label: 'Assigned Trips' },
            { id: 'inspect', label: 'Pre-Trip Check' },
            { id: 'fuel', label: 'Log Fuel' },
            { id: 'incident', label: 'Report Incident' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as any)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === 'summary' && (
          <div className="space-y-5">
            {/* Shift Scope & Quick Launch Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-white font-display">
                  Driver Shift Summary
                </h1>
                <p className="text-xs text-slate-300 mt-0.5">
                  {summary.scopeMode === 'DRIVER_SCOPED' && summary.matchedDriver
                    ? `Active Driver: ${summary.matchedDriver.fullName} · Licence ${summary.matchedDriver.licenceNumber}`
                    : 'Manager Fleet Preview · Showing active organization routes, checklists, and fuel logs'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="emerald"
                  size="sm"
                  onClick={() => openInspectionForVehicle(primaryQuickVehicleId)}
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Pre-Trip Check</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openFuelForVehicle(primaryQuickVehicleId)}
                >
                  <Fuel className="w-3.5 h-3.5" />
                  <span>Log Fuel</span>
                </Button>
              </div>
            </div>

            {/* 4-Metric KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
              <GlassCard className="p-4 space-y-1">
                <div className="text-xs text-slate-400">Daily &amp; Active Routes</div>
                <div className="text-2xl font-bold font-mono-tabular text-white">
                  {summary.kpis.dailyRoutesCount}
                </div>
                <div className="text-xs text-sky-400 font-mono-tabular">
                  {summary.kpis.activeInTransitCount} active or assigned
                </div>
              </GlassCard>

              <GlassCard className="p-4 space-y-1">
                <div className="text-xs text-slate-400">Pending Checklists</div>
                <div
                  className={`text-2xl font-bold font-mono-tabular ${
                    summary.kpis.pendingChecklistsCount > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {summary.kpis.pendingChecklistsCount}
                </div>
                <div className="text-xs text-slate-300">
                  {summary.kpis.pendingChecklistsCount > 0 ? 'Pre-trip check due' : 'Assigned units cleared'}
                </div>
              </GlassCard>

              <GlassCard className="p-4 space-y-1">
                <div className="text-xs text-slate-400">Fuel Submissions</div>
                <div className="text-2xl font-bold font-mono-tabular text-white">
                  {summary.kpis.fuelSubmissionsCount}
                </div>
                <div className="text-xs text-slate-300 font-mono-tabular">
                  {summary.fuelStats.pendingApprovalCount} awaiting approval
                </div>
              </GlassCard>

              <GlassCard className="p-4 space-y-1">
                <div className="text-xs text-slate-400">Fuel Spend (30d)</div>
                <div className="text-2xl font-bold font-mono-tabular text-emerald-400">
                  {formatMoney(summary.kpis.fuelSpendTotal, currency)}
                </div>
                <div className="text-xs text-slate-300 font-mono-tabular">
                  {summary.fuelStats.totalLitres.toFixed(1)} L recorded
                </div>
              </GlassCard>
            </div>

            {myLicenceData?.driver && myLicenceData.expiryEvaluation && (() => {
              const drv = myLicenceData.driver;
              const evalInfo = myLicenceData.expiryEvaluation;
              const latest = myLicenceData.reviews[0] || null;
              const hasPending = latest?.status === 'PENDING_REVIEW';
              const needsResubmit = latest?.status === 'CHANGES_REQUESTED' || latest?.status === 'REJECTED';
              const displayStatus =
                evalInfo.status === 'VALID'
                  ? 'COMPLIANT'
                  : evalInfo.status === 'NONE'
                    ? 'NOT_SET'
                    : evalInfo.status;
              return (
                <GlassCard className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-0.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-bold text-white">Driving Licence Compliance</h2>
                          <StatusText status={displayStatus} />
                          {latest && (
                            <span className="text-[11px] text-slate-400">
                              · Latest submission: <StatusText status={latest.status} />
                            </span>
                          )}
                        </div>
                        <div className="text-slate-300 font-mono-tabular">
                          {drv.licenceNumber} (Class {drv.licenceClass}) · Expires {drv.licenceExpiry} · {evalInfo.label}
                        </div>
                        {latest?.reviewerNotes && (
                          <div className="text-amber-200/95">
                            Manager feedback: {latest.reviewerNotes}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {latest && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setViewedLicenceReview(latest)}
                        >
                          View Submission
                        </Button>
                      )}
                      {!hasPending && (
                        <Button
                          variant={evalInfo.status === 'EXPIRED' || needsResubmit ? 'emerald' : 'outline'}
                          size="sm"
                          disabled={!isOnline}
                          onClick={() => setLicenceUploadOpen(true)}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{needsResubmit ? 'Resubmit Licence' : 'Upload Renewed Licence'}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                  {myLicenceData.reviews.length > 0 && (
                    <div className="border-t border-white/10 pt-2.5 space-y-1.5 text-xs">
                      <div className="text-[11px] font-medium text-slate-400">Recent Submissions</div>
                      {myLicenceData.reviews.slice(0, 2).map((rev) => (
                        <div
                          key={rev.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-slate-300"
                        >
                          <div className="font-mono-tabular">
                            {new Date(rev.submittedAt).toLocaleDateString()} · Proposed expiry {rev.proposedExpiryDate}
                            {rev.approvedExpiryDate ? ` · Approved ${rev.approvedExpiryDate}` : ''}
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusText status={rev.status} />
                            <button
                              type="button"
                              onClick={() => setViewedLicenceReview(rev)}
                              className="text-emerald-400 hover:text-emerald-300 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              Inspect
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>
              );
            })()}

            {/* 2-Column Split: Daily Assigned Routes & Pending Checklists */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Left: Daily Assigned Routes */}
              <GlassCard className="lg:col-span-7 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-white">Daily Assigned Routes</h2>
                    <p className="text-xs text-slate-400">
                      Active dispatches and today&apos;s scheduled corridors
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setActiveTab('trips')}>
                    <span>All Trips ({summary.scopedTrips.length})</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Button>
                </div>

                {summary.dailyRoutes.length === 0 ? (
                  <EmptyState
                    icon={Route}
                    title="No routes assigned for today"
                    description="Check the Assigned Trips tab for upcoming or completed dispatch records."
                    action={
                      <Button variant="outline" size="sm" onClick={() => setActiveTab('trips')}>
                        View Assigned Trips
                      </Button>
                    }
                  />
                ) : (
                  <div className="space-y-3">
                    {summary.dailyRoutes.slice(0, 4).map((t) => (
                      <div
                        key={t.id}
                        className="rounded-xl bg-white/[0.04] border border-white/12 p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-sm font-bold text-emerald-400">
                            {t.tripCode}
                          </span>
                          <StatusText status={t.status} />
                        </div>
                        <div className="text-sm font-semibold text-white">
                          {t.departureLocation} → {t.destination}
                        </div>
                        <div className="text-xs text-slate-300">{t.purpose}</div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-slate-400">
                          <span>{t.vehicleReg || 'Vehicle Unassigned'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.driverName || 'Driver Pending'}</span>
                          {t.plannedDeparture && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {new Date(t.plannedDeparture).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="pt-1 flex flex-wrap items-center gap-2">
                          {t.status === 'ASSIGNED' && (
                            <Button
                              variant="emerald"
                              size="sm"
                              onClick={() => {
                                const v = vehicles.find((veh) => veh.id === t.vehicleId);
                                tripAction.mutate({
                                  id: t.id,
                                  targetStatus: 'IN_PROGRESS',
                                  startOdometerKm: v?.currentOdometerKm ?? undefined,
                                });
                              }}
                              disabled={tripAction.isPending}
                            >
                              <Play className="w-3.5 h-3.5" />
                              <span>Start Trip</span>
                            </Button>
                          )}
                          {t.status === 'IN_PROGRESS' && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => openCompleteTripModal(t)}
                              disabled={tripAction.isPending}
                            >
                              Complete Trip
                            </Button>
                          )}
                          {t.vehicleId && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openFuelForVehicle(t.vehicleId)}
                            >
                              <Fuel className="w-3.5 h-3.5" />
                              <span>Log Fuel</span>
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setActiveReceipt(
                                buildTripReceipt({
                                  trip: t,
                                  organizationName: activeOrg?.name || 'FleetCore Workspace',
                                  currency,
                                })
                              )
                            }
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Receipt</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              cardNavigate(`/app/trips/${t.id}`, 'trips:read', 'Trips & Dispatch')
                            }
                          >
                            <span>Dispatch</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>

              {/* Right: Pending Vehicle Inspection Checklists */}
              <GlassCard className="lg:col-span-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-white">Pending Vehicle Checklists</h2>
                      <p className="text-xs text-slate-400">
                        Daily pre-trip safety &amp; defect checks
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setActiveTab('inspect')}>
                      <span>Open Form</span>
                    </Button>
                  </div>

                  {summary.pendingChecklists.length === 0 ? (
                    <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 p-4 flex items-start gap-3">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                      <div className="space-y-1 text-xs">
                        <div className="font-semibold text-emerald-300">All assigned vehicles inspected today</div>
                        <p className="text-slate-300">
                          Every unit queued for your routes has passed today&apos;s pre-trip check.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {summary.pendingChecklists.map((item) => (
                        <div
                          key={item.vehicleId}
                          className="rounded-xl bg-white/[0.04] border border-white/12 p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-tabular text-sm font-bold text-white">
                              {item.vehicleReg}
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                item.severity === 'HIGH' ? 'text-rose-400' : 'text-amber-400'
                              }`}
                            >
                              {item.severity === 'HIGH' ? 'Action Required' : 'Due Today'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-300 flex items-center gap-1.5">
                            {item.severity === 'HIGH' && (
                              <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            )}
                            <span>{item.reason}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] font-mono-tabular text-slate-400">
                              {item.vehicleLabel} · {item.currentOdometerKm.toLocaleString()} km
                            </span>
                            <Button
                              variant="emerald"
                              size="sm"
                              onClick={() => openInspectionForVehicle(item.vehicleId)}
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              <span>Run Checklist</span>
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Completed Checklists */}
                {summary.recentInspections.length > 0 && (
                  <div className="pt-3 border-t border-white/10 space-y-2">
                    <div className="text-xs font-semibold text-slate-300">
                      Recent Checklists
                    </div>
                    <div className="space-y-1.5">
                      {summary.recentInspections.slice(0, 4).map((insp) => (
                        <div
                          key={insp.id}
                          className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-white/10 last:border-b-0"
                        >
                          <div className="min-w-0">
                            <div className="font-mono-tabular font-semibold text-slate-200 truncate">
                              {insp.vehicleReg} · {Number(insp.odometerKm || 0).toLocaleString()} km
                            </div>
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5">
                              <span>{insp.inspectionType?.replace(/_/g, ' ')}</span>
                              <span aria-hidden="true">·</span>
                              <StatusText status={insp.overallResult} />
                              {insp.isOfflineQueued && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <StatusText
                                    status={insp.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'}
                                  />
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {insp.isOfflineQueued && insp.syncStatus === 'FAILED' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void removeQueuedInspection(insp.id)}
                                className="text-rose-300 hover:text-rose-200"
                              >
                                Discard
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setActiveReceipt(
                                  buildInspectionReceipt({
                                    inspection: insp,
                                    organizationName: activeOrg?.name || 'FleetCore Workspace',
                                    currency,
                                  })
                                )
                              }
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>Certificate</span>
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </GlassCard>
            </div>

            {/* Full-Width Section: Fuel Log Submission History */}
            <GlassCard className="p-0 overflow-hidden">
              <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">Fuel Log Submission History</h2>
                  <p className="text-xs text-slate-400">
                    Recent pump receipts, calculated economy (km/L), and finance approval status
                  </p>
                </div>
                <Button
                  variant="emerald"
                  size="sm"
                  onClick={() => openFuelForVehicle(primaryQuickVehicleId)}
                >
                  <Fuel className="w-3.5 h-3.5" />
                  <span>New Fuel Log</span>
                </Button>
              </div>

              {summary.recentFuelLogs.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    No fuel submissions recorded yet for this driver scope.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openFuelForVehicle(primaryQuickVehicleId)}
                  >
                    Submit First Fuel Fill
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                        <th className="py-3 px-4 font-semibold">Vehicle &amp; Station</th>
                        <th className="py-3 px-4 font-semibold text-right">Litres</th>
                        <th className="py-3 px-4 font-semibold text-right">Odometer</th>
                        <th className="py-3 px-4 font-semibold text-right">Economy</th>
                        <th className="py-3 px-4 font-semibold text-right">Total</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.recentFuelLogs.map((tx) => (
                        <tr key={tx.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                          <td className="py-3 px-4">
                            <div className="font-mono-tabular font-bold text-emerald-400">
                              {tx.vehicleReg}
                              {tx.tripCode && (
                                <span className="text-sky-400 font-normal"> · {tx.tripCode}</span>
                              )}
                            </div>
                            <div className="text-slate-300">
                              {tx.station} ·{' '}
                              {new Date(tx.purchasedAt || tx.createdAt).toLocaleDateString()}
                            </div>
                            {tx.isAnomaly && tx.anomalyReason && (
                              <div className="text-[11px] text-rose-400 font-semibold mt-0.5">
                                {tx.anomalyReason}
                              </div>
                            )}
                            {tx.reviewNotes && (
                              <div className="text-[11px] text-slate-300 mt-0.5">
                                Review note: {tx.reviewNotes}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">
                            {Number(tx.litres || 0).toFixed(1)} L
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">
                            {Number(tx.odometerKm || 0).toLocaleString()} km
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">
                            {tx.calculatedEfficiencyKmPerL
                              ? `${tx.calculatedEfficiencyKmPerL} km/L`
                              : 'Baseline'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-bold text-white">
                            {formatMoney(tx.totalAmount, currency)}
                          </td>
                          <td className="py-3 px-4">
                            <StatusText status={tx.status} />
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1 justify-end">
                              <ReceiptAttachmentViewer receiptUrl={tx.receiptUrl} label="Attachment" />
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setActiveReceipt(
                                    buildFuelReceipt({
                                      tx,
                                      organizationName: activeOrg?.name || 'FleetCore Workspace',
                                      currency,
                                    })
                                  )
                                }
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>Slip</span>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>

            {/* In-Cab ELM327 OBD-II Bluetooth / Serial Redundancy */}
            <Elm327AdapterPanel
              vehicles={vehicles}
              fixedVehicleId={primaryQuickVehicleId || undefined}
              compact
            />
          </div>
        )}

        {activeTab === 'trips' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {summary.scopedTrips.map((t) => (
              <InteractiveGlassCard
                key={t.id}
                ariaLabel={`Open trip ${t.tripCode}`}
                onClick={() => cardNavigate(`/app/trips/${t.id}`, 'trips:read', 'Trips & Dispatch')}
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular font-bold text-emerald-400 flex items-center gap-1">
                    <span>{t.tripCode}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
                  </span>
                  <StatusText status={t.status} />
                </div>
                <div className="text-sm font-semibold text-white">
                  {t.departureLocation} → {t.destination}
                </div>
                <p className="text-xs text-slate-300">{t.purpose}</p>
                <div className="text-xs font-mono-tabular text-slate-400">
                  Vehicle: {t.vehicleReg || 'Unassigned'} · Driver: {t.driverName || 'Pending'}
                </div>

                {Number(t.stopCount || 0) > 0 && (
                  <div className="text-xs text-slate-200 font-mono-tabular">
                    {t.completedStopCount ?? 0} of {t.stopCount} stops completed
                    {t.nextStopLabel ? ` · Next: ${t.nextStopLabel}` : ' · All stops finished'}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {Number(t.stopCount || 0) > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-[40px]"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedStopTrips((prev) => ({ ...prev, [t.id]: !prev[t.id] }));
                      }}
                    >
                      <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{expandedStopTrips[t.id] ? 'Hide Stops' : `Route Stops (${t.stopCount})`}</span>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveReceipt(
                        buildTripReceipt({
                          trip: t,
                          organizationName: activeOrg?.name || 'FleetCore Workspace',
                          currency: activeOrg?.currency || 'KES',
                        })
                      );
                    }}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Receipt / PDF</span>
                  </Button>
                </div>

                {expandedStopTrips[t.id] && Number(t.stopCount || 0) > 0 && (
                  <ExpandableDriverTripStops
                    orgId={activeOrg?.id}
                    tripId={t.id}
                    tripStatus={t.status}
                    canUpdate={isOnline && (can('trips:execute') || can('trips:approve'))}
                  />
                )}

                {t.status === 'ASSIGNED' && (
                  <Button
                    variant="emerald"
                    className="w-full h-11"
                    onClick={(e) => {
                      e.stopPropagation();
                      const v = vehicles.find((veh) => veh.id === t.vehicleId);
                      tripAction.mutate({
                        id: t.id,
                        targetStatus: 'IN_PROGRESS',
                        startOdometerKm: v?.currentOdometerKm ?? undefined,
                      });
                    }}
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Trip</span>
                  </Button>
                )}
                {t.status === 'IN_PROGRESS' && (
                  <Button
                    variant="primary"
                    className="w-full h-11"
                    onClick={(e) => {
                      e.stopPropagation();
                      openCompleteTripModal(t);
                    }}
                  >
                    Complete Trip &amp; Log Odometer
                  </Button>
                )}
              </InteractiveGlassCard>
            ))}
          </div>
        )}

        {activeTab === 'inspect' && (
          <GlassCard className="max-w-lg mx-auto space-y-4">
            <h2 className="text-base font-bold text-white">Quick Pre-Trip Safety Check</h2>
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput value={selectedVehicle} onChange={(e) => handleSelectVehicle(e.target.value)}>
                <option value="">Choose assigned vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} · {v.make} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Current Odometer (km)</FieldLabel>
              <Input
                type="number"
                min={activeVehicleObj?.currentOdometerKm ?? 0}
                value={odo}
                onChange={(e) => setOdo(e.target.value)}
              />
              {odoCheck && !odoCheck.valid && (
                <p className="text-xs text-rose-400 mt-1">{odoCheck.reason}</p>
              )}
            </div>
            <div className="space-y-2 text-xs">
              {[
                { label: 'Service & Parking Brakes (Critical)', val: brakesOk, set: setBrakesOk },
                { label: 'Tyres & Wheel Nuts (Critical)', val: tyresOk, set: setTyresOk },
                { label: 'Lights & Indicators', val: lightsOk, set: setLightsOk },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between p-3 rounded-lg bg-white/[0.04] border border-white/10">
                  <span className="font-medium text-slate-200">{row.label}</span>
                  <div className="flex gap-1.5">
                    {(['PASS', 'FAIL'] as const).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => row.set(opt)}
                        className={`min-h-[36px] px-3 rounded-md font-semibold cursor-pointer ${
                          row.val === opt
                            ? opt === 'PASS'
                              ? 'bg-[#006B3F] text-white'
                              : 'bg-[#BB1924] text-white'
                            : 'bg-white/5 border border-white/15 text-slate-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <Button
              variant="emerald"
              className="w-full h-12"
              disabled={!selectedVehicle || odo === '' || submitInspection.isPending || Boolean(odoCheck && !odoCheck.valid)}
              onClick={() => submitInspection.mutate()}
            >
              Submit Pre-Trip Inspection
            </Button>
            {lastSubmittedReceipt?.documentType === 'INSPECTION_CERTIFICATE' && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-500/10 border border-emerald-400/25 px-3 py-2.5 text-xs">
                <span className="text-emerald-300 font-medium">Certificate {lastSubmittedReceipt.receiptNumber} ready</span>
                <Button variant="outline" size="sm" onClick={() => setActiveReceipt(lastSubmittedReceipt)}>
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Share</span>
                </Button>
              </div>
            )}
          </GlassCard>
        )}

        {activeTab === 'fuel' && (
          <GlassCard className="max-w-lg mx-auto space-y-4">
            <h2 className="text-base font-bold text-white">Log Fuel Fill</h2>
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput value={selectedVehicle} onChange={(e) => handleSelectVehicle(e.target.value)}>
                <option value="">Choose vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            {dispatchPrefill.tripCode && (
              <div className="text-xs text-emerald-300 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/25">
                Linked Trip {dispatchPrefill.tripCode} · {dispatchPrefill.driverName || 'Assigned Driver'}
              </div>
            )}
            <div>
              <FieldLabel>Station</FieldLabel>
              <Input value={station} onChange={(e) => setStation(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <FieldLabel>Litres</FieldLabel>
                <Input type="number" step="0.01" value={litres} onChange={(e) => setLitres(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Price/L</FieldLabel>
                <Input type="number" step="0.01" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Odometer</FieldLabel>
                <Input
                  type="number"
                  min={activeVehicleObj?.currentOdometerKm ?? 0}
                  value={odo}
                  onChange={(e) => setOdo(e.target.value)}
                />
              </div>
            </div>
            {odoCheck && !odoCheck.valid && (
              <p className="text-xs text-rose-400">{odoCheck.reason}</p>
            )}
            <ReceiptAttachmentInput
              entityType="FUEL"
              receiptUrl={fuelReceiptUrl}
              onChange={setFuelReceiptUrl}
            />
            <Button
              variant="emerald"
              className="w-full h-12"
              disabled={!selectedVehicle || !litres || odo === '' || submitFuel.isPending || Boolean(odoCheck && !odoCheck.valid)}
              onClick={() => submitFuel.mutate()}
            >
              {submitFuel.isPending
                ? 'Saving...'
                : isOnline
                  ? 'Submit Fuel Receipt'
                  : 'Save Fuel Receipt Offline'}
            </Button>
            {lastSubmittedReceipt?.documentType === 'FUEL_SLIP' && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-500/10 border border-emerald-400/25 px-3 py-2.5 text-xs">
                <span className="text-emerald-300 font-medium">Fuel Slip {lastSubmittedReceipt.receiptNumber} ready</span>
                <Button variant="outline" size="sm" onClick={() => setActiveReceipt(lastSubmittedReceipt)}>
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / Share</span>
                </Button>
              </div>
            )}
            {pendingFuel.length > 0 && (
              <div className="border-t border-white/10 pt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">Queued Fuel Logs ({pendingFuel.length})</span>
                  <span className="text-slate-400">Syncs automatically online</span>
                </div>
                <div className="space-y-2">
                  {pendingFuel.map((item) => (
                    <div
                      key={item.localId}
                      className="rounded-xl bg-white/[0.04] border border-white/12 px-3 py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-white truncate">
                          {item.vehicleReg} · {item.station}
                        </div>
                        <div className="text-slate-300 font-mono-tabular">
                          {item.litres.toFixed(1)} L · {formatMoney(item.litres * item.unitPrice, activeOrg?.currency || 'KES')} · {item.odometerKm.toLocaleString()} km
                        </div>
                        <div className="pt-0.5 flex flex-wrap items-center gap-2">
                          <StatusText status={item.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'} />
                          <span className="text-[11px] text-slate-400 font-mono-tabular">
                            {new Date(item.queuedAt).toLocaleTimeString()}
                          </span>
                        </div>
                        {item.lastError && (
                          <p className="text-[11px] text-rose-400 pt-0.5 break-words">{item.lastError}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeQueuedFuel(item.localId)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                        aria-label={`Discard queued fuel log for ${item.vehicleReg}`}
                        title="Discard queued fuel log"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </GlassCard>
        )}

        {activeTab === 'incident' && (
          <GlassCard className="max-w-lg mx-auto space-y-4">
            <h2 className="text-base font-bold text-white">Report Roadside Incident</h2>
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput value={selectedVehicle} onChange={(e) => setSelectedVehicle(e.target.value)}>
                <option value="">Choose vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.registrationNumber}</option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Incident Title</FieldLabel>
              <Input value={incidentTitle} onChange={(e) => setIncidentTitle(e.target.value)} placeholder="e.g. Tyre blowout near Mtito Andei" />
            </div>
            <div>
              <FieldLabel>Location</FieldLabel>
              <Input value={incidentLoc} onChange={(e) => setIncidentLoc(e.target.value)} placeholder="Mombasa Road km 245" />
            </div>
            <div>
              <FieldLabel>Details</FieldLabel>
              <Input value={incidentDesc} onChange={(e) => setIncidentDesc(e.target.value)} placeholder="Describe situation & assistance needed" />
            </div>
            <Button
              variant="danger"
              className="w-full h-12"
              disabled={!selectedVehicle || !incidentTitle || submitIncident.isPending}
              onClick={() => submitIncident.mutate()}
            >
              {submitIncident.isPending
                ? 'Sending...'
                : isOnline
                  ? 'Send Incident Alert'
                  : 'Queue Incident Alert Offline'}
            </Button>
            {pendingIncidents.length > 0 && (
              <div className="border-t border-white/10 pt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">Queued Incident Reports ({pendingIncidents.length})</span>
                  <span className="text-slate-400">Syncs automatically online</span>
                </div>
                <div className="space-y-2">
                  {pendingIncidents.map((item) => (
                    <div
                      key={item.localId}
                      className="rounded-xl bg-white/[0.04] border border-white/12 px-3 py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-white truncate">
                          {item.vehicleReg} · {item.title}
                        </div>
                        <div className="text-slate-300 truncate">
                          {item.severity}{item.location ? ` · ${item.location}` : ''}
                        </div>
                        <div className="pt-0.5 flex flex-wrap items-center gap-2">
                          <StatusText status={item.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'} />
                          <span className="text-[11px] text-slate-400 font-mono-tabular">
                            {new Date(item.queuedAt).toLocaleTimeString()}
                          </span>
                        </div>
                        {item.lastError && (
                          <p className="text-[11px] text-rose-400 pt-0.5 break-words">{item.lastError}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeQueuedIncident(item.localId)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                        aria-label={`Discard queued incident for ${item.vehicleReg}`}
                        title="Discard queued incident report"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </GlassCard>
        )}
      </main>

      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#060B14]/95 backdrop-blur-xl border-t border-white/12 grid grid-cols-5 items-center">
        {[
          { id: 'summary', label: 'Summary', icon: LayoutGrid },
          { id: 'trips', label: 'Trips', icon: Route },
          { id: 'inspect', label: 'Inspect', icon: ClipboardCheck },
          { id: 'fuel', label: 'Fuel', icon: Fuel },
          { id: 'incident', label: 'Incident', icon: AlertTriangle },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                active ? 'text-emerald-400 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px]">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <Modal
        open={Boolean(completingTrip)}
        onOpenChange={(open) => {
          if (!open) setCompletingTrip(null);
        }}
        title={completingTrip ? `Complete Trip ${completingTrip.tripCode}` : 'Complete Trip'}
      >
        {completingTrip && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!endOdoInput || (completingOdoCheck && !completingOdoCheck.valid)) return;
              tripAction.mutate({
                id: completingTrip.id,
                targetStatus: 'COMPLETED',
                endOdometerKm: Number(endOdoInput),
                completionNotes: completionNotes.trim() || undefined,
              });
            }}
            className="space-y-4"
          >
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 text-xs space-y-1">
              <div className="font-semibold text-white">
                {completingTrip.departureLocation} → {completingTrip.destination}
              </div>
              <div className="text-slate-300 font-mono-tabular">
                {completingTrip.vehicleReg || completingTripVehicle?.registrationNumber || 'Assigned Unit'} · Minimum allowed: {completingMinOdo.toLocaleString()} km
              </div>
            </div>

            <div>
              <FieldLabel>Ending Odometer (km)</FieldLabel>
              <Input
                type="number"
                required
                min={completingMinOdo}
                value={endOdoInput}
                onChange={(e) => setEndOdoInput(e.target.value)}
              />
              {completingOdoCheck && !completingOdoCheck.valid && (
                <p className="text-xs text-rose-400 mt-1">{completingOdoCheck.reason}</p>
              )}
            </div>

            <div>
              <FieldLabel>Trip Completion Notes (Optional)</FieldLabel>
              <Input
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
                placeholder="e.g. Cargo signed off at Mombasa gate"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setCompletingTrip(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="emerald"
                disabled={
                  !endOdoInput ||
                  tripAction.isPending ||
                  Boolean(completingOdoCheck && !completingOdoCheck.valid)
                }
              >
                {tripAction.isPending ? 'Completing...' : 'Complete & Sync Odometer'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
      {myLicenceData?.driver && (
        <ComplianceRenewalModal
          open={licenceUploadOpen}
          onOpenChange={setLicenceUploadOpen}
          driverSelfService
          target={{
            assetType: 'DRIVER',
            assetId: myLicenceData.driver.id,
            assetLabel: myLicenceData.driver.fullName,
            requirementType: 'DRIVER_LICENCE',
            currentExpiryDate: myLicenceData.driver.licenceExpiry,
            currentReference: myLicenceData.driver.licenceNumber,
          }}
        />
      )}
      <ComplianceReviewDecisionModal
        open={Boolean(viewedLicenceReview)}
        onOpenChange={(open) => {
          if (!open) setViewedLicenceReview(null);
        }}
        review={viewedLicenceReview}
        canApprove={false}
      />
    </div>
  );
}
