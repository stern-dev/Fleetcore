import { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { isGmpQuotaError } from '../../shared/routeOptimization.ts';

export interface PlaceAutocompleteState {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  error: string | null;
  retry: () => void;
  resetSession: () => void;
}

export function usePlaceAutocomplete(
  query: string,
  regionCodes: readonly string[],
  enabled: boolean
): PlaceAutocompleteState {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = query.trim();
  const regionKey = regionCodes.join(',');

  useEffect(() => {
    if (!placesLib || !enabled || trimmed.length < 3) {
      if (trimmed.length < 3) {
        lastFetchedKeyRef.current = null;
        setSuggestions((prev) => (prev.length > 0 ? [] : prev));
        setError(null);
      }
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed.toLowerCase()}::${regionKey}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) {
      return;
    }

    let cancelled = false;
    let settled = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const codes = regionKey ? regionKey.split(',').filter(Boolean) : ['ke'];
      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: codes,
        language: 'en',
        region: 'ke',
      };

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          settled = true;
          setSuggestions(res?.suggestions ?? []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // Latch lastFetchedKeyRef on error so we never auto-retry failed requests
          settled = true;
          setSuggestions([]);
          setIsLoading(false);
          if (isGmpQuotaError(err)) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            setError('Place search quota reached. You can still pick a saved hub.');
          } else {
            setError('Unable to load place suggestions right now.');
          }
          console.error('Place autocomplete failed:', err);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!settled && lastFetchedKeyRef.current === requestKey) {
        lastFetchedKeyRef.current = null;
      }
    };
  }, [placesLib, enabled, trimmed, regionKey, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setSuggestions([]);
    setError(null);
    setIsLoading(false);
  }, []);

  return { suggestions, isLoading, error, retry, resetSession };
}
