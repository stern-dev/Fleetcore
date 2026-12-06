import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ClipboardCheck, Fuel, LayoutDashboard, Play, Route } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { Button, FieldLabel, GlassCard, Input, MaasaiDivider, SelectInput, StatusText } from '../components/ui/primitives.tsx';

export function DriverPortalPage() {
  const { user, activeOrg, apiFetch } = useAuth();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<'trips' | 'inspect' | 'fuel' | 'incident'>('trips');

  const [selectedVehicle, setSelectedVehicle] = useState('');
  const [odo, setOdo] = useState('68500');
  const [station, setStation] = useState('TotalEnergies Mombasa Rd');
  const [litres, setLitres] = useState('');
  const [unitPrice, setUnitPrice] = useState('171.50');
  const [incidentTitle, setIncidentTitle] = useState('');
  const [incidentDesc, setIncidentDesc] = useState('');
  const [incidentLoc, setIncidentLoc] = useState('');
  const [brakesOk, setBrakesOk] = useState<'PASS' | 'FAIL'>('PASS');
  const [tyresOk, setTyresOk] = useState<'PASS' | 'FAIL'>('PASS');
  const [lightsOk, setLightsOk] = useState<'PASS' | 'FAIL'>('PASS');

  const { data: tripsData } = useQuery({
    queryKey: ['driver-trips', activeOrg?.id],
    queryFn: () => apiFetch<{ trips: any[] }>('/trips'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: vehData } = useQuery({
    queryKey: ['driver-vehicles', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[] }>('/vehicles?limit=50'),
    enabled: Boolean(activeOrg?.id),
  });

  const tripAction = useMutation({
    mutationFn: ({ id, targetStatus, startOdometerKm, endOdometerKm }: any) =>
      apiFetch(`/trips/${id}/transition`, {
        method: 'POST',
        body: JSON.stringify({ targetStatus, startOdometerKm, endOdometerKm }),
      }),
    onSuccess: () => {
      toast.success('Trip status updated');
      qc.invalidateQueries({ queryKey: ['driver-trips'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitInspection = useMutation({
    mutationFn: () =>
      apiFetch('/inspections', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: selectedVehicle,
          inspectionType: 'PRE_TRIP',
          odometerKm: Number(odo),
          items: [
            { key: 'brakes', label: 'Service & Parking Brakes', category: 'Brakes', status: brakesOk, critical: true },
            { key: 'tyres', label: 'Tyres & Wheel Lugs', category: 'Tyres', status: tyresOk, critical: true },
            { key: 'lights', label: 'Headlamps & Signals', category: 'Lighting', status: lightsOk, critical: false },
          ],
        }),
      }),
    onSuccess: (res: any) => {
      if (res.inspection?.hasCriticalFailure) {
        toast.error('Critical defect reported — dispatch blocked for safety');
      } else {
        toast.success('Pre-trip inspection passed');
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitFuel = useMutation({
    mutationFn: () =>
      apiFetch('/fuel', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: selectedVehicle,
          station,
          fuelType: 'Diesel',
          litres: Number(litres),
          unitPrice: Number(unitPrice),
          odometerKm: Number(odo),
        }),
      }),
    onSuccess: () => {
      toast.success('Fuel fill logged');
      setLitres('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const submitIncident = useMutation({
    mutationFn: () =>
      apiFetch('/incidents', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: selectedVehicle,
          severity: 'MEDIUM',
          title: incidentTitle,
          description: incidentDesc,
          location: incidentLoc,
        }),
      }),
    onSuccess: () => {
      toast.success('Incident reported to Fleet Control');
      setIncidentTitle('');
      setIncidentDesc('');
      setIncidentLoc('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const trips = tripsData?.trips || [];
  const vehicles = vehData?.vehicles || [];

  return (
    <div className="min-h-screen kenya-ambient-bg pb-24 lg:pb-8 text-slate-100">
      <header className="sticky top-0 z-30 bg-[#060B14]/85 backdrop-blur-xl border-b border-white/10 text-white">
        <div className="h-14 px-4 flex items-center justify-between">
          <div className="min-w-0">
            <div className="text-sm font-bold truncate font-display">Driver Portal · {user?.fullName}</div>
          </div>
          <Link to="/app/dashboard" className="text-xs font-medium text-emerald-400 hover:text-emerald-300 flex items-center gap-1 whitespace-nowrap">
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Console</span>
          </Link>
        </div>
        <MaasaiDivider className="opacity-85" />
      </header>

      <main className="max-w-5xl mx-auto p-4 sm:p-6 space-y-5">
        <div className="hidden lg:flex items-center gap-1.5 p-1 bg-white/[0.06] border border-white/12 rounded-xl w-fit backdrop-blur-md">
          {[
            { id: 'trips', label: 'Assigned Trips' },
            { id: 'inspect', label: 'Pre-Trip Check' },
            { id: 'fuel', label: 'Log Fuel' },
            { id: 'incident', label: 'Report Incident' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id as any)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                activeTab === t.id
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === 'trips' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {trips.map((t) => (
              <GlassCard key={t.id} className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular font-bold text-emerald-400">{t.tripCode}</span>
                  <StatusText status={t.status} />
                </div>
                <div className="text-sm font-semibold text-white">
                  {t.departureLocation} → {t.destination}
                </div>
                <p className="text-xs text-slate-300">{t.purpose}</p>
                <div className="text-xs font-mono-tabular text-slate-400">
                  Vehicle: {t.vehicleReg || 'Unassigned'} · Driver: {t.driverName || 'Pending'}
                </div>

                {t.status === 'ASSIGNED' && (
                  <Button
                    variant="emerald"
                    className="w-full h-11"
                    onClick={() => tripAction.mutate({ id: t.id, targetStatus: 'IN_PROGRESS', startOdometerKm: 68200 })}
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Trip</span>
                  </Button>
                )}
                {t.status === 'IN_PROGRESS' && (
                  <Button
                    variant="primary"
                    className="w-full h-11"
                    onClick={() => {
                      const val = prompt('Enter ending odometer (km):', String((t.startOdometerKm || 0) + 150));
                      if (val) {
                        tripAction.mutate({ id: t.id, targetStatus: 'COMPLETED', endOdometerKm: Number(val) });
                      }
                    }}
                  >
                    Complete Trip &amp; Log Odometer
                  </Button>
                )}
              </GlassCard>
            ))}
          </div>
        )}

        {activeTab === 'inspect' && (
          <GlassCard className="max-w-lg mx-auto space-y-4">
            <h2 className="text-base font-bold text-white">Quick Pre-Trip Safety Check</h2>
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput value={selectedVehicle} onChange={(e) => setSelectedVehicle(e.target.value)}>
                <option value="">Choose assigned vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.registrationNumber} · {v.make}</option>
                ))}
              </SelectInput>
            </div>
            <div>
              <FieldLabel>Current Odometer (km)</FieldLabel>
              <Input type="number" value={odo} onChange={(e) => setOdo(e.target.value)} />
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
              disabled={!selectedVehicle || submitInspection.isPending}
              onClick={() => submitInspection.mutate()}
            >
              Submit Pre-Trip Inspection
            </Button>
          </GlassCard>
        )}

        {activeTab === 'fuel' && (
          <GlassCard className="max-w-lg mx-auto space-y-4">
            <h2 className="text-base font-bold text-white">Log Fuel Fill</h2>
            <div>
              <FieldLabel>Vehicle</FieldLabel>
              <SelectInput value={selectedVehicle} onChange={(e) => setSelectedVehicle(e.target.value)}>
                <option value="">Choose vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.registrationNumber} ({v.currentOdometerKm} km)</option>
                ))}
              </SelectInput>
            </div>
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
                <Input type="number" value={odo} onChange={(e) => setOdo(e.target.value)} />
              </div>
            </div>
            <Button
              variant="emerald"
              className="w-full h-12"
              disabled={!selectedVehicle || !litres || submitFuel.isPending}
              onClick={() => submitFuel.mutate()}
            >
              Submit Fuel Receipt
            </Button>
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
              Send Incident Alert
            </Button>
          </GlassCard>
        )}
      </main>

      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#060B14]/95 backdrop-blur-xl border-t border-white/12 grid grid-cols-4 items-center">
        {[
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
    </div>
  );
}
