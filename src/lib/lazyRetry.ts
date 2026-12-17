import { type ComponentType, lazy, type LazyExoticComponent } from 'react';

const RELOAD_COOLDOWN_MS = 15_000;
const RELOAD_STORAGE_PREFIX = 'fleetcore_chunk_reload_';
const RETRY_DELAY_MS = 350;

export function isDynamicImportError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : String(error);

  if (name === 'ChunkLoadError') return true;
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|loading chunk [\w-]+ failed|unable to preload css|outdated optimize dep/i.test(
    message
  );
}

export function attemptModuleReloadOnce(key = 'global'): boolean {
  if (typeof window === 'undefined') return false;
  const storageKey = `${RELOAD_STORAGE_PREFIX}${key}`;
  try {
    const prev = window.sessionStorage.getItem(storageKey);
    const prevTs = prev ? Number(prev) : NaN;
    if (Number.isFinite(prevTs) && Date.now() - prevTs < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(storageKey, String(Date.now()));
  } catch {
    // sessionStorage may be blocked in strict iframe contexts; allow a single reload check via memory flag
    const w = window as unknown as Record<string, number | undefined>;
    const memKey = `__${storageKey}`;
    const prevTs = w[memKey];
    if (typeof prevTs === 'number' && Date.now() - prevTs < RELOAD_COOLDOWN_MS) {
      return false;
    }
    w[memKey] = Date.now();
  }
  window.location.reload();
  return true;
}

export function clearModuleReloadGuard(key = 'global'): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(`${RELOAD_STORAGE_PREFIX}${key}`);
  } catch {
    // Ignore storage access errors in restricted frames
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  key: string
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await factory();
      clearModuleReloadGuard(key);
      return mod;
    } catch (firstError) {
      if (!isDynamicImportError(firstError)) {
        throw firstError;
      }

      // Brief retry for transient network / dev-server restart blips
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      try {
        const mod = await factory();
        clearModuleReloadGuard(key);
        return mod;
      } catch (retryError) {
        if (isDynamicImportError(retryError) && attemptModuleReloadOnce(key)) {
          // Keep Suspense active while the browser reloads fresh module hashes
          return new Promise<{ default: T }>(() => {});
        }
        throw retryError;
      }
    }
  });
}
