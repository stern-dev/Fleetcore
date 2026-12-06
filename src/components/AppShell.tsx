import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ClipboardCheck,
  CreditCard,
  FileText,
  Fuel,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Route,
  Settings,
  Shield,
  Smartphone,
  Truck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import { Button, MaasaiDivider, SelectInput } from './ui/primitives.tsx';
import { cn } from '../lib/utils.ts';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  show: boolean;
}

export function AppShell() {
  const { user, activeOrg, organizations, setActiveOrgId, signOut, startDemoSession, can, apiFetch } = useAuth();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const { data: notifData } = useQuery({
    queryKey: ['notifications-badge', activeOrg?.id],
    queryFn: () => apiFetch<{ unreadCount: number }>('/notifications'),
    enabled: Boolean(activeOrg?.id),
    refetchInterval: 30000,
  });

  const unreadCount = notifData?.unreadCount ?? 0;

  const navItems: NavItem[] = [
    { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
    { to: '/app/vehicles', label: 'Vehicles', icon: Truck, show: can('vehicles:read') },
    { to: '/app/drivers', label: 'Drivers', icon: Users, show: can('drivers:read') },
    { to: '/app/trips', label: 'Trips', icon: Route, show: can('trips:read') },
    { to: '/app/tracking', label: 'Tracking', icon: MapPin, show: can('tracking:read') },
    { to: '/app/fuel', label: 'Fuel & Expenses', icon: Fuel, show: can('fuel:read') || can('expenses:read') },
    { to: '/app/maintenance', label: 'Maintenance', icon: Wrench, show: can('maintenance:read') },
    { to: '/app/inspections', label: 'Inspections', icon: ClipboardCheck, show: can('inspections:read') },
    { to: '/app/analytics', label: 'Analytics', icon: BarChart3, show: can('analytics:read') },
    { to: '/app/reports', label: 'Reports', icon: FileText, show: can('reports:export') || can('documents:read') },
    { to: '/app/notifications', label: 'Notifications', icon: Bell, show: true },
    { to: '/app/settings', label: 'Organization', icon: Settings, show: can('org:manage') || can('users:manage') || can('billing:manage') },
    { to: '/app/billing', label: 'M-Pesa Billing', icon: CreditCard, show: can('billing:manage') },
    { to: '/app/audit', label: 'Audit Logs', icon: Shield, show: can('audit:read') },
    { to: '/driver', label: 'Driver Portal', icon: Smartphone, show: true },
    { to: '/app/super-admin', label: 'Super Admin', icon: Activity, show: Boolean(user?.isSuperAdmin) },
  ];

  const visibleNav = navItems.filter((item) => item.show);

  const segmentLabel = (() => {
    const seg = location.pathname.split('/').filter(Boolean)[1] || 'dashboard';
    return seg.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  })();

  const handleRoleSwitch = async (nextRole: RoleKey) => {
    await startDemoSession(nextRole);
    if (nextRole === 'DRIVER') {
      navigate('/driver');
    } else if (nextRole === 'SUPER_ADMIN') {
      navigate('/app/super-admin');
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full text-slate-100">
      <div className="px-5 pt-5 pb-4 border-b border-white/10">
        <Link to="/" className="text-lg font-extrabold tracking-tight text-white font-display block whitespace-nowrap">
          FleetCore
        </Link>
        <MaasaiDivider className="mt-3 opacity-90" />
      </div>

      {/* Organization Selector */}
      <div className="px-4 py-3 border-b border-white/10 bg-white/[0.02]">
        <div className="text-[11px] text-slate-400 mb-1 flex items-center justify-between">
          <span>Active Organization</span>
          {activeOrg?.isDemo && <span className="text-emerald-400 font-medium">Demo Sandbox</span>}
        </div>
        {organizations.length > 1 ? (
          <SelectInput
            value={activeOrg?.id || ''}
            onChange={(e) => setActiveOrgId(e.target.value)}
            className="h-8 text-xs bg-white/10 border-white/15 text-white"
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </SelectInput>
        ) : (
          <div className="text-xs font-medium text-white truncate flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">{activeOrg?.name || 'No Organization'}</span>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const isNotif = item.to === '/app/notifications';
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-all duration-150 whitespace-nowrap border',
                  isActive
                    ? 'bg-gradient-to-r from-[#006B3F]/85 to-[#059669]/45 border-emerald-400/35 text-white shadow-md shadow-emerald-950/40'
                    : 'border-transparent text-slate-300 hover:text-white hover:bg-white/[0.07]'
                )
              }
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {isNotif && unreadCount > 0 && (
                <span className="text-[11px] font-mono-tabular text-amber-300 font-semibold">{unreadCount}</span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Demo Role Switcher + Account Footer */}
      <div className="p-4 border-t border-white/10 space-y-3 bg-black/25">
        {user?.isDemoSession && activeOrg && (
          <div>
            <div className="text-[11px] text-slate-400 mb-1">Demo Role Perspective</div>
            <select
              aria-label="Switch Demo Role"
              value={activeOrg.role}
              onChange={(e) => handleRoleSwitch(e.target.value as RoleKey)}
              className="w-full h-8 rounded-lg bg-slate-950/75 border border-white/15 px-2.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
            >
              {(Object.keys(ROLE_LABELS) as RoleKey[]).map((rk) => (
                <option key={rk} value={rk}>
                  {ROLE_LABELS[rk]}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">{user?.fullName}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {activeOrg ? ROLE_LABELS[activeOrg.role] : user?.email}
            </div>
          </div>
          <button
            onClick={async () => {
              await signOut();
              navigate('/');
            }}
            title="Sign Out"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen kenya-ambient-bg flex text-slate-100">
      {/* Desktop Frosted Obsidian Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 glass-sidebar sticky top-0 h-screen no-print">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] glass-sidebar h-full z-10">
            <button
              onClick={() => setMobileNavOpen(false)}
              className="absolute right-3 top-3 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb trail left + 1-2 contextual actions right */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#070E1C]/75 backdrop-blur-xl border-b border-white/10 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-400 hidden sm:inline truncate">{activeOrg?.name || 'FleetCore'}</span>
              <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-white truncate">{segmentLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {can('billing:manage') && (
              <Button variant="outline" size="sm" onClick={() => navigate('/app/billing')}>
                <CreditCard className="w-3.5 h-3.5" />
                <span>Billing</span>
              </Button>
            )}
            {can('trips:request') && (
              <Button variant="emerald" size="sm" onClick={() => navigate('/app/trips?new=1')}>
                <span>Request Trip</span>
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
