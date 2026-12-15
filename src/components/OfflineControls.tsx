import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Fuel,
  RefreshCw,
  Share,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useOfflineSync } from '../context/OfflineSyncContext.tsx';
import { resolveHeaderSyncIndicator } from '../shared/offlineSync.ts';
import { cn } from '../lib/utils.ts';
import { Button, Modal, StatusText } from './ui/primitives.tsx';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectIosSafariPromptFallback(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIosDevice = /iPad|iPhone|iPod/.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream;
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isIosDevice || isIpadOs;
}

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  const navigatorStandalone = Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
  return standaloneMedia || navigatorStandalone;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandaloneMode);
  const [isIos] = useState<boolean>(detectIosSafariPromptFallback);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  useEffect(() => {
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
      setIosGuideOpen(false);
    };
    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(display-mode: standalone)') : null;
    const handleDisplayChange = () => setIsStandalone(detectStandaloneMode());

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery?.addEventListener?.('change', handleDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', handleDisplayChange);
    };
  }, []);

  const canInstall = !isStandalone && (Boolean(deferredPrompt) || isIos);

  const triggerInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return;
    }
    if (isIos) {
      setIosGuideOpen(true);
    }
  };

  return {
    canInstall,
    isStandalone,
    isIos,
    iosGuideOpen,
    setIosGuideOpen,
    triggerInstall,
  };
}

export function PWAInstallButton({ variant = 'compact' }: { variant?: 'compact' | 'sidebar' }) {
  const { canInstall, iosGuideOpen, setIosGuideOpen, triggerInstall } = usePWAInstall();

  if (!canInstall) return null;

  return (
    <>
      <Button
        type="button"
        variant={variant === 'sidebar' ? 'outline' : 'ghost'}
        size="sm"
        onClick={() => void triggerInstall()}
        className={cn(
          variant === 'sidebar'
            ? 'w-full justify-center border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
            : 'h-9 px-2.5 text-xs text-slate-200 border border-white/15 bg-white/[0.05] hover:bg-white/[0.1]'
        )}
        title="Install FleetCore app for offline driver access"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </Button>

      <Modal
        open={iosGuideOpen}
        onOpenChange={setIosGuideOpen}
        title="Install FleetCore on iOS"
        description="Add FleetCore to your Home Screen for full-screen offline dispatch and pre-trip checks."
      >
        <ol className="space-y-3 text-xs text-slate-200">
          <li className="flex items-start gap-2.5 p-3 rounded-lg bg-white/[0.04] border border-white/10">
            <Share className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">1. Tap the Safari Share icon</div>
              <p className="text-slate-300 mt-0.5">Look for the square-with-arrow button in Safari&apos;s toolbar.</p>
            </div>
          </li>
          <li className="flex items-start gap-2.5 p-3 rounded-lg bg-white/[0.04] border border-white/10">
            <Download className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">2. Choose &ldquo;Add to Home Screen&rdquo;</div>
              <p className="text-slate-300 mt-0.5">Confirm &ldquo;FleetCore&rdquo; to launch in standalone mode with offline caching.</p>
            </div>
          </li>
        </ol>
        <div className="mt-4 flex justify-end">
          <Button variant="emerald" size="sm" onClick={() => setIosGuideOpen(false)}>
            Got it
          </Button>
        </div>
      </Modal>
    </>
  );
}

