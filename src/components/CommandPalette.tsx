import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cpu, Route, Search, Truck, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface SearchResponse {
  vehicles: Array<{
    id: string;
    registrationNumber: string;
    make: string;
    model: string;
    status: string;
  }>;
  drivers: Array<{
    id: string;
    fullName: string;
    licenceNumber: string;
    phone: string;
    availabilityStatus: string;
  }>;
  trips: Array<{
    id: string;
    tripCode: string;
    departureLocation: string;
    destination: string;
    status: string;
  }>;
  gateways: Array<{
    id: string;
    name: string;
    slug: string;
    providerPreset: string;
    status: string;
  }>;
}

interface PaletteItem {
  key: string;
  group: 'Vehicle' | 'Driver' | 'Trip' | 'Gateway';
  title: string;
  subtitle: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const { apiFetch, activeOrg } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResponse>({
    vehicles: [],
    drivers: [],
    trips: [],
    gateways: [],
  });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !activeOrg?.id) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults({ vehicles: [], drivers: [], trips: [], gateways: [] });
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      apiFetch<SearchResponse>(`/search?q=${encodeURIComponent(trimmed)}`)
        .then((data) => {
          if (!cancelled) {
            setResults(data);
            setSelectedIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults({ vehicles: [], drivers: [], trips: [], gateways: [] });
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, activeOrg?.id, apiFetch]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    for (const v of results.vehicles) {
      list.push({
        key: `veh-${v.id}`,
        group: 'Vehicle',
        title: v.registrationNumber,
        subtitle: `${v.make} ${v.model} · ${v.status}`,
        to: `/app/vehicles/${v.id}`,
        icon: Truck,
      });
    }
    for (const d of results.drivers) {
      list.push({
        key: `drv-${d.id}`,
        group: 'Driver',
        title: d.fullName,
        subtitle: `${d.licenceNumber} · ${d.phone} · ${d.availabilityStatus}`,
        to: `/app/drivers/${d.id}`,
        icon: Users,
      });
    }
    for (const t of results.trips) {
      list.push({
        key: `trp-${t.id}`,
        group: 'Trip',
        title: t.tripCode,
        subtitle: `${t.departureLocation} to ${t.destination} · ${t.status}`,
        to: `/app/trips/${t.id}`,
        icon: Route,
      });
    }
    for (const g of results.gateways) {
      list.push({
        key: `gw-${g.id}`,
        group: 'Gateway',
        title: g.name,
        subtitle: `${g.providerPreset} · /${g.slug} · ${g.status}`,
        to: `/app/telematics-gateways`,
        icon: Cpu,
      });
    }
    return list;
  }, [results]);

  if (!open) return null;

  const handleSelect = (item: PaletteItem) => {
    onOpenChange(false);
    navigate(item.to);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) setSelectedIndex((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) setSelectedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter' && flatItems[selectedIndex]) {
      e.preventDefault();
      handleSelect(flatItems[selectedIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/70 backdrop-blur-sm"
      onClick={() => onOpenChange(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Fleet Search"
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#0B1426]/95 border border-white/15 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search vehicles, drivers, trip codes, or gateways..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2">
          {query.trim().length < 2 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-400 space-y-1">
              <p className="text-slate-300 font-medium">Type at least 2 characters to search {activeOrg?.name}</p>
              <p>Jump directly to any vehicle plate, driver profile, dispatch trip, or hardware gateway.</p>
            </div>
          ) : loading ? (
            <div className="py-6 px-4 text-center text-xs text-slate-400">Searching fleet records...</div>
          ) : flatItems.length === 0 ? (
            <div className="py-6 px-4 text-center text-xs text-slate-400">
              No vehicles, drivers, trips, or gateways matched "{query.trim()}".
            </div>
          ) : (
            <div className="space-y-1">
              {flatItems.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === selectedIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      active ? 'bg-emerald-500/20 text-white border border-emerald-400/30' : 'text-slate-200 hover:bg-white/[0.06] border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{item.title}</div>
                        <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono-tabular shrink-0">{item.group}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400">
          <span>Up/Down to navigate · Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
