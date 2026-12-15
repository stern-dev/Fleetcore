import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  Crosshair,
  Layers,
  MapPin,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Square,
} from 'lucide-react';
import {
  CanTelemetryGaugesGrid,
  CanTelemetryTrendChart,
  Elm327AdapterPanel,
  TelematicsAlertFeed,
  type TelematicsAlertRecord,
  type TelematicsSampleRecord,
} from '../components/TelematicsComponents.tsx';
import type { SimulatedFaultScenario } from '../shared/obd2.ts';
import { TripRouteReplay } from '../components/TripRouteReplay.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useCardNavigate } from '../lib/navigation.ts';
import {
  buildVehicleTelemetryTrails,
  computeStatusCounts,
  computeTrafficCorridors,
  CORE_STATUS_FILTERS,
  extractCoordinateBounds,
  filterTrackingVehicles,
  isValidCoordinate,
  TRAFFIC_LEGEND_ITEMS,
  type TrackingGeofence,
  type TrackingLocationPing,
  type TrackingVehicle,
  type VehicleStatusFilter,
} from '../lib/trackingMap.ts';
import {
  Button,
  FieldLabel,
  GlassCard,
  Input,
  Modal,
  SelectInput,
  StatusText,
} from '../components/ui/primitives.tsx';

const DEFAULT_KENYA_CENTER: [number, number] = [-1.75, 37.4];
const DEFAULT_KENYA_ZOOM = 6;
const EMPTY_TRACKING_VEHICLES: TrackingVehicle[] = [];
const EMPTY_TRACKING_GEOFENCES: TrackingGeofence[] = [];
const EMPTY_TRACKING_LOCATIONS: TrackingLocationPing[] = [];

