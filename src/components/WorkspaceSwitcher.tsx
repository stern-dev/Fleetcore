import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Building2, Check, ChevronsUpDown, Plus, Ticket } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth, type OrgMembershipSummary } from '../context/AuthContext.tsx';
import { ROLE_LABELS } from '../shared/rbac.ts';
import { formatWorkspaceSwitchMessage, resolveWorkspaceSwitchRedirect } from '../shared/workspaceSwitcher.ts';
import { cn } from '../lib/utils.ts';

interface WorkspaceSwitcherProps {
  className?: string;
}

export function WorkspaceSwitcher({ className }: WorkspaceSwitcherProps) {
  const { user, organizations, activeOrg, switchOrganization } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!activeOrg) {
    return null;
  }

  const handleSelectWorkspace = (org: OrgMembershipSummary) => {
    setOpen(false);
    if (org.id === activeOrg.id) return;

    const switched = switchOrganization(org.id);
    if (!switched) return;

    const { redirectTo, reason } = resolveWorkspaceSwitchRedirect(
      location.pathname,
      switched,
      Boolean(user?.isSuperAdmin)
    );

    if (redirectTo) {
      navigate(redirectTo, { replace: true });
    }

    toast.success(formatWorkspaceSwitchMessage(switched.name, switched.role, reason === 'permission'));
  };

  const handleOnboardingAction = (mode: 'create' | 'invite') => {
    setOpen(false);
    navigate(`/onboarding?mode=${mode}`);
  };

  return (
    <div ref={containerRef} className={cn('relative inline-flex items-center', className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Switch workspace (current: ${activeOrg.name})`}
        className={cn(
          'min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-left inline-flex items-center gap-2 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer',
          'bg-white/[0.06] border-white/14 hover:bg-white/[0.11] hover:border-white/25',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070D19]',
          open && 'bg-white/[0.12] border-emerald-400/45'
        )}
      >
        <Building2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="text-xs sm:text-sm font-medium text-white truncate max-w-[140px] sm:max-w-[220px]">
          {activeOrg.name}
        </span>
        <span className="hidden md:inline-block text-[11px] font-medium text-slate-300 bg-white/[0.07] border border-white/12 rounded-md px-1.5 py-0.5 shrink-0">
          {ROLE_LABELS[activeOrg.role] || activeOrg.role}
        </span>
        <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Logistics workspaces"
          className="absolute left-0 top-[calc(100%+8px)] z-50 w-72 sm:w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-white/15 bg-[#0B1526]/95 backdrop-blur-xl shadow-2xl shadow-black/80 overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">Workspaces</span>
            <span className="font-mono-tabular text-slate-400">
              {organizations.length} {organizations.length === 1 ? 'org' : 'orgs'}
            </span>
          </div>

          <div className="p-1.5 max-h-64 overflow-y-auto space-y-1">
            {organizations.map((org) => {
              const isSelected = org.id === activeOrg.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectWorkspace(org)}
                  className={cn(
                    'w-full min-h-[44px] px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2.5 transition-colors duration-150 cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400',
                    isSelected
                      ? 'bg-emerald-500/15 border border-emerald-400/30 text-white'
                      : 'border border-transparent text-slate-200 hover:bg-white/[0.07] hover:text-white'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs sm:text-sm font-medium truncate">{org.name}</span>
                      {org.isDemo && (
                        <span className="text-[11px] text-emerald-400 font-medium shrink-0">· Demo</span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-block text-[11px] font-medium rounded-md px-1.5 py-0.5 border whitespace-nowrap',
                          isSelected
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                            : 'bg-white/[0.05] border-white/10 text-slate-300'
                        )}
                      >
                        {ROLE_LABELS[org.role] || org.role}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono-tabular shrink-0">{org.currency}</span>
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                </button>
              );
            })}
          </div>

          <div className="p-1.5 border-t border-white/10 bg-black/25 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => handleOnboardingAction('create')}
              className="w-full min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Create Organization</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleOnboardingAction('invite')}
              className="w-full min-h-[40px] px-2.5 py-2 rounded-lg text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Ticket className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Join via Invite Code</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
