import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Archive, ArrowUpRight, CheckCircle2, ClipboardCheck, Pencil, Plus, Printer, RotateCcw, ShieldAlert, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useOfflineSync } from '../context/OfflineSyncContext.tsx';
import { isOfflineNetworkError, mergeInspectionsWithQueue } from '../shared/offlineSync.ts';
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
import { QueryErrorBanner } from '../components/ErrorBoundary.tsx';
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
  const [includeArchivedSchedules, setIncludeArchivedSchedules] = useState(false);

  const [vehicleId, setVehicleId] = useState('');
  const [type, setType] = useState('PREVENTIVE');
  const [title, setTitle] = useState('');
  const [garageName, setGarageName] = useState('AutoXpress Industrial Area');
  const [mechanicName, setMechanicName] = useState('');
  const [labourCost, setLabourCost] = useState('0');
  const [partsCost, setPartsCost] = useState('0');
  const [downtimeHours, setDowntimeHours] = useState('4');
  const [serviceOdometerKm, setServiceOdometerKm] = useState('');

  // Recurring service schedule state
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<any | null>(null);
  const [archiveScheduleTarget, setArchiveScheduleTarget] = useState<any | null>(null);
  const [schedVehicleId, setSchedVehicleId] = useState('');
  const [schedServiceType, setSchedServiceType] = useState('');
  const [schedIntervalKm, setSchedIntervalKm] = useState('10000');
  const [schedIntervalDays, setSchedIntervalDays] = useState('180');
  const [schedNextDueKm, setSchedNextDueKm] = useState('');
  const [schedNextDueDate, setSchedNextDueDate] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['maintenance', activeOrg?.id, includeArchivedSchedules],
    queryFn: () =>
      apiFetch<{ records: any[]; schedules: any[] }>(
        `/maintenance${includeArchivedSchedules ? '?includeArchived=true' : ''}`
      ),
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

  const saveScheduleMutation = useMutation({
    mutationFn: () => {
      const payload = {
        serviceType: schedServiceType.trim(),
        intervalKm: schedIntervalKm ? Number(schedIntervalKm) : null,
        intervalDays: schedIntervalDays ? Number(schedIntervalDays) : null,
        nextDueOdometerKm: schedNextDueKm !== '' ? Number(schedNextDueKm) : null,
        nextDueDate: schedNextDueDate || null,
      };
      if (editingSchedule) {
        return apiFetch(`/maintenance/schedules/${editingSchedule.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/maintenance/schedules', {
        method: 'POST',
        body: JSON.stringify({ vehicleId: schedVehicleId, ...payload }),
      });
    },
    onSuccess: () => {
      toast.success(editingSchedule ? 'Service schedule updated' : 'Recurring service schedule created');
      setScheduleModalOpen(false);
      setEditingSchedule(null);
      qc.invalidateQueries({ queryKey: ['maintenance'] });
      invalidateFleetOdometerQueries(qc);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleArchiveScheduleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiFetch(`/maintenance/schedules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: (_res, vars) => {
      toast.success(vars.isActive ? 'Service schedule restored' : 'Service schedule archived');
      setArchiveScheduleTarget(null);
      qc.invalidateQueries({ queryKey: ['maintenance'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openCreateScheduleModal = () => {
    setEditingSchedule(null);
    setSchedVehicleId('');
    setSchedServiceType('');
    setSchedIntervalKm('10000');
    setSchedIntervalDays('180');
    setSchedNextDueKm('');
    setSchedNextDueDate('');
    setScheduleModalOpen(true);
  };

  const openEditScheduleModal = (sched: any) => {
    setEditingSchedule(sched);
    setSchedVehicleId(sched.vehicleId || '');
    setSchedServiceType(sched.serviceType || '');
    setSchedIntervalKm(sched.intervalKm != null ? String(sched.intervalKm) : '');
    setSchedIntervalDays(sched.intervalDays != null ? String(sched.intervalDays) : '');
    setSchedNextDueKm(sched.nextDueOdometerKm != null ? String(sched.nextDueOdometerKm) : '');
    setSchedNextDueDate(sched.nextDueDate || '');
    setScheduleModalOpen(true);
  };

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

      <QueryErrorBanner
        title="Unable to load workshop work orders"
        error={error}
        onRetry={() => void refetch()}
      />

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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-bold text-white">Service Schedules</h2>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIncludeArchivedSchedules((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                  includeArchivedSchedules
                    ? 'bg-white/15 border-white/25 text-white'
                    : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                {includeArchivedSchedules ? 'Showing Archived' : 'Show Archived'}
              </button>
              {can('maintenance:write') && (
                <Button variant="outline" size="sm" onClick={openCreateScheduleModal}>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Schedule</span>
                </Button>
              )}
            </div>
          </div>
          {schedules.length === 0 ? (
            <p className="text-xs text-slate-400">
              {includeArchivedSchedules
                ? 'No service schedules found.'
                : 'No active service schedules configured.'}
            </p>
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
                  className={`p-3 rounded-lg border text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 group ${
                    s.isActive
                      ? 'bg-white/[0.04] border-white/12 hover:bg-white/[0.08] hover:border-white/25'
                      : 'bg-white/[0.02] border-white/8 opacity-65 hover:opacity-90'
                  }`}
                >
                  <div className="flex justify-between items-center gap-2 font-semibold">
                    <span className="font-mono-tabular text-emerald-400 flex items-center gap-1">
                      <span>{s.vehicleReg}</span>
                      <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-white transition-colors" />
                    </span>
                    {!s.isActive ? (
                      <span className="text-slate-400">Archived</span>
                    ) : remainingKm !== null ? (
                      <span className={remainingKm <= 1000 ? 'text-rose-400' : 'text-emerald-400'}>
                        {remainingKm <= 0 ? 'Overdue' : `${remainingKm.toLocaleString()} km left`}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-slate-200 mt-1 font-medium">{s.serviceType}</div>
                  <div className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                    Due: {s.nextDueOdometerKm != null ? `${s.nextDueOdometerKm.toLocaleString()} km` : '—'}
                    {s.nextDueDate ? ` · ${s.nextDueDate}` : ''}
                    {s.intervalKm ? ` · Every ${Number(s.intervalKm).toLocaleString()} km` : ''}
                  </div>
                  {can('maintenance:write') && (
                    <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditScheduleModal(s);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 text-[11px] cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      {s.isActive ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setArchiveScheduleTarget(s);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] cursor-pointer"
                        >
                          <Archive className="w-3 h-3" />
                          <span>Archive</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleArchiveScheduleMutation.mutate({ id: s.id, isActive: true });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  )}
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

      <Modal
        open={scheduleModalOpen}
        onOpenChange={(open) => {
          setScheduleModalOpen(open);
          if (!open) setEditingSchedule(null);
        }}
        title={editingSchedule ? `Edit Service Schedule · ${editingSchedule.vehicleReg}` : 'New Recurring Service Schedule'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveScheduleMutation.mutate();
          }}
          className="space-y-3"
        >
          {!editingSchedule && (
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput
                required
                value={schedVehicleId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSchedVehicleId(nextId);
                  const veh = (vehData?.vehicles || []).find((v) => v.id === nextId);
                  if (veh) {
                    const interval = Number(schedIntervalKm || 10000);
                    setSchedNextDueKm(String(Number(veh.currentOdometerKm || 0) + interval));
                  }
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
          )}

          <div>
            <FieldLabel>Service Type</FieldLabel>
            <Input
              required
              value={schedServiceType}
              onChange={(e) => setSchedServiceType(e.target.value)}
              placeholder="e.g. Major Engine Oil & Filter Service"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Interval (km, min 500)</FieldLabel>
              <Input
                type="number"
                min={500}
                value={schedIntervalKm}
                onChange={(e) => setSchedIntervalKm(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel>Interval (days, min 7)</FieldLabel>
              <Input
                type="number"
                min={7}
                value={schedIntervalDays}
                onChange={(e) => setSchedIntervalDays(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Next Due Odometer (km)</FieldLabel>
              <Input
                type="number"
                min={0}
                value={schedNextDueKm}
                onChange={(e) => setSchedNextDueKm(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel>Next Due Date</FieldLabel>
              <Input
                type="date"
                value={schedNextDueDate}
                onChange={(e) => setSchedNextDueDate(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setScheduleModalOpen(false);
                setEditingSchedule(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="emerald"
              disabled={saveScheduleMutation.isPending || (!editingSchedule && !schedVehicleId) || schedServiceType.trim().length < 3}
            >
              {saveScheduleMutation.isPending
                ? 'Saving...'
                : editingSchedule
                  ? 'Save Changes'
                  : 'Create Schedule'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(archiveScheduleTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveScheduleTarget(null);
        }}
        title={archiveScheduleTarget ? `Archive Schedule · ${archiveScheduleTarget.vehicleReg}` : 'Archive Schedule'}
      >
        {archiveScheduleTarget && (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-3 text-xs text-slate-200 space-y-1">
              <div className="font-semibold text-amber-300">Archive Service Schedule Reminder</div>
              <p>
                Archiving <strong className="text-white">{archiveScheduleTarget.serviceType}</strong> for{' '}
                <span className="font-mono-tabular font-semibold text-white">{archiveScheduleTarget.vehicleReg}</span> hides it from active service reminders while preserving maintenance history. You can restore it anytime from Show Archived.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setArchiveScheduleTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={toggleArchiveScheduleMutation.isPending}
                onClick={() =>
                  toggleArchiveScheduleMutation.mutate({ id: archiveScheduleTarget.id, isActive: false })
                }
              >
                {toggleArchiveScheduleMutation.isPending ? 'Archiving...' : 'Confirm Archive'}
              </Button>
            </div>
          </div>
        )}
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
  const {
    isOnline,
    snapshot,
    pendingInspections,
    queueInspection,
    removeQueuedInspection,
    saveInspectionsSnapshot,
    saveVehiclesSnapshot,
  } = useOfflineSync();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();
  const [inspectOpen, setInspectOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [inspectionType, setInspectionType] = useState<'PRE_TRIP' | 'POST_TRIP' | 'ADHOC'>('PRE_TRIP');
  const [odometerKm, setOdometerKm] = useState('');
  const [damageNotes, setDamageNotes] = useState('');
  const [items, setItems] = useState(DEFAULT_CHECKLIST);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['inspections', activeOrg?.id],
    queryFn: () => apiFetch<{ inspections: any[]; incidents: any[] }>('/inspections'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: vehData } = useQuery({
    queryKey: ['vehicles-insp', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  useEffect(() => {
    if (data?.inspections) {
      void saveInspectionsSnapshot(data.inspections);
    }
  }, [data?.inspections, saveInspectionsSnapshot]);

  useEffect(() => {
    if (vehData?.vehicles) {
      void saveVehiclesSnapshot(vehData.vehicles);
    }
  }, [saveVehiclesSnapshot, vehData?.vehicles]);

  const availableVehicles = vehData?.vehicles ?? (snapshot?.assignedVehicles || []);
  const selectedInspVehicle = availableVehicles.find((v) => v.id === vehicleId) || null;
  const inspOdoCheck =
    selectedInspVehicle && odometerKm !== ''
      ? validateMonotonicOdometer(Number(odometerKm), Number(selectedInspVehicle.currentOdometerKm || 0))
      : null;

  const submitMutation = useMutation({
    mutationFn: async () => {
      const queueLocally = () =>
        queueInspection({
          vehicleId,
          vehicleReg: selectedInspVehicle?.registrationNumber || 'Vehicle',
          vehicleModel: selectedInspVehicle ? `${selectedInspVehicle.make} ${selectedInspVehicle.model}` : undefined,
          driverId: selectedInspVehicle?.assignedDriverId || null,
          driverName: selectedInspVehicle?.assignedDriverName || null,
          tripId: selectedInspVehicle?.activeTrip?.id || null,
          inspectionType,
          odometerKm: Number(odometerKm),
          damageNotes: damageNotes.trim() || undefined,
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
            vehicleId,
            driverId: selectedInspVehicle?.assignedDriverId || null,
            tripId: selectedInspVehicle?.activeTrip?.id || null,
            inspectionType,
            odometerKm: Number(odometerKm),
            damageNotes,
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
      if (res.queued) {
        toast.success('Inspection saved offline · Will sync automatically when connected');
      } else if (res.inspection?.hasCriticalFailure) {
        toast.error('Critical inspection failure recorded — vehicle flagged Out of Service');
      } else {
        toast.success('Inspection passed and odometer synced');
      }
      if (!res.queued) {
        invalidateFleetOdometerQueries(qc);
      }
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

  const usingOfflineInspections =
    !data?.inspections && (!isOnline || isOfflineNetworkError(error)) && Boolean(snapshot);
  const serverRows = data?.inspections ?? (usingOfflineInspections ? snapshot?.recentInspections || [] : []);
  const rows = mergeInspectionsWithQueue(serverRows, pendingInspections);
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

      {usingOfflineInspections && snapshot && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-2.5 text-xs text-amber-200">
          Offline Snapshot ({new Date(snapshot.cachedAt).toLocaleTimeString()}) · Recent inspections are cached locally and new checklists will queue until connected.
        </div>
      )}

      <QueryErrorBanner
        title="Unable to load inspection & incident records"
        error={usingOfflineInspections ? null : error}
        onRetry={() => void refetch()}
      />

      {isLoading && !usingOfflineInspections && rows.length === 0 ? (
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
                        {i.isOfflineQueued && i.syncStatus === 'FAILED' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void removeQueuedInspection(i.id)}
                            className="text-rose-300 hover:text-rose-200"
                          >
                            Discard
                          </Button>
                        )}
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
                  const veh = availableVehicles.find((v) => v.id === nextId);
                  setOdometerKm(veh ? String(veh.currentOdometerKm ?? 0) : '');
                }}
              >
                <option value="">Select...</option>
                {availableVehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} ({Number(v.currentOdometerKm || 0).toLocaleString()} km)
                  </option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Type</FieldLabel>
              <SelectInput
                value={inspectionType}
                onChange={(e) => setInspectionType(e.target.value as 'PRE_TRIP' | 'POST_TRIP' | 'ADHOC')}
              >
                <option value="PRE_TRIP">Pre-Trip</option>
                <option value="POST_TRIP">Post-Trip</option>
                <option value="ADHOC">Periodic</option>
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
