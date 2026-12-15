import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Gauge, Pause, Play, RotateCcw, Route } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { Button, GlassCard } from './ui/primitives.tsx';

interface ReplayWaypoint {
  index: number;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number | null;
  source: string;
  recordedAt: string;
  rpm: number | null;
  fuelRateLph: number | null;
  fuelLevelPct: number | null;
  coolantTempC: number | null;
  instantKmPerL: number | null;
}

interface ReplayResponse {
  trip: {
    id: string;
    tripCode: string;
    status: string;
    departureLocation: string;
    destination: string;
    distanceTravelledKm: number;
    vehicleReg: string | null;
    driverName: string | null;
  };
  waypoints: ReplayWaypoint[];
  geofences: Array<{
    id: string;
    name: string;
    zoneType: string;
    centerLat: number;
    centerLng: number;
    radiusMeters: number;
  }>;
  summary: {
    waypointCount: number;
    maxSpeedKmh: number;
    avgSpeedKmh: number;
    hasCanOverlay: boolean;
  };
}

const TOOLTIP_STYLE = {
  backgroundColor: 'rgba(10, 19, 36, 0.94)',
  borderColor: 'rgba(255, 255, 255, 0.16)',
  borderRadius: '10px',
  color: '#F8FAFC',
};

export function TripRouteReplay({ tripId, compact = false }: { tripId: string; compact?: boolean }) {
  const { activeOrg, apiFetch } = useAuth();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const vehicleMarkerRef = useRef<L.CircleMarker | null>(null);

  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 4>(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ['trip-replay', activeOrg?.id, tripId],
    queryFn: () => apiFetch<ReplayResponse>(`/tracking/trips/${tripId}/replay`),
    enabled: Boolean(activeOrg?.id && tripId),
  });

  const waypoints = data?.waypoints || [];
  const geofences = data?.geofences || [];

  useEffect(() => {
    setCursor(0);
    setPlaying(false);
  }, [tripId]);

  // Playback timer
  useEffect(() => {
    if (!playing || waypoints.length <= 1) return;
    const intervalMs = Math.max(180, Math.round(900 / speedMultiplier));
    const timer = setInterval(() => {
      setCursor((prev) => {
        if (prev >= waypoints.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [playing, speedMultiplier, waypoints.length]);

  // Initialize Leaflet map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, { center: [-1.2921, 36.8219], zoom: 7 });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    const routeLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    routeLayerRef.current = routeLayer;

    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      vehicleMarkerRef.current = null;
    };
  }, []);

  // Draw route polyline and geofences when trip replay data changes
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer || !data) return;
    layer.clearLayers();
    vehicleMarkerRef.current = null;

    for (const gf of geofences) {
      L.circle([Number(gf.centerLat), Number(gf.centerLng)], {
        radius: Number(gf.radiusMeters),
        color: '#10B981',
        fillColor: '#10B981',
        fillOpacity: 0.1,
        weight: 1.5,
      })
        .bindPopup(`<strong>${gf.name}</strong> · ${gf.zoneType}`)
        .addTo(layer);
    }

    if (waypoints.length > 0) {
      const coords = waypoints.map((w) => [w.lat, w.lng] as [number, number]);
      L.polyline(coords, {
        color: '#38BDF8',
        weight: 3.5,
        opacity: 0.85,
      }).addTo(layer);

      // Start & end markers
      L.circleMarker(coords[0], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#10B981',
        fillOpacity: 1,
      })
        .bindPopup('Origin')
        .addTo(layer);

      if (coords.length > 1) {
        L.circleMarker(coords[coords.length - 1], {
          radius: 6,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#F59E0B',
          fillOpacity: 1,
        })
          .bindPopup('Destination / Latest')
          .addTo(layer);
      }

      const active = waypoints[Math.min(cursor, waypoints.length - 1)];
      vehicleMarkerRef.current = L.circleMarker([active.lat, active.lng], {
        radius: 9,
        color: '#FFFFFF',
        weight: 2.5,
        fillColor: '#10B981',
        fillOpacity: 1,
      }).addTo(layer);

      if (coords.length === 1) {
        map.setView(coords[0], 13);
      } else {
        map.fitBounds(L.latLngBounds(coords), { padding: [36, 36], maxZoom: 13 });
      }
    }
  }, [data, geofences, waypoints]);

  // Move active vehicle marker as cursor scrubs
  useEffect(() => {
    const marker = vehicleMarkerRef.current;
    if (!marker || waypoints.length === 0) return;
    const wp = waypoints[Math.min(cursor, waypoints.length - 1)];
    marker.setLatLng([wp.lat, wp.lng]);
  }, [cursor, waypoints]);

  const currentWaypoint = waypoints[Math.min(cursor, Math.max(0, waypoints.length - 1))] || null;

  const chartSeries = useMemo(
    () =>
      waypoints.map((w) => ({
        step: `#${w.index + 1}`,
        speedKmh: Number(w.speedKmh || 0),
        fuelRateLph: w.fuelRateLph !== null ? Number(w.fuelRateLph) : null,
      })),
    [waypoints]
  );

  return (
    <GlassCard className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Route className="w-4 h-4 text-sky-400" />
            <h2 className="text-base font-bold text-white font-display">
              Historical Trip Route Replay
            </h2>
            {data?.trip && (
              <span className="text-xs font-mono-tabular text-emerald-400">
                · {data.trip.tripCode} ({data.trip.vehicleReg || 'Unassigned'})
              </span>
            )}
          </div>
          {data?.trip && (
            <p className="text-xs text-slate-400 mt-0.5">
              {data.trip.departureLocation} → {data.trip.destination} · {data.summary.waypointCount} GPS fixes · Max{' '}
              <span className="font-mono-tabular text-slate-200">{data.summary.maxSpeedKmh} km/h</span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={playing ? 'danger' : 'emerald'}
            disabled={waypoints.length <= 1}
            onClick={() => {
              if (!playing && cursor >= waypoints.length - 1) setCursor(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playing ? 'Pause' : 'Replay Route'}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={waypoints.length <= 1}
            onClick={() => {
              setPlaying(false);
              setCursor(0);
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </Button>
          <div className="flex items-center rounded-lg border border-white/15 bg-white/[0.04] p-0.5 text-[11px] font-mono-tabular">
            {([1, 2, 4] as const).map((mult) => (
              <button
                key={mult}
                type="button"
                onClick={() => setSpeedMultiplier(mult)}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  speedMultiplier === mult ? 'bg-emerald-500/25 text-emerald-300 font-bold' : 'text-slate-300 hover:text-white'
                }`}
              >
                {mult}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {error ? (
        <div className="text-xs text-rose-400 py-4">Unable to load replay telemetry: {(error as Error).message}</div>
      ) : isLoading ? (
        <div className="h-64 rounded-xl bg-white/[0.06] animate-pulse border border-white/10" />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className={compact ? 'lg:col-span-7' : 'lg:col-span-8'}>
              <div className="w-full h-[300px] rounded-xl overflow-hidden border border-white/12">
                <div ref={mapContainerRef} className="w-full h-full" />
              </div>
            </div>

            <div className={`${compact ? 'lg:col-span-5' : 'lg:col-span-4'} flex flex-col justify-between gap-3`}>
              <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12 space-y-2.5 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                    <Gauge className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Waypoint Telemetry</span>
                  </span>
                  <span className="font-mono-tabular">
                    {waypoints.length > 0 ? `${cursor + 1} / ${waypoints.length}` : '0 / 0'}
                  </span>
                </div>
                {currentWaypoint ? (
                  <div className="grid grid-cols-2 gap-2.5 pt-1 font-mono-tabular">
                    <div>
                      <div className="text-[11px] text-slate-400">Speed</div>
                      <div className="text-base font-bold text-white">{currentWaypoint.speedKmh} km/h</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Engine RPM</div>
                      <div className="text-base font-bold text-sky-300">
                        {currentWaypoint.rpm !== null ? `${currentWaypoint.rpm} rpm` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Fuel Burn</div>
                      <div className="text-base font-bold text-emerald-400">
                        {currentWaypoint.fuelRateLph !== null ? `${currentWaypoint.fuelRateLph.toFixed(1)} L/h` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Tank Level</div>
                      <div className="text-base font-bold text-amber-300">
                        {currentWaypoint.fuelLevelPct !== null ? `${currentWaypoint.fuelLevelPct.toFixed(1)}%` : '—'}
                      </div>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-white/10 text-[11px] text-slate-400 flex justify-between">
                      <span>{currentWaypoint.lat.toFixed(4)}, {currentWaypoint.lng.toFixed(4)}</span>
                      <span>{new Date(currentWaypoint.recordedAt).toLocaleTimeString()}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-400">No GPS coordinates recorded for this trip yet.</p>
                )}
              </div>

              <div className="h-[145px] p-2.5 rounded-xl bg-white/[0.04] border border-white/12">
                <div className="text-[11px] font-semibold text-slate-300 mb-1">
                  Speed (km/h) &amp; Fuel Burn (L/h) Profile
                </div>
                <ResponsiveContainer width="100%" height="84%">
                  <AreaChart data={chartSeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                    <XAxis dataKey="step" hide />
                    <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} width={28} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Area
                      type="monotone"
                      dataKey="speedKmh"
                      name="Speed (km/h)"
                      stroke="#38BDF8"
                      fill="#38BDF8"
                      fillOpacity={0.18}
                      strokeWidth={2}
                    />
                    {data?.summary.hasCanOverlay && (
                      <Area
                        type="monotone"
                        dataKey="fuelRateLph"
                        name="Fuel Rate (L/h)"
                        stroke="#10B981"
                        fill="#10B981"
                        fillOpacity={0.15}
                        strokeWidth={2}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {waypoints.length > 1 && (
            <div className="flex items-center gap-3 pt-1">
              <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">Timeline</span>
              <input
                type="range"
                min={0}
                max={waypoints.length - 1}
                value={cursor}
                onChange={(e) => {
                  setPlaying(false);
                  setCursor(Number(e.target.value));
                }}
                aria-label="Trip route replay timeline scrubber"
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <span className="text-[11px] font-mono-tabular text-slate-300 shrink-0">
                {currentWaypoint ? new Date(currentWaypoint.recordedAt).toLocaleTimeString() : ''}
              </span>
            </div>
          )}
        </>
      )}
    </GlassCard>
  );
}
