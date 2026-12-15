import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Check, Fuel, Link2, Plus, Printer, Receipt, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
import {
  resolveVehicleDispatchPrefill,
  validateMonotonicOdometer,
  type DispatchPrefillVehicle,
} from '../shared/fleetIntegrity.ts';
import {
  buildExpenseReceipt,
  buildFuelReceipt,
  type ReceiptDocument,
} from '../shared/receipts.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { ReceiptAttachmentInput, ReceiptAttachmentViewer } from '../components/ReceiptAttachmentInput.tsx';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
import { PaginationBar, type PaginationMeta } from '../components/PaginationBar.tsx';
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

export function FuelExpensesPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const location = useLocation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'fuel' | 'expenses' | 'reconciliation'>(() =>
    location.pathname.endsWith('/expenses') ? 'expenses' : 'fuel'
  );
  const [fuelPage, setFuelPage] = useState(1);
  const [expensePage, setExpensePage] = useState(1);

  useEffect(() => {
    if (location.pathname.endsWith('/expenses')) {
      setTab('expenses');
    } else if (location.pathname.endsWith('/fuel')) {
      setTab((prev) => (prev === 'reconciliation' ? 'reconciliation' : 'fuel'));
    }
  }, [location.pathname]);
  const [fuelModal, setFuelModal] = useState(false);
  const [expenseModal, setExpenseModal] = useState(false);
  const [fuelReviewTarget, setFuelReviewTarget] = useState<any | null>(null);
  const [fuelReviewDecision, setFuelReviewDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [fuelReviewNotes, setFuelReviewNotes] = useState('');
  const [rejectExpenseTarget, setRejectExpenseTarget] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  // Fuel state
  const [fVehicleId, setFVehicleId] = useState('');
  const [fDriverId, setFDriverId] = useState('');
  const [fTripId, setFTripId] = useState('');
  const [fTripLabel, setFTripLabel] = useState<string | null>(null);
  const [fPrefillHint, setFPrefillHint] = useState<string | null>(null);
  const [fStation, setFStation] = useState('TotalEnergies Mombasa Rd');
  const [fType, setFType] = useState('Diesel');
  const [fLitres, setFLitres] = useState('');
  const [fUnitPrice, setFUnitPrice] = useState('171.50');
  const [fOdo, setFOdo] = useState('');
  const [fReceiptUrl, setFReceiptUrl] = useState<string | null>(null);

  // Expense state
  const [eCategory, setECategory] = useState('Tolls');
  const [eAmount, setEAmount] = useState('');
  const [eDate, setEDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eVehicleId, setEVehicleId] = useState('');
  const [eDriverId, setEDriverId] = useState('');
  const [eTripId, setETripId] = useState('');
  const [eTripLabel, setETripLabel] = useState<string | null>(null);
  const [ePrefillHint, setEPrefillHint] = useState<string | null>(null);
  const [eDesc, setEDesc] = useState('');
  const [eReceiptUrl, setEReceiptUrl] = useState<string | null>(null);

  const fuelQuery = useQuery({
    queryKey: ['fuel-logs', activeOrg?.id, fuelPage],
    queryFn: () =>
      apiFetch<{ transactions: any[]; pagination?: PaginationMeta }>(
        `/fuel?page=${fuelPage}&limit=25`
      ),
    enabled: Boolean(activeOrg?.id) && can('fuel:read'),
  });
  const fuelData = fuelQuery.data;

  const expQuery = useQuery({
    queryKey: ['expenses-list', activeOrg?.id, expensePage],
    queryFn: () =>
      apiFetch<{ expenses: any[]; pagination?: PaginationMeta }>(
        `/expenses?page=${expensePage}&limit=25`
      ),
    enabled: Boolean(activeOrg?.id) && can('expenses:read'),
  });
  const expData = expQuery.data;

  const reconQuery = useQuery({
    queryKey: ['fuel-reconciliation', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        alerts: Array<{
          id: string;
          vehicleId: string;
          vehicleReg: string;
          vehicleModel: string;
          alertType: string;
          severity: string;
          status: string;
          title: string;
          message: string;
          createdAt: string;
        }>;
        summary: {
          openTheftAlerts: number;
          openUnloggedRefills: number;
          flaggedReceipts: number;
        };
        vehicleComparisons: Array<{
          vehicleId: string;
          registrationNumber: string;
          makeModel: string;
          currentFuelLevelPct: number | null;
          avgCanKmPerL: number | null;
          avgSlipKmPerL: number | null;
          variancePct: number | null;
          receiptCount: number;
          openAlerts: number;
        }>;
      }>('/telematics/fuel-reconciliation'),
    enabled: Boolean(activeOrg?.id) && can('fuel:read'),
  });

  const updateReconAlert = useMutation({
    mutationFn: ({ alertId, status }: { alertId: string; status: 'ACKNOWLEDGED' | 'RESOLVED' }) =>
      apiFetch(`/telematics/alerts/${alertId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      toast.success('Reconciliation alert status updated');
      qc.invalidateQueries({ queryKey: ['fuel-reconciliation'] });
      qc.invalidateQueries({ queryKey: ['telematics-fleet'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-fe', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: drvData } = useQuery({
    queryKey: ['drivers-fe', activeOrg?.id],
    queryFn: () => apiFetch<{ drivers: any[] }>('/drivers'),
    enabled: Boolean(activeOrg?.id),
  });

  const vehiclesList: DispatchPrefillVehicle[] = vehData?.vehicles || [];
  const selectedFuelVehicle = vehiclesList.find((v) => v.id === fVehicleId) || null;
  const fuelOdoCheck =
    selectedFuelVehicle && fOdo !== ''
      ? validateMonotonicOdometer(Number(fOdo), Number(selectedFuelVehicle.currentOdometerKm || 0))
      : null;

  const handleFuelVehicleChange = (nextVehicleId: string) => {
    setFVehicleId(nextVehicleId);
    const veh = vehiclesList.find((v) => v.id === nextVehicleId) || null;
    const prefill = resolveVehicleDispatchPrefill(veh);

    setFDriverId(prefill.driverId);
    setFTripId(prefill.tripId);
    setFType(prefill.fuelType);
    setFOdo(prefill.odometerKm);

    if (prefill.tripCode) {
      setFTripLabel(`${prefill.tripCode} · ${prefill.tripDestination} (${prefill.tripStatus})`);
    } else {
      setFTripLabel(null);
    }

    if (prefill.source === 'ACTIVE_TRIP') {
      setFPrefillHint(
        `Prefilled from active trip ${prefill.tripCode} (${prefill.driverName || 'Assigned driver'})`
      );
    } else if (prefill.source === 'VEHICLE_ASSIGNMENT') {
      setFPrefillHint(
        `Prefilled from current vehicle assignment (${prefill.driverName || 'Assigned driver'})`
      );
    } else {
      setFPrefillHint(null);
    }
  };

  const handleExpenseVehicleChange = (nextVehicleId: string) => {
    setEVehicleId(nextVehicleId);
    const veh = vehiclesList.find((v) => v.id === nextVehicleId) || null;
    const prefill = resolveVehicleDispatchPrefill(veh);

    setEDriverId(prefill.driverId);
    setETripId(prefill.tripId);
    if (prefill.tripCode) {
      setETripLabel(`${prefill.tripCode} · ${prefill.tripDestination} (${prefill.tripStatus})`);
    } else {
      setETripLabel(null);
    }

    if (prefill.source === 'ACTIVE_TRIP') {
      setEPrefillHint(
        `Prefilled from active trip ${prefill.tripCode} (${prefill.driverName || 'Assigned driver'})`
      );
    } else if (prefill.source === 'VEHICLE_ASSIGNMENT') {
      setEPrefillHint(
        `Prefilled from current vehicle assignment (${prefill.driverName || 'Assigned driver'})`
      );
    } else {
      setEPrefillHint(null);
    }
  };

  const createFuel = useMutation({
    mutationFn: () =>
      apiFetch('/fuel', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: fVehicleId,
          driverId: fDriverId || null,
          tripId: fTripId || null,
          station: fStation,
          fuelType: fType,
          litres: Number(fLitres),
          unitPrice: Number(fUnitPrice),
          odometerKm: Number(fOdo),
          receiptUrl: fReceiptUrl || null,
        }),
      }),
    onSuccess: (res: any) => {
      toast.success(
        res.transaction?.isAnomaly
          ? 'Fuel logged — efficiency anomaly flagged for review'
          : 'Fuel transaction recorded & vehicle odometer synced'
      );
      invalidateFleetOdometerQueries(qc);
      setFuelModal(false);
      setFVehicleId('');
      setFDriverId('');
      setFTripId('');
      setFTripLabel(null);
      setFPrefillHint(null);
      setFLitres('');
      setFOdo('');
      setFReceiptUrl(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reviewFuel = useMutation({
    mutationFn: ({ id, status, reviewNotes }: { id: string; status: 'APPROVED' | 'REJECTED'; reviewNotes?: string }) =>
      apiFetch(`/fuel/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewNotes }),
      }),
    onSuccess: () => {
      toast.success('Fuel record updated');
      setFuelReviewTarget(null);
      setFuelReviewNotes('');
      qc.invalidateQueries({ queryKey: ['fuel-logs'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const createExpense = useMutation({
    mutationFn: () =>
      apiFetch('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: eCategory,
          amount: Number(eAmount),
          currency: activeOrg?.currency || 'KES',
          expenseDate: eDate,
          vehicleId: eVehicleId || null,
          driverId: eDriverId || null,
          tripId: eTripId || null,
          description: eDesc,
          receiptUrl: eReceiptUrl || null,
        }),
      }),
    onSuccess: () => {
      toast.success('Expense submitted for approval');
      invalidateFleetOdometerQueries(qc);
      setExpenseModal(false);
      setEVehicleId('');
      setEDriverId('');
      setETripId('');
      setETripLabel(null);
      setEPrefillHint(null);
      setEDesc('');
      setEAmount('');
      setEReceiptUrl(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reviewExpense = useMutation({
    mutationFn: ({ id, status, rejectionReason }: { id: string; status: 'APPROVED' | 'REJECTED'; rejectionReason?: string }) =>
      apiFetch(`/expenses/${id}/review`, { method: 'POST', body: JSON.stringify({ status, rejectionReason }) }),
    onSuccess: () => {
      toast.success('Expense decision saved');
      setRejectExpenseTarget(null);
      setRejectReason('');
      qc.invalidateQueries({ queryKey: ['expenses-list'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openFuelReviewModal = (tx: any, decision: 'APPROVED' | 'REJECTED') => {
    setFuelReviewTarget(tx);
    setFuelReviewDecision(decision);
    setFuelReviewNotes(tx.reviewNotes || '');
  };

  const fuelNotesTrimmed = fuelReviewNotes.trim();
  const fuelNotesRequired = Boolean(
    fuelReviewTarget && (fuelReviewDecision === 'REJECTED' || fuelReviewTarget.isAnomaly)
  );
  const fuelNotesInvalid = fuelNotesRequired && fuelNotesTrimmed.length < 3;

  const rejectReasonTrimmed = rejectReason.trim();
  const rejectReasonInvalid = rejectReasonTrimmed.length > 0 && rejectReasonTrimmed.length < 3;

  const currency = activeOrg?.currency || 'KES';
  const fuelRows = fuelData?.transactions || [];
  const expenseRows = expData?.expenses || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Fuel &amp; Expense Control</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Odometer-verified fuel efficiency ({activeOrg?.fuelAnomalyThresholdPct}% anomaly threshold) &amp; decimal expense ledger
          </p>
        </div>
        <div className="flex items-center gap-2">
          {can('fuel:submit') && (
            <Button variant="emerald" size="sm" onClick={() => setFuelModal(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Log Fuel</span>
            </Button>
          )}
          {can('expenses:submit') && (
            <Button variant="primary" size="sm" onClick={() => setExpenseModal(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Log Expense</span>
            </Button>
          )}
        </div>
      </div>

      <QueryErrorBanner
        title="Unable to load fuel and expense ledger"
        error={fuelQuery.error || expQuery.error}
        onRetry={() => {
          if (can('fuel:read')) void fuelQuery.refetch();
          if (can('expenses:read')) void expQuery.refetch();
        }}
      />

      {/* Segmented Switch */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
        <button
          onClick={() => setTab('fuel')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            tab === 'fuel'
              ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Fuel Transactions ({fuelData?.pagination?.total ?? fuelRows.length})
        </button>
        <button
          onClick={() => setTab('expenses')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            tab === 'expenses'
              ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Operational Expenses ({expData?.pagination?.total ?? expenseRows.length})
        </button>
        <button
          onClick={() => setTab('reconciliation')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            tab === 'reconciliation'
              ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          CAN Fuel Reconciliation (
          {(reconQuery.data?.summary.openTheftAlerts ?? 0) +
            (reconQuery.data?.summary.openUnloggedRefills ?? 0)}
          )
        </button>
      </div>

      {tab === 'fuel' ? (
        fuelRows.length === 0 ? (
          <EmptyState icon={Fuel} title="No fuel transactions yet" description="Record fuel fills to calculate km/L efficiency and cost per kilometre." />
        ) : (
          <GlassCard className="p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                    <th className="py-3 px-4 font-semibold">Vehicle &amp; Station</th>
                    <th className="py-3 px-4 font-semibold text-right">Litres</th>
                    <th className="py-3 px-4 font-semibold text-right">Odometer</th>
                    <th className="py-3 px-4 font-semibold text-right">Efficiency / Cost</th>
                    <th className="py-3 px-4 font-semibold text-right">Total</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {fuelRows.map((f) => (
                    <tr key={f.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-3 px-4">
                        <div className="font-mono-tabular font-bold text-emerald-400">
                          {f.vehicleReg}
                          {f.tripCode ? (
                            <span className="text-sky-400 font-normal"> · {f.tripCode}</span>
                          ) : null}
                        </div>
                        <div className="text-slate-300">{f.station} · {f.driverName || 'Unlinked'}</div>
                        {f.isAnomaly && (
                          <div className="text-[11px] text-rose-400 font-semibold mt-0.5 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" /> {f.anomalyReason}
                          </div>
                        )}
                        {f.reviewNotes && (
                          <div className="text-[11px] text-slate-300 mt-0.5">
                            Review note: {f.reviewNotes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">{Number(f.litres).toFixed(1)} L</td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">{f.odometerKm.toLocaleString()} km</td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-200">
                        <div>{f.calculatedEfficiencyKmPerL ? `${f.calculatedEfficiencyKmPerL} km/L` : 'Baseline'}</div>
                        <div className="text-slate-400">{f.costPerKm ? `${currency} ${f.costPerKm}/km` : ''}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-bold text-white">
                        {formatMoney(f.totalAmount, currency)}
                      </td>
                      <td className="py-3 px-4"><StatusText status={f.status} /></td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <ReceiptAttachmentViewer receiptUrl={f.receiptUrl} label="Attachment" />
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setActiveReceipt(
                                buildFuelReceipt({
                                  tx: f,
                                  organizationName: activeOrg?.name || 'FleetCore Workspace',
                                  currency,
                                })
                              )
                            }
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Slip</span>
                          </Button>
                          {f.status === 'PENDING' && can('fuel:approve') && (
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                onClick={() => openFuelReviewModal(f, 'APPROVED')}
                                className="p-1.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                                title={f.isAnomaly ? 'Review & Approve Anomaly' : 'Approve'}
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openFuelReviewModal(f, 'REJECTED')}
                                className="p-1.5 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                                title="Reject with reason"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={fuelData?.pagination} onPageChange={setFuelPage} itemLabel="fuel logs" />
          </GlassCard>
        )
      ) : tab === 'expenses' ? (
        expenseRows.length === 0 ? (
        <EmptyState icon={Receipt} title="No expenses logged" description="Submit tolls, allowances, insurance, and repair invoices for financial review." />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-3 px-4 font-semibold">Date &amp; Category</th>
                  <th className="py-3 px-4 font-semibold">Description</th>
                  <th className="py-3 px-4 font-semibold">Vehicle / Trip</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {expenseRows.map((e) => (
                  <tr key={e.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-white">{e.category}</div>
                      <div className="font-mono-tabular text-slate-400">{e.expenseDate}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-sm">
                      <div>{e.description}</div>
                      {e.rejectionReason && (
                        <div className="text-rose-400 text-[11px] mt-0.5">Rejected: {e.rejectionReason}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-300">
                      {e.vehicleReg || 'General'} {e.tripCode ? `· ${e.tripCode}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-bold text-white">
                      {formatMoney(e.amount, e.currency)}
                    </td>
                    <td className="py-3 px-4"><StatusText status={e.status} /></td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <ReceiptAttachmentViewer receiptUrl={e.receiptUrl} label="Attachment" />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildExpenseReceipt({
                                expense: e,
                                organizationName: activeOrg?.name || 'FleetCore Workspace',
                                currency: e.currency || currency,
                              })
                            )
                          }
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Voucher</span>
                        </Button>
                        {e.status === 'PENDING' && can('expenses:approve') && (
                          <div className="inline-flex gap-1">
                            <button
                              onClick={() => reviewExpense.mutate({ id: e.id, status: 'APPROVED' })}
                              className="p-1.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                              title="Approve"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => {
                                setRejectExpenseTarget(e);
                                setRejectReason('');
                              }}
                              className="p-1.5 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                              title="Reject"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar pagination={expData?.pagination} onPageChange={setExpensePage} itemLabel="expenses" />
        </GlassCard>
      )
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <GlassCard>
              <div className="text-xs text-slate-400">Suspected Fuel Theft Alerts</div>
              <div className="text-2xl font-bold font-mono-tabular text-rose-400 mt-1">
                {reconQuery.data?.summary.openTheftAlerts ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">CAN tank drops &ge;12% without distance</div>
            </GlassCard>
            <GlassCard>
              <div className="text-xs text-slate-400">Unlogged Tank Refills</div>
              <div className="text-2xl font-bold font-mono-tabular text-amber-300 mt-1">
                {reconQuery.data?.summary.openUnloggedRefills ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Tank rises &ge;15% without matching slip</div>
            </GlassCard>
            <GlassCard>
              <div className="text-xs text-slate-400">Flagged Fuel Slips</div>
              <div className="text-2xl font-bold font-mono-tabular text-white mt-1">
                {reconQuery.data?.summary.flaggedReceipts ?? 0}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Above {activeOrg?.fuelAnomalyThresholdPct ?? 25}% variance threshold</div>
            </GlassCard>
          </div>

          <GlassCard className="p-0 overflow-hidden">
            <div className="p-4 border-b border-white/10">
              <h2 className="text-sm font-bold text-white">CAN Fuel Theft &amp; Unlogged Refill Alerts</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cross-checked automatically against submitted fuel receipts within &plusmn;6 hours.
              </p>
            </div>
            {(reconQuery.data?.alerts || []).length === 0 ? (
              <div className="p-6 text-xs text-slate-400">No CAN fuel anomalies or unlogged refills detected.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                      <th className="py-2.5 px-4 font-semibold">Vehicle</th>
                      <th className="py-2.5 px-4 font-semibold">Event</th>
                      <th className="py-2.5 px-4 font-semibold">Details</th>
                      <th className="py-2.5 px-4 font-semibold">Status</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(reconQuery.data?.alerts || []).map((al) => (
                      <tr key={al.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                        <td className="py-3 px-4 font-mono-tabular">
                          <div className="font-bold text-emerald-400">{al.vehicleReg}</div>
                          <div className="text-slate-400">{al.vehicleModel}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className={`font-semibold ${al.severity === 'CRITICAL' ? 'text-rose-400' : 'text-amber-300'}`}>
                            {al.title}
                          </div>
                          <div className="font-mono-tabular text-[11px] text-slate-400">
                            {new Date(al.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-300 max-w-md">{al.message}</td>
                        <td className="py-3 px-4"><StatusText status={al.status} /></td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {can('maintenance:write') && al.status !== 'RESOLVED' && (
                            <div className="inline-flex items-center gap-1.5">
                              {al.status === 'ACTIVE' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={updateReconAlert.isPending}
                                  onClick={() => updateReconAlert.mutate({ alertId: al.id, status: 'ACKNOWLEDGED' })}
                                >
                                  Acknowledge
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="emerald"
                                disabled={updateReconAlert.isPending}
                                onClick={() => updateReconAlert.mutate({ alertId: al.id, status: 'RESOLVED' })}
                              >
                                Resolve
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>

          <GlassCard className="p-0 overflow-hidden">
            <div className="p-4 border-b border-white/10">
              <h2 className="text-sm font-bold text-white">CAN Economy vs Fuel Slip Reconciliation</h2>
            </div>
            {(reconQuery.data?.vehicleComparisons || []).length === 0 ? (
              <div className="p-6 text-xs text-slate-400">No paired CAN telemetry and fuel receipt samples yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                      <th className="py-2.5 px-4 font-semibold">Vehicle</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Tank %</th>
                      <th className="py-2.5 px-4 font-semibold text-right">CAN Avg km/L</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Receipt Avg km/L</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Variance</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Open Alerts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(reconQuery.data?.vehicleComparisons || []).map((vc) => (
                      <tr key={vc.vehicleId} className="border-b border-white/10 hover:bg-white/[0.04] font-mono-tabular">
                        <td className="py-2.5 px-4 font-sans">
                          <span className="font-mono-tabular font-bold text-emerald-400">{vc.registrationNumber}</span>
                          <span className="text-slate-400"> · {vc.makeModel}</span>
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-200">
                          {vc.currentFuelLevelPct !== null ? `${vc.currentFuelLevelPct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right text-sky-300">
                          {vc.avgCanKmPerL !== null ? `${vc.avgCanKmPerL} km/L` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right text-white">
                          {vc.avgSlipKmPerL !== null ? `${vc.avgSlipKmPerL} km/L` : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-semibold ${
                            vc.variancePct !== null && Math.abs(vc.variancePct) >= 15
                              ? 'text-rose-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {vc.variancePct !== null ? `${vc.variancePct > 0 ? '+' : ''}${vc.variancePct}%` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-200">{vc.openAlerts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Log Fuel Modal */}
      <Modal open={fuelModal} onOpenChange={setFuelModal} title="Record Fuel Transaction">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (fuelOdoCheck && !fuelOdoCheck.valid) return;
            createFuel.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput
                required
                value={fVehicleId}
                onChange={(e) => handleFuelVehicleChange(e.target.value)}
              >
                <option value="">Select vehicle...</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Driver (Auto-prefilled, editable)</FieldLabel>
              <SelectInput value={fDriverId} onChange={(e) => setFDriverId(e.target.value)}>
                <option value="">Optional...</option>
                {(drvData?.drivers || []).map((d) => (
                  <option key={d.id} value={d.id}>{d.fullName}</option>
                ))}
              </SelectInput>
            </div>
          </div>

          {(fPrefillHint || fTripLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/25 text-xs text-slate-200">
              <div className="flex items-center gap-1.5 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">
                  {fTripLabel ? `Linked Trip ${fTripLabel}` : fPrefillHint}
                </span>
              </div>
              {fTripId && (
                <button
                  type="button"
                  onClick={() => {
                    setFTripId('');
                    setFTripLabel(null);
                  }}
                  className="text-[11px] font-medium text-slate-300 hover:text-white underline cursor-pointer shrink-0"
                >
                  Unlink trip
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Fuel Station</FieldLabel>
              <Input required value={fStation} onChange={(e) => setFStation(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Fuel Type</FieldLabel>
              <SelectInput value={fType} onChange={(e) => setFType(e.target.value)}>
                <option value="Diesel">Diesel</option>
                <option value="Petrol">Petrol</option>
                <option value="Hybrid">Hybrid</option>
                <option value="Electric">Electric</option>
              </SelectInput>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Litres</FieldLabel>
              <Input type="number" step="0.01" required value={fLitres} onChange={(e) => setFLitres(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Unit Price ({currency})</FieldLabel>
              <Input type="number" step="0.01" required value={fUnitPrice} onChange={(e) => setFUnitPrice(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Odometer (km)</FieldLabel>
              <Input
                type="number"
                required
                min={selectedFuelVehicle?.currentOdometerKm ?? 0}
                value={fOdo}
                onChange={(e) => setFOdo(e.target.value)}
              />
            </div>
          </div>
          {fuelOdoCheck && !fuelOdoCheck.valid && (
            <p className="text-xs text-rose-400">{fuelOdoCheck.reason}</p>
          )}
          <ReceiptAttachmentInput
            entityType="FUEL"
            receiptUrl={fReceiptUrl}
            onChange={setFReceiptUrl}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFuelModal(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="emerald"
              disabled={createFuel.isPending || Boolean(fuelOdoCheck && !fuelOdoCheck.valid)}
            >
              Submit Fuel Log
            </Button>
          </div>
        </form>
      </Modal>

      {/* Log Expense Modal */}
      <Modal open={expenseModal} onOpenChange={setExpenseModal} title="Submit Operational Expense">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createExpense.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Category</FieldLabel>
              <SelectInput value={eCategory} onChange={(e) => setECategory(e.target.value)}>
                <option>Tolls</option>
                <option>Parking</option>
                <option>Driver allowances</option>
                <option>Maintenance</option>
                <option>Repairs</option>
                <option>Insurance</option>
                <option>Licences</option>
                <option>Fuel</option>
                <option>Miscellaneous</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Amount ({currency})</FieldLabel>
              <Input type="number" step="0.01" required value={eAmount} onChange={(e) => setEAmount(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Date</FieldLabel>
              <Input type="date" required value={eDate} onChange={(e) => setEDate(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Vehicle (Optional)</FieldLabel>
              <SelectInput
                value={eVehicleId}
                onChange={(e) => handleExpenseVehicleChange(e.target.value)}
              >
                <option value="">General Fleet</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>{v.registrationNumber}</option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Driver (Auto-prefilled)</FieldLabel>
              <SelectInput value={eDriverId} onChange={(e) => setEDriverId(e.target.value)}>
                <option value="">None / General</option>
                {(drvData?.drivers || []).map((d) => (
                  <option key={d.id} value={d.id}>{d.fullName}</option>
                ))}
              </SelectInput>
            </div>
          </div>
          {(ePrefillHint || eTripLabel) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/25 text-xs text-slate-200">
              <div className="flex items-center gap-1.5 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">
                  {eTripLabel ? `Linked Trip ${eTripLabel}` : ePrefillHint}
                </span>
              </div>
              {eTripId && (
                <button
                  type="button"
                  onClick={() => {
                    setETripId('');
                    setETripLabel(null);
                  }}
                  className="text-[11px] font-medium text-slate-300 hover:text-white underline cursor-pointer shrink-0"
                >
                  Unlink trip
                </button>
              )}
            </div>
          )}
          <div>
            <FieldLabel>Description</FieldLabel>
            <Input required value={eDesc} onChange={(e) => setEDesc(e.target.value)} placeholder="e.g. Nairobi Expressway toll" />
          </div>
          <ReceiptAttachmentInput
            entityType="EXPENSE"
            receiptUrl={eReceiptUrl}
            onChange={setEReceiptUrl}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setExpenseModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={createExpense.isPending}>Submit Expense</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(fuelReviewTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setFuelReviewTarget(null);
            setFuelReviewNotes('');
          }
        }}
        title={fuelReviewTarget ? `Review Fuel Fill · ${fuelReviewTarget.vehicleReg}` : 'Review Fuel Transaction'}
      >
        {fuelReviewTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (fuelNotesInvalid) return;
              reviewFuel.mutate({
                id: fuelReviewTarget.id,
                status: fuelReviewDecision,
                reviewNotes: fuelNotesTrimmed || undefined,
              });
            }}
            className="space-y-4"
          >
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">
                  {fuelReviewTarget.station} · {Number(fuelReviewTarget.litres || 0).toFixed(1)} L
                </span>
                <span className="font-mono-tabular font-bold text-emerald-400">
                  {formatMoney(fuelReviewTarget.totalAmount, currency)}
                </span>
              </div>
              <div className="text-slate-300 font-mono-tabular">
                Odometer: {Number(fuelReviewTarget.odometerKm || 0).toLocaleString()} km
                {fuelReviewTarget.calculatedEfficiencyKmPerL
                  ? ` · ${fuelReviewTarget.calculatedEfficiencyKmPerL} km/L`
                  : ''}
              </div>
              {fuelReviewTarget.isAnomaly && (
                <div className="text-rose-400 font-semibold pt-1 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{fuelReviewTarget.anomalyReason}</span>
                </div>
              )}
            </div>

            <div>
              <FieldLabel>Review Decision</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFuelReviewDecision('APPROVED')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    fuelReviewDecision === 'APPROVED'
                      ? 'bg-[#006B3F]/30 border-emerald-400 text-emerald-300'
                      : 'bg-white/[0.04] border-white/12 text-slate-300 hover:text-white'
                  }`}
                >
                  Approve Fuel Fill
                </button>
                <button
                  type="button"
                  onClick={() => setFuelReviewDecision('REJECTED')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    fuelReviewDecision === 'REJECTED'
                      ? 'bg-rose-500/25 border-rose-400 text-rose-300'
                      : 'bg-white/[0.04] border-white/12 text-slate-300 hover:text-white'
                  }`}
                >
                  Reject Fuel Fill
                </button>
              </div>
            </div>

            <div>
              <FieldLabel>
                {fuelNotesRequired
                  ? 'Mandatory Audit Review Note (min 3 characters)'
                  : 'Review Note (Optional)'}
              </FieldLabel>
              <Input
                required={fuelNotesRequired}
                value={fuelReviewNotes}
                onChange={(e) => setFuelReviewNotes(e.target.value)}
                placeholder={
                  fuelReviewDecision === 'REJECTED'
                    ? 'e.g. Pump receipt mismatch or unverified odometer'
                    : fuelReviewTarget.isAnomaly
                      ? 'e.g. Verified heavy uphill haul / generator PTO usage'
                      : 'Optional finance note...'
                }
              />
              {fuelNotesRequired && fuelNotesTrimmed.length > 0 && fuelNotesTrimmed.length < 3 && (
                <p className="text-xs text-rose-400 mt-1">
                  Please enter at least 3 characters for this review note.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setFuelReviewTarget(null);
                  setFuelReviewNotes('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={fuelReviewDecision === 'REJECTED' ? 'danger' : 'emerald'}
                disabled={fuelNotesInvalid || reviewFuel.isPending}
              >
                {reviewFuel.isPending
                  ? 'Saving...'
                  : fuelReviewDecision === 'REJECTED'
                    ? 'Confirm Rejection'
                    : fuelReviewTarget.isAnomaly
                      ? 'Approve Anomaly'
                      : 'Confirm Approval'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(rejectExpenseTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRejectExpenseTarget(null);
            setRejectReason('');
          }
        }}
        title="Reject Operational Expense"
      >
        {rejectExpenseTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (rejectReasonTrimmed.length < 3) return;
              reviewExpense.mutate({
                id: rejectExpenseTarget.id,
                status: 'REJECTED',
                rejectionReason: rejectReasonTrimmed,
              });
            }}
            className="space-y-4"
          >
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 text-xs space-y-1">
              <div className="font-semibold text-white">
                {rejectExpenseTarget.category} · {formatMoney(rejectExpenseTarget.amount, rejectExpenseTarget.currency || currency)}
              </div>
              <div className="text-slate-300">{rejectExpenseTarget.description}</div>
            </div>

            <div>
              <FieldLabel>Rejection Reason (min 3 characters)</FieldLabel>
              <Input
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Missing KRA ETR receipt slip"
              />
              {rejectReasonInvalid && (
                <p className="text-xs text-rose-400 mt-1">Please enter at least 3 characters explaining the rejection.</p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRejectExpenseTarget(null);
                  setRejectReason('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={rejectReasonTrimmed.length < 3 || reviewExpense.isPending}
              >
                {reviewExpense.isPending ? 'Saving...' : 'Confirm Rejection'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}
