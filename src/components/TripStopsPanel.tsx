import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckCircle2, Compass, ExternalLink, MapPin, Navigation, RotateCcw, SkipForward } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { invalidateRoutePlanQueries } from '../lib/fleetSync.ts';
import {
  buildGoogleMapsNavUrl,
  formatTimeEat,
  type TripStopRecord,
  type TripStopStatus,
} from '../shared/routeOptimization.ts';
import { Button, GlassCard, Input, StatusText } from './ui/primitives.tsx';

interface TripStopsPanelProps {
  tripId: string;
  tripStatus: string;
  stops: TripStopRecord[];
  routePlan?: { id: string; title: string } | null;
  canUpdate: boolean;
  compact?: boolean;
  onUpdated?: () => void;
}

export function TripStopsPanel({
  tripId,
  tripStatus,
  stops,
  routePlan,
  canUpdate,
  compact = false,
  onUpdated,
}: TripStopsPanelProps) {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();
  const [noteStopId, setNoteStopId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const updateStopMutation = useMutation({
    mutationFn: ({
      stopId,
      status,
      driverNotes,
    }: {
      stopId: string;
      status: TripStopStatus;
      driverNotes?: string | null;
    }) =>
      apiFetch(`/trips/${tripId}/stops/${stopId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          ...(driverNotes !== undefined ? { driverNotes } : {}),
        }),
      }),
    onSuccess: (_data, vars) => {
      const verb =
        vars.status === 'ARRIVED'
          ? 'marked arrived'
          : vars.status === 'COMPLETED'
            ? 'completed'
            : vars.status === 'SKIPPED'
              ? 'skipped'
              : 'reopened';
      toast.success(`Stop ${verb}`);
      setNoteStopId(null);
      setNoteDraft('');
      invalidateRoutePlanQueries(qc);
      onUpdated?.();
    },
    onError: (err: Error) => toast.error(err.message || 'Unable to update stop'),
  });

  if (stops.length === 0) return null;

  const isTripLocked = ['CANCELLED', 'REJECTED', 'REVIEWED'].includes(tripStatus);
  const completedCount = stops.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length;
  const allowActions = canUpdate && !isTripLocked;

  const renderRoleLabel = (stop: TripStopRecord, index: number) => {
    if (stop.role === 'ORIGIN') return 'Origin';
    if (stop.role === 'DESTINATION') return 'Destination';
    return `Stop ${index}`;
  };

  if (compact) {
    return (
      <div
        className="border-t border-white/10 pt-3 mt-1 space-y-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-white">Planned Stops</span>
          <span className="font-mono-tabular text-slate-300">
            {completedCount} of {stops.length} done
          </span>
        </div>

        <div className="divide-y divide-white/10">
          {stops.map((stop, idx) => {
            const navUrl = buildGoogleMapsNavUrl(stop);
            const isBusy =
              updateStopMutation.isPending && updateStopMutation.variables?.stopId === stop.id;
            const windowText =
              stop.windowStart || stop.windowEnd
                ? `${stop.windowStart || '—'}–${stop.windowEnd || '—'}`
                : null;
            return (
              <div key={stop.id} className="py-2.5 first:pt-1 last:pb-0 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <span className="font-mono-tabular text-emerald-400">
                        {stop.role === 'ORIGIN' ? 'O' : stop.role === 'DESTINATION' ? 'D' : idx}
                      </span>
                      <span className="truncate">{stop.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-x-1.5">
                      <span>{renderRoleLabel(stop, idx)}</span>
                      {stop.priority !== 'NORMAL' && <span>· {stop.priority} priority</span>}
                      {windowText && <span className="font-mono-tabular">· Window {windowText}</span>}
                      {stop.plannedEtaAt && (
                        <span className="font-mono-tabular">· ETA {formatTimeEat(stop.plannedEtaAt)} EAT</span>
                      )}
                    </div>
                    {stop.driverNotes && (
                      <div className="text-[11px] text-slate-300 mt-0.5">Note: {stop.driverNotes}</div>
                    )}
                  </div>
                  <StatusText status={stop.status} />
                </div>

                {noteStopId === stop.id && (
                  <div className="flex items-center gap-2">
                    <Input
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      maxLength={400}
                      placeholder="Optional delivery or gate note..."
                      className="h-9 text-xs"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={navUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-white/18 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-100 whitespace-nowrap"
                  >
                    <Navigation className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Navigate</span>
                  </a>

                  {allowActions && stop.status === 'PENDING' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-[40px]"
                      disabled={isBusy}
                      onClick={() =>
                        updateStopMutation.mutate({
                          stopId: stop.id,
                          status: 'ARRIVED',
                          driverNotes: noteStopId === stop.id ? noteDraft : undefined,
                        })
                      }
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Arrived</span>
                    </Button>
                  )}

                  {allowActions && (stop.status === 'PENDING' || stop.status === 'ARRIVED') && (
                    <>
                      <Button
                        size="sm"
                        variant="emerald"
                        className="min-h-[40px]"
                        disabled={isBusy}
                        onClick={() =>
                          updateStopMutation.mutate({
                            stopId: stop.id,
                            status: 'COMPLETED',
                            driverNotes: noteStopId === stop.id ? noteDraft : undefined,
                          })
                        }
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Complete</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="min-h-[40px] text-amber-300 hover:text-amber-200"
                        disabled={isBusy}
                        onClick={() =>
                          updateStopMutation.mutate({
                            stopId: stop.id,
                            status: 'SKIPPED',
                            driverNotes: noteStopId === stop.id ? noteDraft : undefined,
                          })
                        }
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        <span>Skip</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => {
                          if (noteStopId === stop.id) {
                            setNoteStopId(null);
                          } else {
                            setNoteStopId(stop.id);
                            setNoteDraft(stop.driverNotes || '');
                          }
                        }}
                        className="text-[11px] text-slate-300 hover:text-white underline cursor-pointer px-1"
                      >
                        {noteStopId === stop.id ? 'Hide note' : 'Add note'}
                      </button>
                    </>
                  )}

                  {allowActions && (stop.status === 'COMPLETED' || stop.status === 'SKIPPED') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-[40px]"
                      disabled={isBusy}
                      onClick={() =>
                        updateStopMutation.mutate({
                          stopId: stop.id,
                          status: 'PENDING',
                        })
                      }
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reopen</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <GlassCard className="p-0 overflow-hidden">
      <div className="px-5 py-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white font-display">Planned Multi-Stop Route</h2>
          <p className="text-xs text-slate-300 mt-0.5 font-mono-tabular">
            {completedCount} of {stops.length} stops completed
            {routePlan ? ` · From plan "${routePlan.title}"` : ''}
          </p>
        </div>
        {routePlan && (
          <Link
            to={`/app/route-optimizer?planId=${routePlan.id}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline whitespace-nowrap"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>View in Route Optimizer</span>
          </Link>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 bg-white/[0.03] text-slate-300">
              <th className="py-2.5 px-4 font-semibold">#</th>
              <th className="py-2.5 px-4 font-semibold">Stop</th>
              <th className="py-2.5 px-4 font-semibold">Window &amp; ETA</th>
              <th className="py-2.5 px-4 font-semibold">Status</th>
              <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {stops.map((stop, idx) => {
              const navUrl = buildGoogleMapsNavUrl(stop);
              const isBusy =
                updateStopMutation.isPending && updateStopMutation.variables?.stopId === stop.id;
              const windowText =
                stop.windowStart || stop.windowEnd
                  ? `${stop.windowStart || '—'}–${stop.windowEnd || '—'}`
                  : 'Flexible';
              return (
                <tr key={stop.id} className="hover:bg-white/[0.03]">
                  <td className="py-3 px-4 font-mono-tabular font-bold text-emerald-400 whitespace-nowrap">
                    {stop.role === 'ORIGIN' ? 'O' : stop.role === 'DESTINATION' ? 'D' : idx}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-white">{stop.label}</div>
                    <div className="text-[11px] text-slate-400">
                      {renderRoleLabel(stop, idx)}
                      {stop.priority !== 'NORMAL' ? ` · ${stop.priority} priority` : ''}
                      {stop.address ? ` · ${stop.address}` : ''}
                    </div>
                    {stop.driverNotes && (
                      <div className="text-[11px] text-slate-300 mt-0.5">Note: {stop.driverNotes}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-slate-200 whitespace-nowrap">
                    <div>{stop.plannedEtaAt ? `ETA ${formatTimeEat(stop.plannedEtaAt)} EAT` : '—'}</div>
                    <div className="text-[11px] text-slate-400">{windowText}</div>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <StatusText status={stop.status} />
                    {stop.completedAt && (
                      <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                        {formatTimeEat(stop.completedAt)} EAT
                      </div>
                    )}
                    {!stop.completedAt && stop.arrivedAt && (
                      <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                        Arr {formatTimeEat(stop.arrivedAt)} EAT
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5 justify-end">
                      <a
                        href={navUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 hover:text-white text-[11px] font-medium"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Navigate</span>
                      </a>
                      {allowActions && stop.status === 'PENDING' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() =>
                            updateStopMutation.mutate({ stopId: stop.id, status: 'ARRIVED' })
                          }
                        >
                          Arrived
                        </Button>
                      )}
                      {allowActions && (stop.status === 'PENDING' || stop.status === 'ARRIVED') && (
                        <>
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={isBusy}
                            onClick={() =>
                              updateStopMutation.mutate({ stopId: stop.id, status: 'COMPLETED' })
                            }
                          >
                            Complete
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() =>
                              updateStopMutation.mutate({ stopId: stop.id, status: 'SKIPPED' })
                            }
                          >
                            Skip
                          </Button>
                        </>
                      )}
                      {allowActions && (stop.status === 'COMPLETED' || stop.status === 'SKIPPED') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() =>
                            updateStopMutation.mutate({ stopId: stop.id, status: 'PENDING' })
                          }
                        >
                          Reopen
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
}