export function HeaderConnectionSync() {
  const {
    isOnline,
    swReady,
    isSyncing,
    pendingCount,
    failedCount,
    justSynced,
    pendingInspections,
    pendingFuel,
    pendingIncidents,
    lastSyncedAt,
    syncNow,
    removeQueuedInspection,
    removeQueuedFuel,
    removeQueuedIncident,
  } = useOfflineSync();

  const [queueModalOpen, setQueueModalOpen] = useState(false);

  const indicator = resolveHeaderSyncIndicator({
    isOnline,
    swReady,
    isSyncing,
    pendingCount,
    failedCount,
    justSynced,
  });

  if (!indicator.visible) {
    return null;
  }

  const toneClasses = {
    offline: 'border-amber-400/35 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20',
    syncing: 'border-sky-400/35 bg-sky-500/12 text-sky-200 hover:bg-sky-500/20',
    error: 'border-rose-400/40 bg-rose-500/14 text-rose-200 hover:bg-rose-500/22',
    pending: 'border-amber-400/35 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20',
    synced: 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20',
    hidden: 'border-white/15 bg-white/5 text-slate-200',
  }[indicator.mode];

  const StatusIcon =
    indicator.mode === 'offline'
      ? WifiOff
      : indicator.mode === 'syncing'
        ? RefreshCw
        : indicator.mode === 'error'
          ? AlertTriangle
          : indicator.mode === 'synced'
            ? CheckCircle2
            : Clock;

  return (
    <>
      <div className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0" role="status" aria-live="polite">
        <button
          type="button"
          onClick={() => setQueueModalOpen(true)}
          className={cn(
            'h-9 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer font-mono-tabular',
            toneClasses
          )}
          title="View offline cache and inspection sync queue"
        >
          <StatusIcon className={cn('w-3.5 h-3.5 shrink-0', indicator.mode === 'syncing' && 'animate-spin')} />
          <span>{indicator.label}</span>
        </button>

        <Button
          type="button"
          size="sm"
          variant={indicator.canSync ? 'emerald' : 'outline'}
          disabled={!indicator.canSync}
          onClick={() => void syncNow({ source: 'manual' })}
          className="h-9 px-2.5 text-xs whitespace-nowrap shrink-0"
          title={
            isOnline
              ? 'Sync queued inspections and refresh trips, vehicles, and checklists'
              : 'Waiting for network connection before syncing'
          }
        >
          <RefreshCw className={cn('w-3.5 h-3.5 shrink-0', isSyncing && 'animate-spin')} />
          <span>{isSyncing ? 'Syncing' : 'Sync'}</span>
        </Button>
      </div>

      <Modal
        open={queueModalOpen}
        onOpenChange={setQueueModalOpen}
        title="Offline Status & Sync Queue"
        description={
          isOnline
            ? 'Connected · Queued inspections sync automatically and can be refreshed anytime.'
            : swReady
              ? 'Offline mode active via Service Worker · Cached trips and inspections remain available.'
              : 'Offline mode active · Changes are saved locally until connectivity returns.'
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10">
              <div className="text-slate-400">Connection</div>
              <div className="font-semibold text-white mt-0.5">
                {isOnline ? 'Online' : swReady ? 'Offline · SW Ready' : 'Offline'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10">
              <div className="text-slate-400">Last Synced</div>
              <div className="font-mono-tabular font-semibold text-white mt-0.5">
                {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : 'Session live'}
              </div>
            </div>
          </div>

          {pendingInspections.length === 0 && pendingFuel.length === 0 && pendingIncidents.length === 0 ? (
            <div className="p-3.5 rounded-lg bg-white/[0.03] border border-white/10 text-slate-300">
              No inspections, fuel logs, or incident reports waiting in the local outbox.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingInspections.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Pre-Trip Inspections ({pendingInspections.length})</span>
                  </div>
                  {pendingInspections.map((entry) => (
                    <div
                      key={entry.localId}
                      className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-mono-tabular font-bold text-white">
                          {entry.vehicleReg} · {entry.odometerKm.toLocaleString()} km
                        </div>
                        <div className="text-slate-400">
                          Queued {new Date(entry.queuedAt).toLocaleString()} ·{' '}
                          <StatusText status={entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'} />
                        </div>
                        {entry.lastError && <div className="text-rose-300">{entry.lastError}</div>}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void removeQueuedInspection(entry.localId)}
                        title="Discard queued inspection"
                        className="text-rose-300 hover:text-rose-200 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {pendingFuel.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Fuel className="w-3.5 h-3.5 text-amber-400" />
                    <span>Fuel Logs ({pendingFuel.length})</span>
                  </div>
                  {pendingFuel.map((entry) => (
                    <div
                      key={entry.localId}
                      className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-mono-tabular font-bold text-white">
                          {entry.vehicleReg} · {entry.litres.toFixed(1)} L · {entry.odometerKm.toLocaleString()} km
                        </div>
                        <div className="text-slate-300 truncate">{entry.station}</div>
                        <div className="text-slate-400">
                          Queued {new Date(entry.queuedAt).toLocaleString()} ·{' '}
                          <StatusText status={entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'} />
                        </div>
                        {entry.lastError && <div className="text-rose-300">{entry.lastError}</div>}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void removeQueuedFuel(entry.localId)}
                        title="Discard queued fuel log"
                        className="text-rose-300 hover:text-rose-200 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {pendingIncidents.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                    <span>Incident Reports ({pendingIncidents.length})</span>
                  </div>
                  {pendingIncidents.map((entry) => (
                    <div
                      key={entry.localId}
                      className="p-3 rounded-lg bg-white/[0.04] border border-white/12 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-bold text-white truncate">
                          {entry.vehicleReg} · {entry.title}
                        </div>
                        {entry.location && <div className="text-slate-300 truncate">{entry.location}</div>}
                        <div className="text-slate-400">
                          Queued {new Date(entry.queuedAt).toLocaleString()} ·{' '}
                          <StatusText status={entry.syncStatus === 'FAILED' ? 'SYNC_FAILED' : 'PENDING_SYNC'} />
                        </div>
                        {entry.lastError && <div className="text-rose-300">{entry.lastError}</div>}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void removeQueuedIncident(entry.localId)}
                        title="Discard queued incident report"
                        className="text-rose-300 hover:text-rose-200 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setQueueModalOpen(false)}>
              Close
            </Button>
            <Button
              type="button"
              variant="emerald"
              size="sm"
              disabled={!isOnline || isSyncing}
              onClick={() => void syncNow({ source: 'manual' })}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', isSyncing && 'animate-spin')} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