export function TrackingPage() {
  const { activeOrg, apiFetch, can, token } = useAuth();
  const cardNavigate = useCardNavigate();
  const qc = useQueryClient();

  const mapRef = useRef<HTMLDivElement | null>(null);
  const overlayControlsRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const trafficLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const prevFilterRef = useRef<VehicleStatusFilter>('ALL');

  const [wsConnected, setWsConnected] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [canStreaming, setCanStreaming] = useState(false);
  const [canFaultScenario, setCanFaultScenario] = useState<SimulatedFaultScenario>('NONE');
  const [customCanFrameHex, setCustomCanFrameHex] = useState('');
  const [canTab, setCanTab] = useState<'gauges' | 'alerts' | 'elm327'>('gauges');
  const [selectedTelemetryVehicleId, setSelectedTelemetryVehicleId] = useState('');
  const [replayTripId, setReplayTripId] = useState('');
  const [showTraffic, setShowTraffic] = useState(false);
  const [statusFilter, setStatusFilter] = useState<VehicleStatusFilter>('ALL');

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
    queryFn: () =>
      apiFetch<{
        vehicles: TrackingVehicle[];
        geofences: TrackingGeofence[];
        recentLocations: TrackingLocationPing[];
      }>('/tracking/fleet'),
    enabled: Boolean(activeOrg?.id),
  });

  const vehicles = data?.vehicles ?? EMPTY_TRACKING_VEHICLES;
  const geofences = data?.geofences ?? EMPTY_TRACKING_GEOFENCES;
  const recentLocations = data?.recentLocations ?? EMPTY_TRACKING_LOCATIONS;

  const activeTelemetryVehicleId = selectedTelemetryVehicleId || vehicles[0]?.id || '';

  const { data: telematicsFleetData } = useQuery({
    queryKey: ['telematics-fleet', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        vehicles: TrackingVehicle[];
        alerts: TelematicsAlertRecord[];
        summary: {
          streamingVehicles: number;
          activeCriticalAlerts: number;
          activeWarningAlerts: number;
          avgFuelRateLph: number;
        };
      }>('/telematics/fleet'),
    enabled: Boolean(activeOrg?.id),
  });

  const { data: selectedVehicleTelematics } = useQuery({
    queryKey: ['telematics-vehicle', activeTelemetryVehicleId],
    queryFn: () =>
      apiFetch<{
        vehicle: TrackingVehicle;
        samples: TelematicsSampleRecord[];
        alerts: TelematicsAlertRecord[];
      }>(`/telematics/vehicles/${activeTelemetryVehicleId}`),
    enabled: Boolean(activeOrg?.id && activeTelemetryVehicleId),
  });

  const { data: replayTripsData } = useQuery({
    queryKey: ['tracking-replay-trips', activeOrg?.id],
    queryFn: () => apiFetch<{ trips: any[] }>('/trips?limit=25'),
    enabled: Boolean(activeOrg?.id) && can('trips:read'),
  });
  const replayTrips = replayTripsData?.trips || [];
  const activeReplayTripId = replayTripId || replayTrips[0]?.id || '';

  const statusCounts = useMemo(() => computeStatusCounts(vehicles), [vehicles]);
  const filteredVehicles = useMemo(
    () => filterTrackingVehicles(vehicles, statusFilter),
    [vehicles, statusFilter]
  );

  const statusFilterTabs = useMemo(() => {
    const base = [...CORE_STATUS_FILTERS];
    if (statusCounts.Assigned > 0) {
      base.splice(2, 0, { key: 'Assigned', label: 'Assigned', accentColor: '#A855F7' });
    }
    return base;
  }, [statusCounts.Assigned]);

  const trafficCorridors = useMemo(() => computeTrafficCorridors(vehicles), [vehicles]);
  const vehicleTrails = useMemo(
    () => buildVehicleTelemetryTrails(filteredVehicles, recentLocations),
    [filteredVehicles, recentLocations]
  );

  const centerOnFleet = useCallback(
    (notifyWhenEmpty = false) => {
      const map = leafletMapRef.current;
      if (!map) return;

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const animate = !prefersReducedMotion;

      const { points, source } = extractCoordinateBounds(filteredVehicles, geofences);

      if (points.length === 0) {
        map.setView(DEFAULT_KENYA_CENTER, DEFAULT_KENYA_ZOOM, { animate });
        if (notifyWhenEmpty) {
          toast.info('No GPS coordinates available yet — centered on Kenya overview');
        }
        return;
      }

      if (notifyWhenEmpty && source === 'geofences') {
        toast.info('No vehicles in this filter have GPS fixes — centered on geofences');
      }

      if (points.length === 1) {
        map.setView(points[0], 13, { animate });
        return;
      }

      const bounds = L.latLngBounds(points);
      map.fitBounds(bounds, {
        padding: [56, 56],
        maxZoom: 14,
        animate,
      });
    },
    [filteredVehicles, geofences]
  );

  // Real WebSocket room subscription (authenticated)
  useEffect(() => {
    if (!activeOrg?.id || !token) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${protocol}//${window.location.host}/ws?organizationId=${encodeURIComponent(activeOrg.id)}&token=${encodeURIComponent(token)}`
    );

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'location:updated' || msg.type === 'trip:updated') {
          qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg.id] });
        } else if (msg.type === 'geofence:breach') {
          qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg.id] });
          qc.invalidateQueries({ queryKey: ['notifications-badge'] });
          if (msg.payload?.geofenceName) {
            toast.info(
              `${msg.payload.registrationNumber || 'Vehicle'} ${msg.payload.event === 'ENTRY' ? 'entered' : 'exited'} ${msg.payload.geofenceName}`
            );
          }
        } else if (msg.type === 'telematics:frame') {
          qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg.id] });
          qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg.id] });
          if (msg.payload?.vehicleId) {
            qc.invalidateQueries({ queryKey: ['telematics-vehicle', msg.payload.vehicleId] });
          }
        } else if (msg.type === 'telematics:alert' || msg.type === 'maintenance:created') {
          qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg.id] });
          qc.invalidateQueries({ queryKey: ['telematics-vehicle'] });
          qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg.id] });
          if (msg.type === 'telematics:alert' && msg.payload?.status === 'ACTIVE') {
            if (msg.payload.severity === 'CRITICAL') {
              toast.error(msg.payload.title || 'Critical CAN diagnostic fault detected');
            } else {
              toast.warning(msg.payload.title || 'CAN diagnostic warning detected');
            }
          }
        }
      } catch {
        // ignore malformed frame
      }
    };

    return () => ws.close();
  }, [activeOrg?.id, token, qc]);

  // Initialize Leaflet map once with dedicated traffic pane below markers
  useEffect(() => {
    if (!mapRef.current || leafletMapRef.current) return;
    const map = L.map(mapRef.current, { center: DEFAULT_KENYA_CENTER, zoom: DEFAULT_KENYA_ZOOM });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    const trafficPane = map.createPane('trafficPane');
    trafficPane.style.zIndex = '360';

    const trafficLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);

    leafletMapRef.current = map;
    trafficLayerRef.current = trafficLayer;
    markersLayerRef.current = markersLayer;

    return () => {
      map.remove();
      leafletMapRef.current = null;
      trafficLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Prevent map drag/scroll from firing when interacting with the floating control bar
  useEffect(() => {
    const el = overlayControlsRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  }, []);

  // Render traffic corridors and telemetry flow lines when traffic overlay is enabled
  useEffect(() => {
    const layer = trafficLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (!showTraffic) return;

    for (const corridor of trafficCorridors) {
      L.polyline(corridor.points, {
        pane: 'trafficPane',
        color: corridor.color,
        weight: 6,
        opacity: 0.62,
        lineCap: 'round',
        lineJoin: 'round',
      })
        .bindPopup(
          `<div style="font-size:12px;">
            <strong>${corridor.name}</strong> (${corridor.corridorCode})<br/>
            Condition: <strong>${corridor.label}</strong><br/>
            Est. Corridor Speed: ${corridor.avgSpeedKmh} km/h<br/>
            Active Fleet Pings Nearby: ${corridor.activeVehicleCount}
          </div>`
        )
        .addTo(layer);
    }

    for (const trail of vehicleTrails) {
      L.polyline(trail.points, {
        pane: 'trafficPane',
        color: trail.color,
        weight: 3,
        opacity: 0.9,
        dashArray: '6, 6',
      })
        .bindPopup(
          `<div style="font-size:12px;">
            <strong>${trail.registrationNumber} Telemetry Trail</strong><br/>
            Status: ${trail.status}<br/>
            Latest Speed: ${trail.latestSpeedKmh} km/h<br/>
            Waypoints: ${trail.points.length}
          </div>`
        )
        .addTo(layer);
    }
  }, [showTraffic, trafficCorridors, vehicleTrails]);

  // Render geofences and status-filtered vehicle markers
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer || !data) return;
    layer.clearLayers();

    for (const gf of geofences) {
      if (!isValidCoordinate(gf.centerLat, gf.centerLng)) continue;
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

    for (const v of filteredVehicles) {
      if (!isValidCoordinate(v.lastLat, v.lastLng)) continue;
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
  }, [data, geofences, filteredVehicles]);

  // Auto-fit map bounds only when statusFilter changes (never on live WebSocket updates)
  useEffect(() => {
    if (prevFilterRef.current === statusFilter) return;
    prevFilterRef.current = statusFilter;
    centerOnFleet(false);
  }, [statusFilter, centerOnFleet]);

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

  const stepCanSimMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ simulatedCount: number }>('/telematics/simulate/step', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId: activeTelemetryVehicleId || undefined,
          injectFault: canFaultScenario,
          customFrameHex: customCanFrameHex.trim() || undefined,
          applyCustomPidRules: true,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['telematics-fleet', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-vehicle', activeTelemetryVehicleId] });
      qc.invalidateQueries({ queryKey: ['tracking-fleet', activeOrg?.id] });
      qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg?.id] });
      if (canFaultScenario !== 'NONE') {
        setCanFaultScenario('NONE');
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  useEffect(() => {
    if (!canStreaming) return;
    stepCanSimMutation.mutate();
    const id = setInterval(() => {
      stepCanSimMutation.mutate();
    }, 3500);
    return () => clearInterval(id);
  }, [canStreaming]);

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

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/app/telematics-gateways">
            <Button variant="outline" size="sm">
              <Cpu className="w-3.5 h-3.5" />
              <span>Hardware Gateways</span>
            </Button>
          </Link>
          {can('tracking:write') && (
            <>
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
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <GlassCard className="lg:col-span-8 p-2 overflow-hidden">
          <div className="relative w-full h-[520px] rounded-lg overflow-hidden border border-white/10">
            <div ref={mapRef} className="w-full h-full" />

            {/* Floating custom map control bar — cleared from Leaflet top-left zoom buttons */}
            <div
              ref={overlayControlsRef}
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 left-14 right-3 z-[450] flex flex-wrap items-center justify-between gap-2 pointer-events-none"
            >
              <div
                role="group"
                aria-label="Filter vehicles by status"
                className="pointer-events-auto flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#08101f]/90 backdrop-blur-md border border-white/15 shadow-xl"
              >
                {statusFilterTabs.map((tab) => {
                  const active = statusFilter === tab.key;
                  const count = statusCounts[tab.key] ?? 0;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(tab.key)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                        active
                          ? 'bg-emerald-500/20 text-white border border-emerald-400/50'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.08] border border-transparent'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-300">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="pointer-events-auto flex items-center gap-1.5 p-1 rounded-xl bg-[#08101f]/90 backdrop-blur-md border border-white/15 shadow-xl">
                <button
                  type="button"
                  aria-pressed={showTraffic}
                  onClick={() => setShowTraffic((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    showTraffic
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                      : 'text-slate-200 hover:text-white hover:bg-white/[0.08] border border-transparent'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{showTraffic ? 'Traffic On' : 'Traffic Layer'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => centerOnFleet(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 text-slate-200 hover:text-white hover:bg-white/[0.08] border border-transparent cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <Crosshair className="w-3.5 h-3.5 text-sky-400" />
                  <span>Center on All</span>
                </button>
              </div>
            </div>

            {showTraffic && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-3 z-[450] pointer-events-auto flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-[#08101f]/90 backdrop-blur-md border border-white/15 shadow-xl text-[11px] text-slate-200"
              >
                {TRAFFIC_LEGEND_ITEMS.map((item) => (
                  <span key={item.level} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className="w-3.5 h-1 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-white">{item.label}</span>
                    <span className="font-mono-tabular text-slate-400">{item.speedHint}</span>
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span
                    className="w-3.5 h-0.5 border-t-2 border-dashed border-sky-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-medium text-sky-300">Telemetry Trail</span>
                </span>
              </div>
            )}
          </div>
        </GlassCard>

        <GlassCard className="lg:col-span-4 space-y-4 max-h-[536px] overflow-y-auto">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white">Vehicle Positions</h2>
              <p className="text-xs text-slate-400">
                Showing <span className="font-mono-tabular text-slate-200">{filteredVehicles.length}</span> of{' '}
                <span className="font-mono-tabular text-slate-200">{vehicles.length}</span> vehicles
                {statusFilter !== 'ALL' ? ` · ${statusFilter}` : ''}
              </p>
            </div>
            {statusFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {isLoading ? (
            <p className="text-xs text-slate-400">Loading telemetry...</p>
          ) : filteredVehicles.length === 0 ? (
            <div className="p-4 rounded-lg bg-white/[0.03] border border-white/10 text-xs space-y-3">
              <p className="text-slate-300">
                No vehicles match the <span className="font-semibold text-white">{statusFilter}</span> filter.
              </p>
              <Button variant="outline" size="sm" onClick={() => setStatusFilter('ALL')}>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Show All Vehicles</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredVehicles.map((v) => (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    cardNavigate(`/app/vehicles/${v.id}`, 'vehicles:read', 'Fleet Vehicles')
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      cardNavigate(`/app/vehicles/${v.id}`, 'vehicles:read', 'Fleet Vehicles');
                    }
                  }}
                  className="p-3 rounded-lg bg-white/[0.04] border border-white/12 text-xs hover:bg-white/[0.08] hover:border-white/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 group"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-emerald-400 flex items-center gap-1">
                      <span>{v.registrationNumber}</span>
                      <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-white transition-colors" />
                    </span>
                    <StatusText status={v.status} />
                  </div>
                  <div className="text-slate-300 mt-1">
                    {v.make} {v.model}
                  </div>
                  <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between font-mono-tabular text-[11px] text-slate-400">
                    <span>
                      {isValidCoordinate(v.lastLat, v.lastLng)
                        ? `${Number(v.lastLat).toFixed(4)}, ${Number(v.lastLng).toFixed(4)}`
                        : 'No fix'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-300">
                      <Radio className="w-3 h-3 text-sky-400" />
                      {v.lastLocationSource || 'MANUAL'} · {v.lastSpeedKmh || 0} km/h
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono-tabular text-slate-300">
                    <span>
                      {v.lastRpm !== null && v.lastRpm !== undefined
                        ? `${v.lastRpm} rpm · ${Number(v.lastFuelRateLph || 0).toFixed(1)} L/h · ${v.lastCoolantTempC ?? '--'} °C`
                        : 'No CAN frame yet'}
                    </span>
                    <div className="flex items-center gap-2">
                      {(v.activeDtcCount || 0) > 0 && (
                        <span className="text-rose-400 font-semibold">
                          {v.activeDtcCount} fault{(v.activeDtcCount || 0) > 1 ? 's' : ''}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTelemetryVehicleId(v.id);
                          setCanTab('gauges');
                        }}
                        className={`text-[11px] font-sans font-semibold cursor-pointer hover:underline ${
                          activeTelemetryVehicleId === v.id ? 'text-sky-300' : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {activeTelemetryVehicleId === v.id ? 'Inspecting CAN' : 'CAN Gauges'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Embedded Real-Time OBD-II CAN Bus Telemetry & Diagnostics Panel */}
      <GlassCard className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              <h2 className="text-base font-bold text-white font-display">
                OBD-II CAN Bus Telemetry &amp; Engine Diagnostics
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono-tabular">
              <span>
                {telematicsFleetData?.summary.streamingVehicles ?? 0} units streaming CAN
              </span>
              <span>·</span>
              <span>
                Fleet avg burn:{' '}
                {(telematicsFleetData?.summary.avgFuelRateLph ?? 0).toFixed(1)} L/h
              </span>
              {(telematicsFleetData?.summary.activeCriticalAlerts ?? 0) > 0 && (
                <>
                  <span>·</span>
                  <span className="text-rose-400 font-semibold inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {telematicsFleetData?.summary.activeCriticalAlerts} critical faults
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-48">
              <SelectInput
                value={activeTelemetryVehicleId}
                onChange={(e) => setSelectedTelemetryVehicleId(e.target.value)}
                aria-label="Select vehicle for CAN telemetry"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNumber} · {v.make}
                  </option>
                ))}
              </SelectInput>
            </div>

            {can('tracking:write') && (
              <>
                <div className="w-48">
                  <SelectInput
                    value={canFaultScenario}
                    onChange={(e) => setCanFaultScenario(e.target.value as SimulatedFaultScenario)}
                    aria-label="Select fault simulation scenario"
                  >
                    <option value="NONE">Normal CAN Telemetry</option>
                    <option value="COOLANT_SPIKE">Inject Coolant Overheat (P0217)</option>
                    <option value="MISFIRE_P0300">Inject Cylinder Misfire (P0300)</option>
                    <option value="LOW_FUEL_RAIL_P0087">Inject Low Fuel Rail (P0087)</option>
                    <option value="LOW_VOLTAGE_P0562">Inject Low Alternator (P0562)</option>
                  </SelectInput>
                </div>
                <Button
                  size="sm"
                  variant={canStreaming ? 'danger' : 'emerald'}
                  disabled={!activeTelemetryVehicleId}
                  onClick={() => setCanStreaming((s) => !s)}
                >
                  {canStreaming ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{canStreaming ? 'Stop CAN Stream' : 'Simulate CAN Stream'}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!activeTelemetryVehicleId || stepCanSimMutation.isPending}
                  onClick={() => stepCanSimMutation.mutate()}
                >
                  <span>Step CAN Frame</span>
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl w-fit">
          {[
            { id: 'gauges', label: 'Live Gauges & Fuel Burn' },
            {
              id: 'alerts',
              label: `Fault & Alert Feed (${(telematicsFleetData?.alerts || []).filter((a) => a.status !== 'RESOLVED').length})`,
            },
            { id: 'elm327', label: 'ELM327 Bluetooth / Serial' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCanTab(tab.id as any)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                canTab === tab.id
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {canTab === 'gauges' && (
          <div className="space-y-4">
            {can('tracking:write') && (
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2 shrink-0">
                  <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="font-semibold text-white">Sandbox Custom CAN Frame Injection:</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <Input
                    className="h-8 font-mono-tabular text-xs flex-1 min-w-[220px]"
                    value={customCanFrameHex}
                    onChange={(e) => setCustomCanFrameHex(e.target.value)}
                    placeholder="Optional override e.g. 18FEF200#4001FFFFFFFFFFFF | 3B4#0000834800000000"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomCanFrameHex('18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF')}
                    className="text-[11px] font-mono-tabular text-emerald-300 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    J1939 Sample
                  </button>
                  {customCanFrameHex && (
                    <button
                      type="button"
                      onClick={() => setCustomCanFrameHex('')}
                      className="text-[11px] text-slate-400 hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                  <Link
                    to="/app/gateways?tab=pids"
                    className="text-[11px] font-medium text-sky-300 hover:underline whitespace-nowrap"
                  >
                    Manage CAN PID Rules
                  </Link>
                </div>
              </div>
            )}

            <CanTelemetryGaugesGrid
              vehicle={
                selectedVehicleTelematics?.vehicle ||
                vehicles.find((v) => v.id === activeTelemetryVehicleId) ||
                null
              }
              latestSample={
                selectedVehicleTelematics?.samples?.length
                  ? selectedVehicleTelematics.samples[selectedVehicleTelematics.samples.length - 1]
                  : null
              }
            />
            <div>
              <div className="flex items-center justify-between text-xs text-slate-300 mb-2">
                <span className="font-semibold text-white">
                  Live Fuel Burn (L/h) &amp; Coolant Thermal Curve
                </span>
                <span className="font-mono-tabular text-slate-400">
                  {selectedVehicleTelematics?.samples?.length ?? 0} recent CAN samples
                </span>
              </div>
              <CanTelemetryTrendChart samples={selectedVehicleTelematics?.samples || []} />
            </div>
          </div>
        )}

        {canTab === 'alerts' && (
          <TelematicsAlertFeed
            alerts={telematicsFleetData?.alerts || []}
            emptyLabel="No active CAN bus DTC faults or thermal anomalies across the fleet."
          />
        )}

        {canTab === 'elm327' && (
          <Elm327AdapterPanel
            vehicles={vehicles}
            fixedVehicleId={activeTelemetryVehicleId || undefined}
            compact
          />
        )}
      </GlassCard>

      {replayTrips.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs text-slate-300 font-medium">
              Select Dispatch Trip for Historical GPS &amp; CAN Replay
            </div>
            <div className="w-full sm:w-80">
              <SelectInput
                value={activeReplayTripId}
                onChange={(e) => setReplayTripId(e.target.value)}
                aria-label="Select trip for route replay"
              >
                {replayTrips.map((t: any) => (
                  <option key={t.id} value={t.id}>
                    {t.tripCode} · {t.departureLocation} → {t.destination} ({t.status})
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>
          {activeReplayTripId && <TripRouteReplay tripId={activeReplayTripId} compact />}
        </div>
      )}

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
