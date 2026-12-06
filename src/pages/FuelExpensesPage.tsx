import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Check, Fuel, Plus, Receipt, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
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
  const qc = useQueryClient();
  const [tab, setTab] = useState<'fuel' | 'expenses'>('fuel');
  const [fuelModal, setFuelModal] = useState(false);
  const [expenseModal, setExpenseModal] = useState(false);

  // Fuel state
  const [fVehicleId, setFVehicleId] = useState('');
  const [fDriverId, setFDriverId] = useState('');
  const [fStation, setFStation] = useState('TotalEnergies Mombasa Rd');
  const [fType, setFType] = useState('Diesel');
  const [fLitres, setFLitres] = useState('');
  const [fUnitPrice, setFUnitPrice] = useState('171.50');
  const [fOdo, setFOdo] = useState('');

  // Expense state
  const [eCategory, setECategory] = useState('Tolls');
  const [eAmount, setEAmount] = useState('');
  const [eDate, setEDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eVehicleId, setEVehicleId] = useState('');
  const [eDesc, setEDesc] = useState('');

  const { data: fuelData } = useQuery({
    queryKey: ['fuel-logs', activeOrg?.id],
    queryFn: () => apiFetch<{ transactions: any[] }>('/fuel'),
    enabled: Boolean(activeOrg?.id) && can('fuel:read'),
  });

  const { data: expData } = useQuery({
    queryKey: ['expenses-list', activeOrg?.id],
    queryFn: () => apiFetch<{ expenses: any[] }>('/expenses'),
    enabled: Boolean(activeOrg?.id) && can('expenses:read'),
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

  const createFuel = useMutation({
    mutationFn: () =>
      apiFetch('/fuel', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: fVehicleId,
          driverId: fDriverId || null,
          station: fStation,
          fuelType: fType,
          litres: Number(fLitres),
          unitPrice: Number(fUnitPrice),
          odometerKm: Number(fOdo),
        }),
      }),
    onSuccess: (res: any) => {
      toast.success(
        res.transaction?.isAnomaly
          ? 'Fuel logged — efficiency anomaly flagged for review'
          : 'Fuel transaction recorded'
      );
      qc.invalidateQueries({ queryKey: ['fuel-logs'] });
      setFuelModal(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reviewFuel = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'APPROVED' | 'REJECTED' }) =>
      apiFetch(`/fuel/${id}/review`, { method: 'POST', body: JSON.stringify({ status }) }),
    onSuccess: () => {
      toast.success('Fuel record updated');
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
          description: eDesc,
        }),
      }),
    onSuccess: () => {
      toast.success('Expense submitted for approval');
      qc.invalidateQueries({ queryKey: ['expenses-list'] });
      setExpenseModal(false);
      setEDesc('');
      setEAmount('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const reviewExpense = useMutation({
    mutationFn: ({ id, status, rejectionReason }: { id: string; status: 'APPROVED' | 'REJECTED'; rejectionReason?: string }) =>
      apiFetch(`/expenses/${id}/review`, { method: 'POST', body: JSON.stringify({ status, rejectionReason }) }),
    onSuccess: () => {
      toast.success('Expense decision saved');
      qc.invalidateQueries({ queryKey: ['expenses-list'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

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

      {/* Segmented Switch */}
      <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
        <button
          onClick={() => setTab('fuel')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            tab === 'fuel'
              ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Fuel Transactions ({fuelRows.length})
        </button>
        <button
          onClick={() => setTab('expenses')}
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            tab === 'expenses'
              ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Operational Expenses ({expenseRows.length})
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
                    <th className="py-3 px-4 font-semibold text-right">Review</th>
                  </tr>
                </thead>
                <tbody>
                  {fuelRows.map((f) => (
                    <tr key={f.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-3 px-4">
                        <div className="font-mono-tabular font-bold text-emerald-400">{f.vehicleReg}</div>
                        <div className="text-slate-300">{f.station} · {f.driverName || 'Unlinked'}</div>
                        {f.isAnomaly && (
                          <div className="text-[11px] text-rose-400 font-semibold mt-0.5 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" /> {f.anomalyReason}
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
                      <td className="py-3 px-4 text-right">
                        {f.status === 'PENDING' && can('fuel:approve') && (
                          <div className="inline-flex gap-1">
                            <button
                              onClick={() => reviewFuel.mutate({ id: f.id, status: 'APPROVED' })}
                              className="p-1.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                              title="Approve"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => reviewFuel.mutate({ id: f.id, status: 'REJECTED' })}
                              className="p-1.5 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                              title="Reject"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        )
      ) : expenseRows.length === 0 ? (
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
                  <th className="py-3 px-4 font-semibold text-right">Approval</th>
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
                    <td className="py-3 px-4 text-right">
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
                              const r = prompt('Enter rejection reason:');
                              if (r) reviewExpense.mutate({ id: e.id, status: 'REJECTED', rejectionReason: r });
                            }}
                            className="p-1.5 rounded bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                            title="Reject"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {/* Log Fuel Modal */}
      <Modal open={fuelModal} onOpenChange={setFuelModal} title="Record Fuel Transaction">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createFuel.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput required value={fVehicleId} onChange={(e) => setFVehicleId(e.target.value)}>
                <option value="">Select vehicle...</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} ({v.currentOdometerKm} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Driver</FieldLabel>
              <SelectInput value={fDriverId} onChange={(e) => setFDriverId(e.target.value)}>
                <option value="">Optional...</option>
                {(drvData?.drivers || []).map((d) => (
                  <option key={d.id} value={d.id}>{d.fullName}</option>
                ))}
              </SelectInput>
            </div>
          </div>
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
              <Input type="number" required value={fOdo} onChange={(e) => setFOdo(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setFuelModal(false)}>Cancel</Button>
            <Button type="submit" variant="emerald" disabled={createFuel.isPending}>Submit Fuel Log</Button>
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Date</FieldLabel>
              <Input type="date" required value={eDate} onChange={(e) => setEDate(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Vehicle (Optional)</FieldLabel>
              <SelectInput value={eVehicleId} onChange={(e) => setEVehicleId(e.target.value)}>
                <option value="">General Fleet</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>{v.registrationNumber}</option>
                ))}
              </SelectInput>
            </div>
          </div>
          <div>
            <FieldLabel>Description</FieldLabel>
            <Input required value={eDesc} onChange={(e) => setEDesc(e.target.value)} placeholder="e.g. Nairobi Expressway toll" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setExpenseModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={createExpense.isPending}>Submit Expense</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
