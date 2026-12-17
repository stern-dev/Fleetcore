import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Loader2, MapPin, RefreshCw, X } from 'lucide-react';
import { usePlaceAutocomplete } from './usePlaceAutocomplete.ts';
import {
  isGmpQuotaError,
  REGION_SCOPE_CODES,
  type RegionScope,
  type RouteStopDraft,
} from '../../shared/routeOptimization.ts';
import { cn } from '../../lib/utils.ts';

export interface TenantGeofenceOption {
  id: string;
  name: string;
  zoneType: string;
  lat: number;
  lng: number;
  radiusMeters: number;
}

interface PlaceStopInputProps {
  stop: RouteStopDraft;
  placeholder: string;
  ariaLabel: string;
  regionScope: RegionScope;
  geofences: TenantGeofenceOption[];
  mapsEnabled: boolean;
  disabled?: boolean;
  onChange: (patch: Partial<RouteStopDraft>) => void;
  className?: string;
}

interface SuggestionsPopoverProps {
  query: string;
  regionScope: RegionScope;
  enabled: boolean;
  onSelectPlace: (patch: Partial<RouteStopDraft>) => void;
  onClose: () => void;
}

function PlacesSuggestionsPopover({
  query,
  regionScope,
  enabled,
  onSelectPlace,
  onClose,
}: SuggestionsPopoverProps) {
  const regionCodes = REGION_SCOPE_CODES[regionScope];
  const { suggestions, isLoading, error, retry, resetSession } = usePlaceAutocomplete(
    query,
    regionCodes,
    enabled
  );
  const [fetchingDetails, setFetchingDetails] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const handlePick = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      const prediction = suggestion.placePrediction;
      if (!prediction) return;
      setFetchingDetails(true);
      setDetailError(null);
      try {
        const place = prediction.toPlace();
        await place.fetchFields({
          fields: ['id', 'displayName', 'formattedAddress', 'location'],
        });
        const loc = place.location;
        const lat = loc ? (typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat)) : null;
        const lng = loc ? (typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng)) : null;
        const displayLabel =
          (typeof place.displayName === 'string' && place.displayName.trim()) ||
          prediction.mainText?.text ||
          prediction.text?.text ||
          query.trim();
        const formatted = place.formattedAddress || prediction.text?.text || null;

        onSelectPlace({
          label: displayLabel,
          address: formatted,
          placeId: place.id || prediction.placeId || null,
          geofenceId: null,
          lat: lat !== null && Number.isFinite(lat) ? lat : null,
          lng: lng !== null && Number.isFinite(lng) ? lng : null,
          coordsSource: 'GOOGLE_PLACES',
          coordsCachedAt: new Date().toISOString(),
        });
        resetSession();
        onClose();
      } catch (err) {
        if (isGmpQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          setDetailError('Google Maps quota reached while fetching place details.');
        } else {
          setDetailError('Could not fetch details for this place. Please try again.');
        }
        console.error('Place fetchFields failed:', err);
      } finally {
        setFetchingDetails(false);
      }
    },
    [onClose, onSelectPlace, query, resetSession]
  );

  if (!enabled) return null;
  if (query.trim().length < 3 && !error && !detailError) return null;

  return (
    <div
      role="listbox"
      aria-label="Place suggestions"
      className="absolute left-0 right-0 top-full mt-1 z-40 rounded-lg border border-white/15 bg-[#0A1426]/98 backdrop-blur-xl shadow-2xl shadow-black/80 overflow-hidden"
    >
      {(isLoading || fetchingDetails) && (
        <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-slate-300">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          <span>{fetchingDetails ? 'Confirming place coordinates...' : 'Searching places...'}</span>
        </div>
      )}

      {(error || detailError) && (
        <div
          role="alert"
          className="px-3 py-2.5 text-xs text-amber-200 bg-amber-500/10 flex items-center justify-between gap-2"
        >
          <span>{detailError || error}</span>
          {error && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={retry}
              className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 font-semibold whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {!isLoading && !fetchingDetails && !error && suggestions.length === 0 && query.trim().length >= 3 && (
        <div className="px-3 py-2.5 text-xs text-slate-400">
          No matching places found in {regionScope === 'KE' ? 'Kenya' : 'East Africa'}.
        </div>
      )}

      {!fetchingDetails && suggestions.length > 0 && (
        <ul className="max-h-56 overflow-y-auto divide-y divide-white/8">
          {suggestions.map((suggestion, idx) => {
            const pred = suggestion.placePrediction;
            if (!pred) return null;
            const mainText = pred.mainText?.text || pred.text?.text || 'Unnamed place';
            const secondaryText = pred.secondaryText?.text || '';
            return (
              <li key={pred.placeId || `${mainText}-${idx}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handlePick(suggestion)}
                  className="w-full text-left px-3 py-2 hover:bg-white/[0.08] transition-colors flex items-start gap-2 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-white truncate">{mainText}</span>
                    {secondaryText && (
                      <span className="block text-[11px] text-slate-400 truncate">{secondaryText}</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function PlaceStopInput({
  stop,
  placeholder,
  ariaLabel,
  regionScope,
  geofences,
  mapsEnabled,
  disabled = false,
  onChange,
  className,
}: PlaceStopInputProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const [hubsOpen, setHubsOpen] = useState(false);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsFocused(false);
        setHubsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleSelectGeofence = (g: TenantGeofenceOption) => {
    setHasTyped(false);
    setHubsOpen(false);
    setIsFocused(false);
    onChange({
      label: g.name,
      address: `${g.zoneType.replace(/_/g, ' ')} hub`,
      geofenceId: g.id,
      placeId: null,
      lat: g.lat,
      lng: g.lng,
      coordsSource: 'GEOFENCE',
      coordsCachedAt: new Date().toISOString(),
    });
  };

  const handleClear = () => {
    setHasTyped(false);
    onChange({
      label: '',
      address: null,
      placeId: null,
      geofenceId: null,
      lat: null,
      lng: null,
      coordsSource: 'GOOGLE_PLACES',
      coordsCachedAt: null,
    });
  };

  const sourceHint = (() => {
    if (!stop.label.trim()) return null;
    if (stop.geofenceId) return 'Saved hub';
    if (stop.placeId && stop.lat !== null && stop.lng !== null) return 'Verified place';
    if (stop.placeId) return 'Will refresh location on optimize';
    return null;
  })();

  return (
    <div ref={containerRef} className={cn('relative flex-1 min-w-0', className)}>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            aria-label={ariaLabel}
            disabled={disabled}
            value={stop.label}
            placeholder={placeholder}
            onFocus={() => {
              setIsFocused(true);
              setHubsOpen(false);
            }}
            onChange={(e) => {
              const val = e.target.value;
              setHasTyped(true);
              setHubsOpen(false);
              onChange({
                label: val,
                address: null,
                placeId: null,
                geofenceId: null,
                lat: null,
                lng: null,
                coordsSource: 'GOOGLE_PLACES',
                coordsCachedAt: null,
              });
            }}
            className="flex h-9 w-full rounded-lg border border-white/15 bg-slate-950/65 pl-3 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:border-emerald-400/50 disabled:opacity-50"
          />
          {stop.label && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={`Clear ${ariaLabel}`}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {geofences.length > 0 && !disabled && (
          <button
            type="button"
            onClick={() => {
              setHubsOpen((prev) => !prev);
              setIsFocused(false);
            }}
            title="Pick from your organization's saved hubs"
            className="h-9 px-2.5 rounded-lg border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 hover:text-white text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
          >
            <Building2 className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Hubs</span>
          </button>
        )}
      </div>

      {sourceHint && (
        <div className="text-[11px] text-slate-400 mt-1 truncate">
          {sourceHint}
          {stop.address && stop.address !== stop.label ? ` · ${stop.address}` : ''}
        </div>
      )}

      {mapsEnabled && !disabled && (
        <PlacesSuggestionsPopover
          query={stop.label}
          regionScope={regionScope}
          enabled={isFocused && hasTyped}
          onSelectPlace={(patch) => {
            setHasTyped(false);
            onChange(patch);
          }}
          onClose={() => setIsFocused(false)}
        />
      )}

      {hubsOpen && !disabled && (
        <div
          role="listbox"
          aria-label="Saved organization hubs"
          className="absolute left-0 right-0 top-full mt-1 z-40 rounded-lg border border-white/15 bg-[#0A1426]/98 backdrop-blur-xl shadow-2xl shadow-black/80 overflow-hidden"
        >
          <div className="px-3 py-1.5 text-[11px] text-slate-400 border-b border-white/10">
            Saved Hubs &amp; Checkpoints
          </div>
          <ul className="max-h-48 overflow-y-auto divide-y divide-white/8">
            {geofences.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => handleSelectGeofence(g)}
                  className="w-full text-left px-3 py-2 hover:bg-white/[0.08] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-xs font-medium text-white truncate">{g.name}</span>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {g.zoneType.replace(/_/g, ' ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
