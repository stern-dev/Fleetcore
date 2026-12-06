import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MapPin, Play, Plus, Radio, Square } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { Button, FieldLabel, GlassCard, Input, Modal, SelectInput, StatusText } from '../components/ui/primitives.tsx';

export function TrackingPage() {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const mapRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [wsConnected, setWsConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [geofenceOpen, setGeofenceOpen] = useState(false);

  const [manualVehicleId, setManualVehicleId] = useState('');
  const [manualLat, setManualLat] = useState('-1.2921');
  const [manualLng, setManualLng] = useState('36.8219');
  const [manualSpeed, setManualSpeed] = useState('48');

  const [gfName, setGfName] = useState('');
  const [gfType, setGfType] = useState('DEPOT');
  const [gfLat, setGfLat] = useState('-1.2921');
  const [gfLng, setGfLng] = useState('36.8219');
  const [gfRadius, setGfRadius] = useState('1500');

  const { data, isLoading } = useQuery({
    queryKey: ['tracking-fleet', activeOrg?.id],
    queryFn: () => apiFetch<{ vehicles: any[]; geofences: any[]; recentLocations: any[] }>('/tracking/fleet'),
    enabled: Boolean(activeOrg?.id),
  });

  // Real WebSocket room subscription
  useEffect(() => {
    if (!activeOrg?.id) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws?organizationId=${activeOrg.id}`);

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'location:updated' || msg.type === 'trip:updated') {
          qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg.id] });
        }
      } catch {
        // ignore malformed frame
      }
    };

    return () => ws.close();
  }, [activeOrg?.id, qc]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapRef.current || leafletMapRef.current) return;
    const map = L.map(mapRef.current, { center: [-1.75, 37.4], zoom: 6 });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    leafletMapRef.current = map;
    markersLayerRef.current = layer;

    return () => {
      map.remove();
      leafletMapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Render markers and geofences
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer || !data) return;
    layer.clearLayers();

    for (const gf of data.geofences || []) {
      const lat = Number(gf.centerLat);
      const lng = Number(gf.centerLng);
      L.circle([lat, lng], {
        radius: gf.radiusMeters,
        color: '#10B981',
        fillColor: '#10B981',
        fillOpacity: 0.14,
        weight: 1.5,
      })
        .bindPopup(`<strong>${gf.name}</strong><br/>${gf.zoneType} · Radius ${gf.radiusMeters}m`)
        .addTo(layer);
    }

    for (const v of data.vehicles || []) {
      if (!v.lastLat || !v.lastLng) continue;
      const lat = Number(v.lastLat);
      const lng = Number(v.lastLng);
      const color =
        v.status === 'On Trip'
          ? '#1D4ED8'
          : v.status === 'Out of Service'
            ? '#BB1924'
            : v.status === 'Under Maintenance'
              ? '#D97706'
              : '#006B3F';

      L.circleMarker([lat, lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${v.registrationNumber}</strong> (${v.make} ${v.model})<br/>Status: ${v.status}<br/>Speed: ${v.lastSpeedKmh || 0} km/h<br/>Source: ${v.lastLocationSource || 'MANUAL'}</div>`
        )
        .addTo(layer);
    }
  }, [data]);

  const stepSimMutation = useMutation({
    mutationFn: () => apiFetch<{ simulatedCount: number }>('/tracking/simulate/step', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  useEffect(() => {
    if (!streaming) return;
    const id = setInterval(() => {
      stepSimMutation.mutate();
    }, 3500);
    return () => clearInterval(id);
  }, [streaming]);

  const manualMutation = useMutation({
    mutationFn: () =>
      apiFetch('/tracking/ingest', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: manualVehicleId,
          lat: Number(manualLat),
          lng: Number(manualLng),
          speedKmh: Number(manualSpeed),
          source: 'MANUAL',
        }),
      }),
    onSuccess: (res: any) => {
      toast.success(
        res.geofenceEvents?.length
          ? `Position updated · Geofence ${res.geofenceEvents[0].event}: ${res.geofenceEvents[0].geofenceName}`
          : 'Manual GPS position updated'
      );
      qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg?.id] });
      setManualOpen(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const geofenceMutation = useMutation({
    mutationFn: () =>
      apiFetch('/tracking/geofences', {
        method: 'POST',
        body: JSON.stringify({
          name: gfName,
          zoneType: gfType,
          centerLat: Number(gfLat),
          centerLng: Number(gfLng),
          radiusMeters: Number(gfRadius),
        }),
      }),
    onSuccess: () => {
      toast.success('Geofence created');
      qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg?.id] });
      setGeofenceOpen(false);
      setGfName('');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const vehicles = data?.vehicles || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white font-display">Fleet Tracking &amp; Geofences</h1>
          <div className="flex items-center gap-2 text-xs text-slate-300 mt-1">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`}
              />
              <span>{wsConnected ? 'WebSocket Telemetry Connected' : 'Connecting WebSocket...'}</span>
            </span>
            <span>·</span>
            <span>OpenStreetMap · Simulated &amp; Manual Sources Explicitly Tagged</span>
          </div>
        </div>

        {can('tracking:write') && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={streaming ? 'danger' : 'emerald'}
              size="sm"
              onClick={() => setStreaming((s) => !s)}
            >
              {streaming ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{streaming ? 'Stop Simulated GPS' : 'Simulate Live GPS'}</span>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setManualOpen(true)}>
              <MapPin className="w-3.5 h-3.5" />
              <span>Manual Ping</span>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setGeofenceOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span>New Geofence</span>
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <GlassCard className="lg:col-span-8 p-2 overflow-hidden">
          <div ref={mapRef} className="w-full h-[480px] rounded-lg border border-white/10" />
        </GlassCard>

        <GlassCard className="lg:col-span-4 space-y-4 max-h-[500px] overflow-y-auto">
          <div>
            <h2 className="text-base font-bold text-white">Vehicle Positions</h2>
            <p className="text-xs text-slate-400">Click coordinates or run simulation to broadcast updates</p>
          </div>

          {isLoading ? (
            <p className="text-xs text-slate-400">Loading telemetry...</p>
          ) : (
            <div className="space-y-2.5">
              {vehicles.map((v) => (
                <div key={v.id} className="p-3 rounded-lg bg-white/[0.04] border border-white/12 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-emerald-400">{v.registrationNumber}</span>
                    <StatusText status={v.status} />
                  </div>
                  <div className="text-slate-300 mt-1">
                    {v.make} {v.model}
                  </div>
                  <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between font-mono-tabular text-[11px] text-slate-400">
                    <span>
                      {v.lastLat ? `${Number(v.lastLat).toFixed(4)}, ${Number(v.lastLng).toFixed(4)}` : 'No fix'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-300">
                      <Radio className="w-3 h-3 text-sky-400" />
                      {v.lastLocationSource || 'MANUAL'} · {v.lastSpeedKmh || 0} km/h
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      <Modal open={manualOpen} onOpenChange={setManualOpen} title="Submit Manual Location Update">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            manualMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <FieldLabel>Vehicle</FieldLabel>
            <SelectInput required value={manualVehicleId} onChange={(e) => setManualVehicleId(e.target.value)}>
              <option value="">Select vehicle...</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registrationNumber} · {v.make} {v.model}
                </option>
              ))}
            </SelectInput>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Latitude</FieldLabel>
              <Input value={manualLat} onChange={(e) => setManualLat(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Longitude</FieldLabel>
              <Input value={manualLng} onChange={(e) => setManualLng(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Speed (km/h)</FieldLabel>
              <Input type="number" value={manualSpeed} onChange={(e) => setManualSpeed(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setManualOpen(false)}>Cancel</Button>
            <Button type="submit" variant="emerald" disabled={!manualVehicleId || manualMutation.isPending}>
              Update Position
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={geofenceOpen} onOpenChange={setGeofenceOpen} title="Create Depot / Corridor Geofence">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            geofenceMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Zone Name</FieldLabel>
              <Input required value={gfName} onChange={(e) => setGfName(e.target.value)} placeholder="e.g. Eldoret Depot" />
            </div>
            <div>
              <FieldLabel>Zone Type</FieldLabel>
              <SelectInput value={gfType} onChange={(e) => setGfType(e.target.value)}>
                <option value="DEPOT">Depot</option>
                <option value="PORT">Port / Terminal</option>
                <option value="CHECKPOINT">Weighbridge</option>
                <option value="CUSTOMER">Customer Site</option>
              </SelectInput>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <FieldLabel>Center Lat</FieldLabel>
              <Input value={gfLat} onChange={(e) => setGfLat(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Center Lng</FieldLabel>
              <Input value={gfLng} onChange={(e) => setGfLng(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Radius (m)</FieldLabel>
              <Input type="number" value={gfRadius} onChange={(e) => setGfRadius(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setGeofenceOpen(false)}>Cancel</Button>
            <Button type="submit" variant="emerald" disabled={geofenceMutation.isPending}>
              Save Geofence
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
