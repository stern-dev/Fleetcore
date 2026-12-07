import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowUpRight, CheckCircle2, ClipboardCheck, Plus, Printer, ShieldAlert, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useCardNavigate } from '../lib/navigation.ts';
import { formatMoney } from '../shared/rbac.ts';
import { validateMonotonicOdometer } from '../shared/fleetIntegrity.ts';
import {
  buildInspectionReceipt,
  buildMaintenanceReceipt,
  type ReceiptDocument,
} from '../shared/receipts.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal.tsx';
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

export function MaintenancePage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  const [vehicleId, setVehicleId] = useState('');
  const [type, setType] = useState('PREVENTIVE');
  const [title, setTitle] = useState('');
  const [garageName, setGarageName] = useState('AutoXpress Industrial Area');
  const [mechanicName, setMechanicName] = useState('');
  const [labourCost, setLabourCost] = useState('0');
  const [partsCost, setPartsCost] = useState('0');
  const [downtimeHours, setDowntimeHours] = useState('4');
  const [serviceOdometerKm, setServiceOdometerKm] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['maintenance', activeOrg?.id],
    queryFn: () => apiFetch<{ records: any[]; schedules: any[] }>('/maintenance'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-maint', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  const selectedMaintVehicle = (vehData?.vehicles || []).find((v) => v.id === vehicleId) || null;
  const maintOdoCheck =
    selectedMaintVehicle && serviceOdometerKm !== ''
      ? validateMonotonicOdometer(Number(serviceOdometerKm), Number(selectedMaintVehicle.currentOdometerKm || 0))
      : null;

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/maintenance/records', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId,
          maintenanceType: type,
          title,
          garageName,
          mechanicName,
          labourCost: Number(labourCost),
          partsCost: Number(partsCost),
          odometerAtServiceKm: serviceOdometerKm ? Number(serviceOdometerKm) : undefined,
          downtimeHours: Number(downtimeHours),
          putVehicleInMaintenance: true,
        }),
      }),
    onSuccess: () => {
      toast.success('Work order created and vehicle odometer synced');
      invalidateFleetOdometerQueries(qc);
      setModalOpen(false);
      setTitle('');
      setVehicleId('');
      setServiceOdometerKm('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const completeMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/maintenance/records/${id}/complete`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Maintenance completed and vehicle released');
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const currency = activeOrg?.currency || 'KES';
  const records = data?.records || [];
  const schedules = data?.schedules || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Maintenance &amp; Workshop</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Preventive schedules, garage repair costs, downtime tracking, and dispatch clearance
          </p>
        </div>
        {can('maintenance:write') && (
          <Button variant="emerald" size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            <span>New Work Order</span>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-8 p-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 font-bold text-sm text-white">
            Active &amp; Historical Work Orders
          </div>
          {isLoading ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading work orders...</div>
          ) : records.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">No maintenance work orders logged.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                    <th className="py-2.5 px-4 font-semibold">Vehicle &amp; Service</th>
                    <th className="py-2.5 px-4 font-semibold">Garage</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Total Cost</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                      <td className="py-3 px-4">
                        <div className="font-mono-tabular font-bold text-emerald-400">{r.vehicleReg}</div>
                        <div className="text-slate-200">{r.title}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        <div>{r.garageName}</div>
                        <div className="text-[11px] text-slate-400">{r.maintenanceType} · {r.downtimeHours}h downtime</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-white">
                        {formatMoney(r.totalCost, currency)}
                      </td>
                      <td className="py-3 px-4"><StatusText status={r.status} /></td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setActiveReceipt(
                                buildMaintenanceReceipt({
                                  record: r,
                                  organizationName: activeOrg?.name || 'FleetCore Workspace',
                                  currency,
                                })
                              )
                            }
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Job Card</span>
                          </Button>
                          {r.status !== 'COMPLETED' && can('maintenance:write') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => completeMutation.mutate(r.id)}
                              disabled={completeMutation.isPending}
                            >
                              Complete &amp; Clear
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>

        <GlassCard className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">Service Threshold Reminders</h2>
            <Wrench className="w-4 h-4 text-amber-400" />
          </div>
          {schedules.length === 0 ? (
            <p className="text-xs text-slate-400">No service schedules configured.</p>
          ) : (
            schedules.map((s) => {
              const remainingKm = s.nextDueOdometerKm ? s.nextDueOdometerKm - s.currentOdometerKm : null;
              return (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    cardNavigate(`/app/vehicles/${s.vehicleId}`, 'vehicles:read', 'Fleet Vehicles')
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      cardNavigate(`/app/vehicles/${s.vehicleId}`, 'vehicles:read', 'Fleet Vehicles');
                    }
                  }}
                  className="p-3 rounded-lg bg-white/[0.04] border border-white/12 text-xs hover:bg-white/[0.08] hover:border-white/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 group"
                >
                  <div className="flex justify-between font-semibold">
                    <span className="font-mono-tabular text-emerald-400 flex items-center gap-1">
                      <span>{s.vehicleReg}</span>
                      <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-white transition-colors" />
                    </span>
                    {remainingKm !== null && (
                      <span className={remainingKm <= 1000 ? 'text-rose-400' : 'text-emerald-400'}>
                        {remainingKm <= 0 ? 'Overdue' : `${remainingKm.toLocaleString()} km left`}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-200 mt-1">{s.serviceType}</div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                    Due: {s.nextDueOdometerKm?.toLocaleString()} km · {s.nextDueDate}
                  </div>
                </div>
              );
            })
          )}
        </GlassCard>
      </div>

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="Create Maintenance Work Order">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (maintOdoCheck && !maintOdoCheck.valid) return;
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput
                required
                value={vehicleId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setVehicleId(nextId);
                  const veh = (vehData?.vehicles || []).find((v) => v.id === nextId);
                  setServiceOdometerKm(veh ? String(veh.currentOdometerKm ?? 0) : '');
                }}
              >
                <option value="">Select vehicle...</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} · {v.make} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Maintenance Type</FieldLabel>
              <SelectInput value={type} onChange={(e) => setType(e.target.value)}>
                <option value="PREVENTIVE">Preventive Service</option>
                <option value="CORRECTIVE">Corrective Repair</option>
              </SelectInput>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Service Title</FieldLabel>
              <Input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rear brake caliper overhaul" />
            </div>
            <div>
              <FieldLabel>Odometer at Service (km)</FieldLabel>
              <Input
                type="number"
                min={selectedMaintVehicle?.currentOdometerKm ?? 0}
                value={serviceOdometerKm}
                onChange={(e) => setServiceOdometerKm(e.target.value)}
                placeholder="Auto-filled from vehicle"
              />
            </div>
          </div>
          {maintOdoCheck && !maintOdoCheck.valid && (
            <p className="text-xs text-rose-400">{maintOdoCheck.reason}</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Garage / Workshop</FieldLabel>
              <Input required value={garageName} onChange={(e) => setGarageName(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Lead Mechanic</FieldLabel>
              <Input value={mechanicName} onChange={(e) => setMechanicName(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Labour ({currency})</FieldLabel>
              <Input type="number" value={labourCost} onChange={(e) => setLabourCost(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Parts ({currency})</FieldLabel>
              <Input type="number" value={partsCost} onChange={(e) => setPartsCost(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Downtime (hrs)</FieldLabel>
              <Input type="number" value={downtimeHours} onChange={(e) => setDowntimeHours(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button
              type="submit"
              variant="emerald"
              disabled={createMutation.isPending || Boolean(maintOdoCheck && !maintOdoCheck.valid)}
            >
              Open Work Order
            </Button>
          </div>
        </form>
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}

const DEFAULT_CHECKLIST = [
  { key: 'brakes', label: 'Service & Parking Brakes', category: 'Brakes', critical: true, status: 'PASS' as 'PASS' | 'FAIL' | 'NA' },
  { key: 'tyres', label: 'Tyre Tread & Lug Torque', category: 'Tyres', critical: true, status: 'PASS' as 'PASS' | 'FAIL' | 'NA' },
  { key: 'lights', label: 'Headlamps, Indicators & Reflectors', category: 'Lighting', critical: false, status: 'PASS' as 'PASS' | 'FAIL' | 'NA' },
  { key: 'engine', label: 'Oil, Coolant & Drive Belts', category: 'Engine', critical: false, status: 'PASS' as 'PASS' | 'FAIL' | 'NA' },
  { key: 'safety', label: 'Fire Extinguisher & First Aid Kit', category: 'Compliance', critical: true, status: 'PASS' as 'PASS' | 'FAIL' | 'NA' },
];

export function InspectionsPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const [inspectOpen, setInspectOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [inspectionType, setInspectionType] = useState('PRE_TRIP');
  const [odometerKm, setOdometerKm] = useState('');
  const [damageNotes, setDamageNotes] = useState('');
  const [items, setItems] = useState(DEFAULT_CHECKLIST);

  const { data, isLoading } = useQuery({
    queryKey: ['inspections', activeOrg?.id],
    queryFn: () => apiFetch<{ inspections: any[]; incidents: any[] }>('/inspections'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-insp', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  const selectedInspVehicle = (vehData?.vehicles || []).find((v) => v.id === vehicleId) || null;
  const inspOdoCheck =
    selectedInspVehicle && odometerKm !== ''
      ? validateMonotonicOdometer(Number(odometerKm), Number(selectedInspVehicle.currentOdometerKm || 0))
      : null;

  const submitMutation = useMutation({
    mutationFn: () =>
      apiFetch('/inspections', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId,
          driverId: selectedInspVehicle?.assignedDriverId || null,
          tripId: selectedInspVehicle?.activeTrip?.id || null,
          inspectionType,
          odometerKm: Number(odometerKm),
          damageNotes,
          items,
        }),
      }),
    onSuccess: (res: any) => {
      if (res.inspection?.hasCriticalFailure) {
        toast.error('Critical inspection failure recorded — vehicle flagged Out of Service');
      } else {
        toast.success('Inspection passed and odometer synced');
      }
      invalidateFleetOdometerQueries(qc);
      setInspectOpen(false);
      setVehicleId('');
      setOdometerKm('');
      setDamageNotes('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const clearMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/inspections/${id}/clear`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Vehicle cleared as roadworthy and returned to Available');
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rows = data?.inspections || [];
  const incidentRows = data?.incidents || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Inspections &amp; Roadworthiness</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Pre/post-trip digital checklists · Critical failures automatically block trip dispatch
          </p>
        </div>
        {can('inspections:submit') && (
          <Button variant="emerald" size="sm" onClick={() => setInspectOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            <span>Submit Inspection</span>
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="h-48 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : rows.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="No inspections recorded" description="Submit a pre-trip checklist before vehicle dispatch." />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-3 px-4 font-semibold">Vehicle</th>
                  <th className="py-3 px-4 font-semibold">Type &amp; Odometer</th>
                  <th className="py-3 px-4 font-semibold">Result</th>
                  <th className="py-3 px-4 font-semibold">Notes</th>
                  <th className="py-3 px-4 font-semibold text-right">Clearance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                    <td className="py-3 px-4">
                      <div className="font-mono-tabular font-bold text-emerald-400">{i.vehicleReg}</div>
                      <div className="text-slate-400">{i.driverName || 'Inspector'}</div>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-200">
                      {i.inspectionType.replace('_', ' ')} · {i.odometerKm.toLocaleString()} km
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={i.overallResult} />
                      {i.hasCriticalFailure && (
                        <div className="text-[11px] text-rose-400 font-semibold flex items-center gap-1 mt-0.5">
                          <ShieldAlert className="w-3 h-3" /> Critical Failure ({i.approvalStatus})
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-300 max-w-xs">{i.damageNotes || 'No defects noted'}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2 justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildInspectionReceipt({
                                inspection: i,
                                organizationName: activeOrg?.name || 'FleetCore Workspace',
                                currency: activeOrg?.currency || 'KES',
                              })
                            )
                          }
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Certificate</span>
                        </Button>
                        {i.approvalStatus === 'FLAGGED' && can('inspections:approve') ? (
                          <Button
                            size="sm"
                            variant="emerald"
                            onClick={() => clearMutation.mutate(i.id)}
                            disabled={clearMutation.isPending}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Clear Safe</span>
                          </Button>
                        ) : (
                          <StatusText status={i.approvalStatus} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {incidentRows.length > 0 && (
        <GlassCard>
          <h2 className="text-base font-bold text-white mb-3">Roadside &amp; Yard Incidents</h2>
          <div className="space-y-2 text-xs">
            {incidentRows.map((inc) => (
              <div
                key={inc.id}
                role="button"
                tabIndex={0}
                onClick={() =>
                  cardNavigate(`/app/vehicles/${inc.vehicleId}`, 'vehicles:read', 'Fleet Vehicles')
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    cardNavigate(`/app/vehicles/${inc.vehicleId}`, 'vehicles:read', 'Fleet Vehicles');
                  }
                }}
                className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex justify-between gap-4 hover:bg-white/[0.08] hover:border-white/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 group"
              >
                <div>
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    <span>{inc.vehicleReg} · {inc.title}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-white transition-colors" />
                  </div>
                  <div className="text-slate-300 mt-0.5">{inc.description}</div>
                </div>
                <StatusText status={inc.severity} />
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <Modal open={inspectOpen} onOpenChange={setInspectOpen} title="Digital Vehicle Inspection" maxWidthClass="max-w-xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (inspOdoCheck && !inspOdoCheck.valid) return;
            submitMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput
                required
                value={vehicleId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setVehicleId(nextId);
                  const veh = (vehData?.vehicles || []).find((v) => v.id === nextId);
                  setOdometerKm(veh ? String(veh.currentOdometerKm ?? 0) : '');
                }}
              >
                <option value="">Select...</option>
                {(vehData?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Type</FieldLabel>
              <SelectInput value={inspectionType} onChange={(e) => setInspectionType(e.target.value)}>
                <option value="PRE_TRIP">Pre-Trip</option>
                <option value="POST_TRIP">Post-Trip</option>
                <option value="PERIODIC">Periodic</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Odometer (km)</FieldLabel>
              <Input
                type="number"
                required
                min={selectedInspVehicle?.currentOdometerKm ?? 0}
                value={odometerKm}
                onChange={(e) => setOdometerKm(e.target.value)}
              />
            </div>
          </div>
          {inspOdoCheck && !inspOdoCheck.valid && (
            <p className="text-xs text-rose-400">{inspOdoCheck.reason}</p>
          )}

          <div className="space-y-2">
            <FieldLabel>Checklist Items (Critical items lock vehicle if failed)</FieldLabel>
            {items.map((item, idx) => (
              <div key={item.key} className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-white/[0.04] border border-white/12 text-xs">
                <div>
                  <span className="font-semibold text-white">{item.label}</span>
                  <span className="text-slate-400"> · {item.category}{item.critical ? ' · Critical' : ''}</span>
                </div>
                <div className="flex gap-1">
                  {(['PASS', 'FAIL'] as const).map((choice) => (
                    <button
                      type="button"
                      key={choice}
                      onClick={() =>
                        setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, status: choice } : it)))
                      }
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                        item.status === choice
                          ? choice === 'PASS'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                          : 'bg-white/[0.06] border border-white/15 text-slate-300 hover:text-white'
                      }`}
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div>
            <FieldLabel>Damage / Defect Notes</FieldLabel>
            <Input value={damageNotes} onChange={(e) => setDamageNotes(e.target.value)} placeholder="Optional notes..." />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setInspectOpen(false)}>Cancel</Button>
            <Button type="submit" variant="emerald" disabled={submitMutation.isPending}>Submit Checklist</Button>
          </div>
        </form>
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}
