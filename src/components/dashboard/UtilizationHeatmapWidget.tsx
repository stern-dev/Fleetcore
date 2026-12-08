import React, { useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity, Clock, Gauge, Navigation } from 'lucide-react';
import type {
  UtilizationHeatmapCell,
  UtilizationHeatmapPayload,
} from '../../shared/utilizationHeatmap.ts';
import type { useCardNavigate } from '../../lib/navigation.ts';
import { GlassCard } from '../ui/primitives.tsx';

type HeatmapMode = 'combined' | 'gps';

const DENSITY_DOMAIN = [0, 20, 50, 75, 100];
const DENSITY_RANGE = ['#0F172A', '#064E3B', '#059669', '#10B981', '#F59E0B'];

export function UtilizationHeatmapWidget({
  heatmap,
  cardNavigate,
}: {
  heatmap?: UtilizationHeatmapPayload | null;
  cardNavigate: ReturnType<typeof useCardNavigate>;
}) {
  const [mode, setMode] = useState<HeatmapMode>('combined');
  const [hovered, setHovered] = useState<{
    cell: UtilizationHeatmapCell;
    xPct: number;
    yPct: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const colorScale = useMemo(
    () =>
      d3
        .scaleLinear<string>()
        .domain(DENSITY_DOMAIN)
        .range(DENSITY_RANGE)
        .interpolate(d3.interpolateRgb)
        .clamp(true),
    []
  );

  const legendStops = useMemo(() => {
    const scale = d3.scaleSequential(d3.interpolateRgbBasis(DENSITY_RANGE)).domain([0, 100]);
    return [0, 25, 50, 75, 100].map((v) => ({ value: v, color: scale(v) }));
  }, []);

  if (!heatmap || !Array.isArray(heatmap.vehicles) || heatmap.vehicles.length === 0) {
    return (
      <GlassCard className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">Fleet Utilization Heatmap</h2>
            <p className="text-xs text-slate-400">
              Hourly vehicle operation density vs. idle capacity
            </p>
          </div>
          <Activity className="w-4 h-4 text-emerald-400" />
        </div>
        <div className="py-10 text-center text-xs text-slate-400">
          Register active fleet vehicles to visualize 24-hour operational density versus idle windows.
        </div>
      </GlassCard>
    );
  }

  const rows = heatmap.vehicles;
  const hours = heatmap.hours;
  const hourKeys = hours.map((h) => String(h.hour));
  const rowKeys = rows.map((r) => r.vehicleId);

  const margin = { top: 28, right: 54, bottom: 14, left: 108 };
  const rowHeight = 32;
  const innerWidth = 760;
  const innerHeight = Math.max(120, rows.length * rowHeight);
  const totalWidth = margin.left + innerWidth + margin.right;
  const totalHeight = margin.top + innerHeight + margin.bottom;

  const xScale = d3
    .scaleBand<string>()
    .domain(hourKeys)
    .range([0, innerWidth])
    .paddingInner(0.12)
    .paddingOuter(0.04);

  const yScale = d3
    .scaleBand<string>()
    .domain(rowKeys)
    .range([0, innerHeight])
    .paddingInner(0.18)
    .paddingOuter(0.06);

  const getValue = (cell: UtilizationHeatmapCell) =>
    mode === 'gps' ? cell.gpsDensity : cell.density;

  const updateTooltip = (
    cell: UtilizationHeatmapCell,
    target: SVGElement | null
  ) => {
    const container = containerRef.current;
    if (!container || !target) {
      setHovered({ cell, xPct: 50, yPct: 20 });
      return;
    }
    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    const rawXPct = ((tRect.left + tRect.width / 2 - cRect.left) / Math.max(1, cRect.width)) * 100;
    const rawYPct = ((tRect.top - cRect.top) / Math.max(1, cRect.height)) * 100;
    setHovered({
      cell,
      xPct: Math.max(14, Math.min(86, rawXPct)),
      yPct: Math.max(8, Math.min(80, rawYPct)),
    });
  };

  return (
    <GlassCard className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-base font-bold text-white">Fleet Utilization Heatmap</h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            24-hour vehicle activity density vs. idle standby · Click any cell to open vehicle profile
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('combined')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                mode === 'combined'
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Trips + GPS
            </button>
            <button
              type="button"
              onClick={() => setMode('gps')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                mode === 'gps'
                  ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              GPS Moving Only
            </button>
          </div>
        </div>
      </div>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>Peak Fleet Window</span>
            </div>
            <div className="font-mono-tabular font-bold text-white text-sm mt-0.5">
              {heatmap.summary.peakHourLabel}
            </div>
          </div>
          <div className="font-mono-tabular font-bold text-amber-300 text-sm">
            {heatmap.summary.peakDensityPct}%
          </div>
        </div>

        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-slate-400 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-emerald-400" />
              <span>Active Operation Share</span>
            </div>
            <div className="font-mono-tabular font-bold text-emerald-400 text-sm mt-0.5">
              {heatmap.summary.fleetActivePct}%
            </div>
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-300 text-right">
            {heatmap.summary.activeVehicleHours} / {heatmap.summary.totalVehicleHours} veh-hrs
          </div>
        </div>

        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-slate-400 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-slate-400" />
              <span>Idle Capacity</span>
            </div>
            <div className="font-mono-tabular font-bold text-slate-200 text-sm mt-0.5">
              {heatmap.summary.fleetIdlePct}%
            </div>
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-400 text-right">
            {heatmap.summary.mostIdleVehicle
              ? `Highest idle: ${heatmap.summary.mostIdleVehicle.registrationNumber}`
              : 'Standby'}
          </div>
        </div>
      </div>

      {/* D3 SVG Matrix */}
      <div ref={containerRef} className="relative w-full overflow-x-auto">
        <div className="min-w-[660px]">
          <svg
            viewBox={`0 0 ${totalWidth} ${totalHeight}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label="D3 Fleet Utilization Heatmap matrix of vehicles by hour of day"
          >
            <g transform={`translate(${margin.left}, ${margin.top})`}>
              {/* Top Hour Axis */}
              {hours.map((h) => {
                const xPos = (xScale(String(h.hour)) ?? 0) + xScale.bandwidth() / 2;
                return (
                  <text
                    key={h.hour}
                    x={xPos}
                    y={-10}
                    textAnchor="middle"
                    fill="#94A3B8"
                    fontSize={10}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {h.shortLabel}
                  </text>
                );
              })}

              {/* Vehicle Rows & Hourly D3 Cells */}
              {rows.map((row) => {
                const yPos = yScale(row.vehicleId) ?? 0;
                const bandH = yScale.bandwidth();
                const rowCenterY = yPos + bandH / 2 + 3.5;

                return (
                  <g key={row.vehicleId}>
                    <text
                      x={-10}
                      y={rowCenterY}
                      textAnchor="end"
                      fill="#E2E8F0"
                      fontSize={11}
                      fontWeight={700}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      className="cursor-pointer hover:fill-emerald-400 transition-colors"
                      onClick={() =>
                        cardNavigate(`/app/vehicles/${row.vehicleId}`, 'vehicles:read', 'Fleet Vehicles')
                      }
                    >
                      {row.registrationNumber}
                    </text>

                    {row.cells.map((cell) => {
                      const val = getValue(cell);
                      const xPos = xScale(String(cell.hour)) ?? 0;
                      const bandW = xScale.bandwidth();
                      const isActiveHover =
                        hovered?.cell.vehicleId === cell.vehicleId &&
                        hovered?.cell.hour === cell.hour;

                      return (
                        <rect
                          key={`${row.vehicleId}-${cell.hour}`}
                          x={xPos}
                          y={yPos}
                          width={bandW}
                          height={bandH}
                          rx={4}
                          ry={4}
                          fill={val <= 2 ? 'rgba(15, 23, 42, 0.85)' : colorScale(val)}
                          stroke={isActiveHover ? '#F8FAFC' : 'rgba(255, 255, 255, 0.08)'}
                          strokeWidth={isActiveHover ? 1.8 : 1}
                          tabIndex={0}
                          role="button"
                          aria-label={`${cell.registrationNumber} at ${cell.hourLabel}: ${val}% density`}
                          className="cursor-pointer transition-opacity focus:outline-none"
                          onMouseEnter={(e) => updateTooltip(cell, e.currentTarget)}
                          onMouseLeave={() => setHovered(null)}
                          onFocus={(e) => updateTooltip(cell, e.currentTarget)}
                          onBlur={() => setHovered(null)}
                          onClick={() =>
                            cardNavigate(
                              `/app/vehicles/${cell.vehicleId}`,
                              'vehicles:read',
                              'Fleet Vehicles'
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              cardNavigate(
                                `/app/vehicles/${cell.vehicleId}`,
                                'vehicles:read',
                                'Fleet Vehicles'
                              );
                            }
                          }}
                        />
                      );
                    })}

                    {/* Right-side Active Hours Summary per Vehicle */}
                    <text
                      x={innerWidth + 10}
                      y={rowCenterY}
                      textAnchor="start"
                      fill={row.activeHoursCount > 0 ? '#34D399' : '#64748B'}
                      fontSize={10}
                      fontWeight={600}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {row.activeHoursCount}h
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>

        {/* Interactive Glass Hover Tooltip */}
        {hovered && (
          <div
            style={{
              left: `${hovered.xPct}%`,
              top: `${hovered.yPct}%`,
              transform: 'translate(-50%, -105%)',
            }}
            className="pointer-events-none absolute z-30 w-60 rounded-xl bg-[#0A1324]/95 border border-white/20 p-3 shadow-2xl text-xs space-y-1.5 backdrop-blur-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tabular font-bold text-emerald-400">
                {hovered.cell.registrationNumber}
              </span>
              <span className="font-mono-tabular text-slate-300">
                {hovered.cell.hourLabel} – {String(hovered.cell.hour).padStart(2, '0')}:59
              </span>
            </div>
            <div className="text-[11px] text-slate-300 truncate">
              {hovered.cell.vehicleLabel} · {hovered.cell.vehicleStatus}
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-white/10 font-mono-tabular text-[11px]">
              <div className="text-slate-400">Density:</div>
              <div className="text-right font-bold text-white">{getValue(hovered.cell)}%</div>
              <div className="text-slate-400">Active / Idle:</div>
              <div className="text-right text-slate-200">
                {hovered.cell.activeMinutes}m / {hovered.cell.idleMinutes}m
              </div>
              <div className="text-slate-400">Trips / Pings:</div>
              <div className="text-right text-slate-200">
                {hovered.cell.tripCount} trips · {hovered.cell.pingCount} GPS
              </div>
              {hovered.cell.avgSpeedKmh > 0 && (
                <>
                  <div className="text-slate-400">Avg Speed:</div>
                  <div className="text-right text-amber-300">{hovered.cell.avgSpeedKmh} km/h</div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* D3 Color Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <span>Idle (0%)</span>
          <div className="flex items-center gap-1">
            {legendStops.map((stop) => (
              <span
                key={stop.value}
                className="w-5 h-2.5 rounded-sm border border-white/10 inline-block"
                style={{ backgroundColor: stop.value === 0 ? 'rgba(15, 23, 42, 0.9)' : stop.color }}
                title={`${stop.value}% density`}
              />
            ))}
          </div>
          <span className="text-amber-300 font-medium">Peak (75–100%)</span>
        </div>
        <span className="font-mono-tabular">
          Right column shows active operation hours (out of 24h) per vehicle
        </span>
      </div>
    </GlassCard>
  );
}
