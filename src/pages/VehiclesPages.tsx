import React, { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Archive, ArrowLeft, Download, Plus, Printer, Search, Truck, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
import {
  findCatalogEntry,
  getCatalogModelsForMake,
  getDistinctCatalogMakes,
  KENYAN_LOGISTICS_CATALOG,
  type VehicleCatalogItem,
} from '../shared/vehicleCatalog.ts';
import {
  buildFuelReceipt,
  buildInspectionReceipt,
  buildMaintenanceReceipt,
  buildTripReceipt,
  type ReceiptDocument,
} from '../shared/receipts.ts';
import { invalidateFleetOdometerQueries } from '../lib/fleetSync.ts';
import { ReceiptAttachmentViewer } from '../components/ReceiptAttachmentInput.tsx';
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

const registerVehicleSchema = z.object({
  registrationNumber: z.string().min(3, 'Enter registration plate e.g. KDK 418M'),
  make: z.string().min(1, 'Make is required'),
  model: z.string().min(1, 'Model is required'),
  year: z.number().int().min(1980).max(2030),
  category: z.string().min(2),
  chassisNumber: z.string().min(3, 'Chassis number is required'),
  engineNumber: z.string().min(3, 'Engine number is required'),
  fuelType: z.enum(['Diesel', 'Petrol', 'Hybrid', 'Electric']),
  transmission: z.enum(['Manual', 'Automatic']),
  currentOdometerKm: z.number().int().min(0),
  purchasePrice: z.number().min(0),
  insuranceProvider: z.string().optional(),
  insuranceExpiry: z.string().optional(),
  ntsaInspectionExpiry: z.string().optional(),
});

type RegisterVehicleValues = z.infer<typeof registerVehicleSchema>;

export function VehiclesListPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('createdAt');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [customMakeMode, setCustomMakeMode] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [specAutoFilledLabel, setSpecAutoFilledLabel] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['vehicles', activeOrg?.id, search, statusFilter, sortBy, page],
    queryFn: () =>
      apiFetch<{ vehicles: any[]; pagination: { page: number; totalPages: number; total: number } }>(
        `/vehicles?search=${encodeURIComponent(search)}&status=${encodeURIComponent(statusFilter)}&sortBy=${sortBy}&page=${page}&limit=12`
      ),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: catalogData } = useQuery({
    queryKey: ['vehicle-catalog', activeOrg?.id],
    queryFn: () => apiFetch<{ catalog: VehicleCatalogItem[] }>('/vehicles/catalog'),
    enabled: Boolean(activeOrg?.id),
  });

  const catalogItems = catalogData?.catalog?.length
    ? catalogData.catalog
    : KENYAN_LOGISTICS_CATALOG;

  const form = useForm<RegisterVehicleValues>({
    resolver: zodResolver(registerVehicleSchema),
    defaultValues: {
      registrationNumber: '',
      make: '',
      model: '',
      year: 2023,
      category: 'Cargo Truck',
      chassisNumber: '',
      engineNumber: '',
      fuelType: 'Diesel',
      transmission: 'Manual',
      currentOdometerKm: 0,
      purchasePrice: 4500000,
    },
  });

  const selectedMake = form.watch('make');
  const selectedModel = form.watch('model');
  const availableMakes = getDistinctCatalogMakes(catalogItems);
  const modelsForSelectedMake = getCatalogModelsForMake(catalogItems, selectedMake);

  const handleMakeDropdownChange = (val: string) => {
    setSpecAutoFilledLabel(null);
    if (val === '__CUSTOM__') {
      setCustomMakeMode(true);
      setCustomModelMode(true);
      form.setValue('make', '', { shouldValidate: false });
      form.setValue('model', '', { shouldValidate: false });
      return;
    }
    setCustomMakeMode(false);
    setCustomModelMode(false);
    form.setValue('make', val, { shouldValidate: true });
    form.setValue('model', '', { shouldValidate: false });
  };

  const handleModelDropdownChange = (val: string) => {
    if (val === '__CUSTOM__') {
      setCustomModelMode(true);
      setSpecAutoFilledLabel(null);
      form.setValue('model', '', { shouldValidate: false });
      return;
    }
    setCustomModelMode(false);
    form.setValue('model', val, { shouldValidate: true });

    const matched = findCatalogEntry(catalogItems, selectedMake, val);
    if (matched) {
      form.setValue('category', matched.defaultCategory, { shouldValidate: true });
      form.setValue('fuelType', matched.defaultFuelType, { shouldValidate: true });
      form.setValue('transmission', matched.defaultTransmission, { shouldValidate: true });
      setSpecAutoFilledLabel(`${matched.make} ${matched.model} · ${matched.segment}`);
    } else {
      setSpecAutoFilledLabel(null);
    }
  };

  const createMutation = useMutation({
    mutationFn: (values: RegisterVehicleValues) =>
      apiFetch<{ vehicle: any; catalogSaved?: boolean }>('/vehicles', {
        method: 'POST',
        body: JSON.stringify(values),
      }),
    onSuccess: (res) => {
      toast.success(
        res?.catalogSaved
          ? 'Vehicle registered & custom make/model saved to catalog'
          : 'Vehicle registered to fleet'
      );
      qc.invalidateQueries({ queryKey: ['vehicles'] });
      qc.invalidateQueries({ queryKey: ['vehicle-catalog'] });
      setCreateOpen(false);
      setSearchParams({});
      setCustomMakeMode(false);
      setCustomModelMode(false);
      setSpecAutoFilledLabel(null);
      form.reset();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleExportCsv = async () => {
    try {
      const csvText = await apiFetch<string>('/reports/export?type=vehicles&format=csv');
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fleetcore-vehicles.csv';
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Vehicle CSV exported');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const vehicles = data?.vehicles || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Vehicle Registry</h1>
          <p className="text-xs text-slate-300 mt-0.5">
            {data?.pagination?.total ?? 0} active fleet units · Kenyan NTSA &amp; insurance tracking
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {can('reports:export') && (
            <Button variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </Button>
          )}
          {can('vehicles:write') && (
            <Button variant="emerald" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>Register Vehicle</span>
            </Button>
          )}
        </div>
      </div>

      <QueryErrorBanner
        title="Unable to load vehicle registry"
        error={error}
        onRetry={() => void refetch()}
      />

      {/* Filters */}
      <GlassCard className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <Input
              className="pl-9"
              placeholder="Search plate (e.g. KDK 418M), make, model, chassis..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <SelectInput
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="Available">Available</option>
            <option value="Assigned">Assigned</option>
            <option value="On Trip">On Trip</option>
            <option value="Under Maintenance">Under Maintenance</option>
            <option value="Out of Service">Out of Service</option>
            <option value="Inactive">Inactive</option>
          </SelectInput>
          <SelectInput value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="createdAt">Newest Registered</option>
            <option value="registrationNumber">Plate Number (A–Z)</option>
            <option value="currentOdometerKm">Odometer Reading</option>
            <option value="year">Manufacture Year</option>
          </SelectInput>
        </div>
      </GlassCard>

      {isLoading ? (
        <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={Truck}
          title="No matching vehicles"
          description="Adjust your search filters or register a new vehicle into this organization."
          action={
            can('vehicles:write') ? (
              <Button variant="emerald" onClick={() => setCreateOpen(true)}>
                Register Vehicle
              </Button>
            ) : undefined
          }
        />
      ) : (
        <GlassCard className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-slate-300">
                  <th className="py-3 px-4 font-semibold">Plate &amp; Unit</th>
                  <th className="py-3 px-4 font-semibold">Category &amp; Fuel</th>
                  <th className="py-3 px-4 font-semibold text-right">Odometer</th>
                  <th className="py-3 px-4 font-semibold">NTSA / Insurance</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((v) => (
                  <tr key={v.id} className="border-b border-white/10 hover:bg-white/[0.04]">
                    <td className="py-3 px-4">
                      <Link to={`/app/vehicles/${v.id}`} className="font-mono-tabular font-bold text-emerald-400 hover:text-emerald-300 hover:underline">
                        {v.registrationNumber}
                      </Link>
                      <div className="text-slate-300 mt-0.5">
                        {v.year} {v.make} {v.model}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-200">
                      {v.category} · {v.fuelType} · {v.transmission}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-white">
                      {v.currentOdometerKm.toLocaleString()} km
                    </td>
                    <td className="py-3 px-4 text-slate-300 font-mono-tabular">
                      <div>NTSA: {v.ntsaInspectionExpiry || 'Unset'}</div>
                      <div>Ins: {v.insuranceExpiry || 'Unset'}</div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={v.status} />
                      {!v.isSafeToOperate && (
                        <div className="text-[11px] text-rose-400 font-semibold mt-0.5">Safety Lock</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link to={`/app/vehicles/${v.id}`} className="text-emerald-400 font-semibold hover:text-emerald-300 hover:underline">
                        Inspect Profile
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && data.pagination.totalPages > 1 && (
            <div className="px-4 py-3 border-t border-white/10 flex items-center justify-between text-xs text-slate-300">
              <span>
                Page {data.pagination.page} of {data.pagination.totalPages}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= data.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </GlassCard>
      )}

      {/* Register Vehicle Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Register Fleet Vehicle"
        description="Add a commercial asset with Kenyan registration plate, chassis, and compliance dates."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={form.handleSubmit((vals) => createMutation.mutate(vals))} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Registration Plate</FieldLabel>
              <Input {...form.register('registrationNumber')} placeholder="KDP 210A" />
              {form.formState.errors.registrationNumber && (
                <p className="text-xs text-rose-400 mt-1">{form.formState.errors.registrationNumber.message}</p>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>Make (Kenyan Catalog)</FieldLabel>
                {customMakeMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomMakeMode(false);
                      setCustomModelMode(false);
                      setSpecAutoFilledLabel(null);
                      form.setValue('make', '');
                      form.setValue('model', '');
                    }}
                    className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 mb-1 cursor-pointer"
                  >
                    Use catalog
                  </button>
                )}
              </div>
              {customMakeMode ? (
                <Input
                  {...form.register('make')}
                  placeholder="Type custom make (e.g. Leyland)"
                />
              ) : (
                <SelectInput
                  value={selectedMake}
                  onChange={(e) => handleMakeDropdownChange(e.target.value)}
                >
                  <option value="">Select make...</option>
                  {availableMakes.map((makeName) => (
                    <option key={makeName} value={makeName}>
                      {makeName}
                    </option>
                  ))}
                  <option value="__CUSTOM__">Other / Enter make manually...</option>
                </SelectInput>
              )}
              {form.formState.errors.make && (
                <p className="text-xs text-rose-400 mt-1">{form.formState.errors.make.message}</p>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel>Model</FieldLabel>
                {customModelMode && !customMakeMode && modelsForSelectedMake.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomModelMode(false);
                      setSpecAutoFilledLabel(null);
                      form.setValue('model', '');
                    }}
                    className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 mb-1 cursor-pointer"
                  >
                    Use {selectedMake} models
                  </button>
                )}
              </div>
              {customModelMode || (selectedMake && modelsForSelectedMake.length === 0) ? (
                <Input
                  {...form.register('model')}
                  placeholder={selectedMake ? `Type ${selectedMake} model...` : 'Type vehicle model...'}
                />
              ) : (
                <SelectInput
                  value={selectedModel}
                  disabled={!selectedMake}
                  onChange={(e) => handleModelDropdownChange(e.target.value)}
                >
                  <option value="">
                    {selectedMake ? `Select ${selectedMake} model...` : 'Select make first...'}
                  </option>
                  {modelsForSelectedMake.map((entry) => (
                    <option key={`${entry.make}-${entry.model}`} value={entry.model}>
                      {entry.model}
                    </option>
                  ))}
                  {selectedMake && (
                    <option value="__CUSTOM__">Other / Enter model manually...</option>
                  )}
                </SelectInput>
              )}
              {form.formState.errors.model && (
                <p className="text-xs text-rose-400 mt-1">{form.formState.errors.model.message}</p>
              )}
            </div>
          </div>

          {(specAutoFilledLabel || customMakeMode || customModelMode) && (
            <div className="text-xs text-slate-300 px-3 py-2 rounded-lg bg-white/[0.04] border border-white/10">
              {specAutoFilledLabel ? (
                <span>
                  Suggested specs applied for <strong className="text-emerald-300">{specAutoFilledLabel}</strong> (editable below).
                </span>
              ) : (
                <span>
                  Manual entry active — saving this vehicle will automatically add the new make/model to your organization catalog.
                </span>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel>Year</FieldLabel>
              <Input type="number" {...form.register('year', { valueAsNumber: true })} />
            </div>
            <div>
              <FieldLabel>Category</FieldLabel>
              <SelectInput {...form.register('category')}>
                <option>Cargo Truck</option>
                <option>Delivery Van</option>
                <option>Utility Pickup</option>
                <option>Heavy Freight</option>
                <option>Passenger Shuttle</option>
                <option>Executive SUV</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Fuel Type</FieldLabel>
              <SelectInput {...form.register('fuelType')}>
                <option value="Diesel">Diesel</option>
                <option value="Petrol">Petrol</option>
                <option value="Hybrid">Hybrid</option>
                <option value="Electric">Electric</option>
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Transmission</FieldLabel>
              <SelectInput {...form.register('transmission')}>
                <option value="Manual">Manual</option>
                <option value="Automatic">Automatic</option>
              </SelectInput>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Chassis / VIN Number</FieldLabel>
              <Input {...form.register('chassisNumber')} placeholder="JAANPR75HN..." />
            </div>
            <div>
              <FieldLabel>Engine Number</FieldLabel>
              <Input {...form.register('engineNumber')} placeholder="4HK1-902112" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Current Odometer (km)</FieldLabel>
              <Input type="number" {...form.register('currentOdometerKm', { valueAsNumber: true })} />
            </div>
            <div>
              <FieldLabel>Purchase Price ({activeOrg?.currency || 'KES'})</FieldLabel>
              <Input type="number" {...form.register('purchasePrice', { valueAsNumber: true })} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Insurance Provider</FieldLabel>
              <Input {...form.register('insuranceProvider')} placeholder="Jubilee Allianz" />
            </div>
            <div>
              <FieldLabel>Insurance Expiry</FieldLabel>
              <Input type="date" {...form.register('insuranceExpiry')} />
            </div>
            <div>
              <FieldLabel>NTSA Inspection Expiry</FieldLabel>
              <Input type="date" {...form.register('ntsaInspectionExpiry')} />
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="emerald" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Saving...' : 'Save Vehicle'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function VehicleDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { activeOrg, apiFetch, can } = useAuth();
  const [assignOpen, setAssignOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState('');
  const [historyTab, setHistoryTab] = useState<'trips' | 'fuel' | 'maintenance' | 'inspections'>('trips');
  const [activeReceipt, setActiveReceipt] = useState<ReceiptDocument | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['vehicle-detail', activeOrg?.id, id],
    queryFn: () => apiFetch<any>(`/vehicles/${id}`),
    enabled: Boolean(activeOrg?.id && id),
  });

  const { data: driversData } = useQuery({
    queryKey: ['drivers-select', activeOrg?.id],
    queryFn: () => apiFetch<{ drivers: any[] }>('/drivers'),
    enabled: Boolean(activeOrg?.id) && can('drivers:read'),
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/vehicles/${id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ driverId: selectedDriverId }),
      }),
    onSuccess: () => {
      toast.success('Driver assigned to vehicle');
      invalidateFleetOdometerQueries(qc);
      setAssignOpen(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const archiveMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/vehicles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isArchived: true, status: 'Inactive' }),
      }),
    onSuccess: () => {
      toast.success('Vehicle archived');
      setArchiveOpen(false);
      navigate('/app/vehicles');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (isLoading) {
    return <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />;
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" onClick={() => navigate('/app/vehicles')}>
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Registry</span>
        </Button>
        <QueryErrorBanner
          title="Unable to load vehicle profile"
          error={error || new Error('Vehicle record could not be loaded.')}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const v = data.vehicle;
  const currency = activeOrg?.currency || 'KES';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate('/app/vehicles')}>
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </Button>
          <div>
            <h1 className="text-2xl font-bold font-mono-tabular text-white font-display">{v.registrationNumber}</h1>
            <p className="text-xs text-slate-300">
              {v.year} {v.make} {v.model} · {v.category} · <StatusText status={v.status} />
            </p>
          </div>
        </div>

        {can('vehicles:write') && (
          <div className="flex items-center gap-2.5">
            <Button variant="emerald" size="sm" onClick={() => setAssignOpen(true)}>
              <UserCheck className="w-3.5 h-3.5" />
              <span>Assign Driver</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setArchiveOpen(true)}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Archive</span>
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-4 space-y-4">
          <div className="aspect-[4/3] rounded-xl overflow-hidden border border-white/12 bg-slate-950">
            <img
              src={v.photoUrl || '/src/assets/images/fleet_vehicle_truck_1796553183071.jpg'}
              alt={v.registrationNumber}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-2 text-xs">
            <SpecRow label="Odometer" value={`${v.currentOdometerKm.toLocaleString()} km`} mono />
            <SpecRow label="Chassis / VIN" value={v.chassisNumber} mono />
            <SpecRow label="Engine No" value={v.engineNumber} mono />
            <SpecRow label="Fuel / Trans" value={`${v.fuelType} · ${v.transmission}`} />
            <SpecRow label="Est. Value" value={formatMoney(v.currentEstimatedValue, currency)} mono />
            <SpecRow label="Insurance Expiry" value={v.insuranceExpiry || 'Not set'} mono />
            <SpecRow label="NTSA Expiry" value={v.ntsaInspectionExpiry || 'Not set'} mono />
            <SpecRow label="Next Service" value={`${v.nextServiceOdometerKm.toLocaleString()} km`} mono />
          </div>
        </GlassCard>

        <div className="lg:col-span-8 space-y-5">
          <GlassCard>
            <h2 className="text-base font-bold text-white mb-3">Driver Assignment History</h2>
            {!(data.assignments?.length) ? (
              <p className="text-xs text-slate-400">No drivers assigned yet.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {(data.assignments || []).map((a: any) => (
                  <div key={a.id} className="flex items-center justify-between py-2 border-b border-white/10">
                    <div>
                      <span className="font-semibold text-white">{a.driverName}</span>
                      <span className="text-slate-400"> · {a.driverPhone}</span>
                    </div>
                    <StatusText status={a.isActive ? 'ACTIVE' : 'ENDED'} />
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">Vehicle Operational History &amp; Receipts</h2>
                <p className="text-xs text-slate-400">
                  Trips, fuel slips, workshop job cards, and safety certificates for {v.registrationNumber}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl">
                {[
                  { id: 'trips', label: `Trips (${data.trips?.length ?? 0})` },
                  { id: 'fuel', label: `Fuel (${data.fuelTransactions?.length ?? 0})` },
                  { id: 'maintenance', label: `Maintenance (${data.maintenanceRecords?.length ?? 0})` },
                  { id: 'inspections', label: `Inspections (${data.inspections?.length ?? 0})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setHistoryTab(t.id as any)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      historyTab === t.id
                        ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {historyTab === 'trips' && (
              !(data.trips?.length) ? (
                <p className="text-xs text-slate-400 py-3">No trips recorded for this vehicle yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {(data.trips || []).map((t: any) => (
                    <div key={t.id} className="py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          to={`/app/trips/${t.id}`}
                          className="font-mono-tabular font-semibold text-emerald-400 hover:text-emerald-300 hover:underline"
                        >
                          {t.tripCode}
                        </Link>
                        <span className="text-slate-200"> · {t.departureLocation} → {t.destination}</span>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {t.purpose} {t.distanceTravelledKm > 0 ? `· ${t.distanceTravelledKm} km` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusText status={t.status} />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildTripReceipt({
                                trip: t,
                                vehicle: v,
                                organizationName: activeOrg?.name || 'FleetCore Workspace',
                                currency,
                              })
                            )
                          }
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Receipt</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {historyTab === 'fuel' && (
              !(data.fuelTransactions?.length) ? (
                <p className="text-xs text-slate-400 py-3">No fuel fills logged for this vehicle yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {(data.fuelTransactions || []).map((f: any) => (
                    <div key={f.id} className="py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-white">
                          {f.station} · <span className="font-mono-tabular text-emerald-400">{Number(f.litres || 0).toFixed(1)} L</span>
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400">
                          {Number(f.odometerKm || 0).toLocaleString()} km
                          {f.calculatedEfficiencyKmPerL ? ` · ${f.calculatedEfficiencyKmPerL} km/L` : ''}
                        </div>
                        {f.reviewNotes && (
                          <div className="text-[11px] text-slate-300 mt-0.5">
                            Review note: {f.reviewNotes}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular font-semibold text-white">{formatMoney(f.totalAmount, currency)}</span>
                        <StatusText status={f.status} />
                        <ReceiptAttachmentViewer receiptUrl={f.receiptUrl} label="Attachment" />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildFuelReceipt({
                                tx: {
                                  ...f,
                                  vehicleReg: f.vehicleReg || v.registrationNumber,
                                },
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
                    </div>
                  ))}
                </div>
              )
            )}

            {historyTab === 'maintenance' && (
              !(data.maintenanceRecords?.length) ? (
                <p className="text-xs text-slate-400 py-3">No maintenance job cards recorded for this vehicle yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {(data.maintenanceRecords || []).map((r: any) => (
                    <div key={r.id} className="py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-white">{r.title}</div>
                        <div className="text-[11px] text-slate-400">
                          {r.garageName} · {r.maintenanceType} · {r.downtimeHours}h downtime
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular font-semibold text-white">{formatMoney(r.totalCost, currency)}</span>
                        <StatusText status={r.status} />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildMaintenanceReceipt({
                                record: {
                                  ...r,
                                  vehicleReg: r.vehicleReg || v.registrationNumber,
                                },
                                organizationName: activeOrg?.name || 'FleetCore Workspace',
                                currency,
                              })
                            )
                          }
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Job Card</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {historyTab === 'inspections' && (
              !(data.inspections?.length) ? (
                <p className="text-xs text-slate-400 py-3">No inspections recorded for this vehicle yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {(data.inspections || []).map((insp: any) => (
                    <div key={insp.id} className="py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-white font-mono-tabular">
                          {insp.inspectionType?.replace(/_/g, ' ')} · {Number(insp.odometerKm || 0).toLocaleString()} km
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {insp.damageNotes || 'No defects noted'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusText status={insp.overallResult} />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setActiveReceipt(
                              buildInspectionReceipt({
                                inspection: {
                                  ...insp,
                                  vehicleReg: insp.vehicleReg || v.registrationNumber,
                                  vehicleModel: `${v.make} ${v.model}`,
                                },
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
              )
            )}
          </GlassCard>
        </div>
      </div>

      <Modal open={assignOpen} onOpenChange={setAssignOpen} title={`Assign Driver to ${v.registrationNumber}`}>
        <div className="space-y-4">
          <div>
            <FieldLabel>Select Active Driver</FieldLabel>
            <SelectInput value={selectedDriverId} onChange={(e) => setSelectedDriverId(e.target.value)}>
              <option value="">Choose driver...</option>
              {(driversData?.drivers || []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fullName} ({d.licenceNumber} · {d.availabilityStatus})
                </option>
              ))}
            </SelectInput>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={!selectedDriverId || assignMutation.isPending}
              onClick={() => assignMutation.mutate()}
            >
              Confirm Assignment
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={archiveOpen} onOpenChange={setArchiveOpen} title={`Archive ${v.registrationNumber}`}>
        <div className="space-y-4">
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-3 text-xs text-slate-200 space-y-1">
            <div className="font-semibold text-amber-300">Confirm Fleet Registry Archive</div>
            <p>
              Archiving <span className="font-mono-tabular font-semibold text-white">{v.registrationNumber}</span> ({v.make} {v.model}) marks the unit Inactive and removes it from active dispatch queues while preserving all trips, fuel logs, maintenance, and inspection records.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setArchiveOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={archiveMutation.isPending}
              onClick={() => archiveMutation.mutate()}
            >
              {archiveMutation.isPending ? 'Archiving...' : 'Archive Vehicle'}
            </Button>
          </div>
        </div>
      </Modal>

      <ReceiptPreviewModal receipt={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}

function SpecRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-white/10">
      <span className="text-slate-400">{label}</span>
      <span className={`font-medium text-white ${mono ? 'font-mono-tabular' : ''}`}>{value}</span>
    </div>
  );
}
