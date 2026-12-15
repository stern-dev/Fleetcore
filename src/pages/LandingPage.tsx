import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, MapPin, ShieldCheck, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, formatMoney, type RoleKey } from '../shared/rbac.ts';
import { Button, MaasaiDivider } from '../components/ui/primitives.tsx';
import { FleetCoreLogo } from '../components/FleetCoreLogo.tsx';

interface PlanRow {
  id: number;
  code: string;
  name: string;
  tagline: string;
  monthlyPriceKes: string;
  vehicleLimit: number;
  userLimit: number;
  featuresJson: string[];
}

const DEMO_ROLES: RoleKey[] = [
  'ORGANIZATION_OWNER',
  'FLEET_MANAGER',
  'OPERATIONS_MANAGER',
  'FINANCE_OFFICER',
  'MAINTENANCE_OFFICER',
  'DRIVER',
  'AUDITOR',
  'SUPER_ADMIN',
];

export function LandingPage() {
  const { user, startDemoSession, signInWithGoogle } = useAuth();
  const navigate = useNavigate();
  const [busyRole, setBusyRole] = useState<RoleKey | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const { data: plansData } = useQuery({
    queryKey: ['public-plans'],
    queryFn: async () => {
      const res = await fetch('/api/v1/plans');
      if (!res.ok) throw new Error('Unable to load plans');
      return (await res.json()) as { plans: PlanRow[] };
    },
  });

  const handleLaunchDemo = async (role: RoleKey) => {
    setBusyRole(role);
    setAuthError(null);
    try {
      await startDemoSession(role);
      if (role === 'DRIVER') navigate('/driver');
      else if (role === 'SUPER_ADMIN') navigate('/app/super-admin');
      else navigate('/app/dashboard');
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to initialize demo workspace');
    } finally {
      setBusyRole(null);
    }
  };

  const handleGoogleEnter = async () => {
    setAuthError(null);
    try {
      const orgs = await signInWithGoogle();
      if (orgs.length === 0) navigate('/onboarding');
      else navigate('/app/dashboard');
    } catch (err: any) {
      setAuthError(err?.message || 'Google sign-in failed');
    }
  };

  return (
    <div className="min-h-screen kenya-ambient-bg text-slate-100">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 bg-[#060B14]/80 backdrop-blur-2xl border-b border-white/10">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="whitespace-nowrap shrink-0 flex items-center" aria-label="FleetCore Home">
            <FleetCoreLogo size="sm" />
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a href="#capabilities" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#demo-roles" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Role Demo
            </a>
            <a href="#pricing" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Pricing
            </a>
            <a href="/api/v1/docs" target="_blank" rel="noreferrer" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              API Docs
            </a>
          </nav>

          <div className="shrink-0">
            {user ? (
              <Button variant="emerald" size="sm" onClick={() => navigate('/app/dashboard')}>
                Open Workspace
              </Button>
            ) : (
              <Button variant="emerald" size="sm" onClick={() => navigate('/login')}>
                Sign In
              </Button>
            )}
          </div>
        </div>
        <div className="maasai-trim opacity-85" />
      </header>

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-6 pt-12 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <div className="text-xs font-semibold text-emerald-400 mb-3 tracking-wide">
              Nairobi &amp; East Africa Enterprise Edition · KES &amp; Multi-Currency
            </div>
            <h1 className="text-[clamp(2.25rem,4vw,3.5rem)] leading-[1.08] font-extrabold tracking-tight text-white">
              Complete fleet visibility. Smarter operations. Better decisions.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-slate-300 max-w-xl">
              FleetCore unifies vehicle registries, NTSA &amp; insurance compliance, trip dispatch, KSh fuel anomaly
              detection, preventive maintenance, and live corridor tracking in one multi-tenant operating system.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button
                variant="emerald"
                size="lg"
                onClick={() => handleLaunchDemo('ORGANIZATION_OWNER')}
                disabled={busyRole !== null}
              >
                <span>{busyRole === 'ORGANIZATION_OWNER' ? 'Launching Demo...' : 'Launch Live Kenya Demo'}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
              <Button variant="outline" size="lg" onClick={handleGoogleEnter}>
                <span>Sign In with Google</span>
              </Button>
            </div>

            {authError && (
              <p className="mt-3 text-sm text-rose-400 font-medium">{authError}</p>
            )}

            <div className="mt-8 pt-6 border-t border-white/12 grid grid-cols-3 gap-6 max-w-lg">
              <div>
                <div className="text-2xl font-bold font-mono-tabular text-white">18.4%</div>
                <div className="text-xs text-slate-400 mt-0.5">Avg fuel variance caught</div>
              </div>
              <div>
                <div className="text-2xl font-bold font-mono-tabular text-emerald-400">100%</div>
                <div className="text-xs text-slate-400 mt-0.5">NTSA &amp; insurance alerts</div>
              </div>
              <div>
                <div className="text-2xl font-bold font-mono-tabular text-amber-300">8 Roles</div>
                <div className="text-xs text-slate-400 mt-0.5">Enforced server-side RBAC</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[360px] rounded-2xl overflow-hidden border border-white/15 shadow-2xl shadow-black/70 bg-[#070E1C]">
              <img
                src="/src/assets/images/kenya_twilight_convoy_1796558123577.jpg"
                alt="Kenyan commercial logistics trucks driving along the illuminated Nairobi Expressway at twilight"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050912] via-[#050912]/35 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 glass-dark-panel rounded-xl p-4 text-white">
                <div className="maasai-trim mb-3 rounded-full opacity-90" />
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-300">Demo Tenant · Savanna Freight &amp; Logistics Ltd</div>
                    <div className="text-sm font-semibold mt-0.5 text-white">
                      Nairobi ICD Embakasi → Mombasa Port Corridor
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <div className="text-xs text-slate-400">Fleet Currency</div>
                    <div className="text-sm font-bold text-emerald-400">KSh (KES) · km / litres</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-6">
        <MaasaiDivider className="opacity-70" />
      </div>

      {/* Instant 8-Role Demo Access */}
      <section id="demo-roles" className="max-w-7xl mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold text-white">Instant Role-Based Workspace Access</h2>
            <p className="text-sm text-slate-300 mt-1">
              Enter the live PostgreSQL-backed Savanna Freight workspace from any operational perspective.
            </p>
          </div>
          <Link to="/onboarding" className="text-sm font-semibold text-emerald-400 hover:text-emerald-300 hover:underline whitespace-nowrap">
            Or onboard your own organization →
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {DEMO_ROLES.map((roleKey) => (
            <button
              key={roleKey}
              onClick={() => handleLaunchDemo(roleKey)}
              disabled={busyRole !== null}
              className="glass-panel rounded-xl p-4 text-left hover:border-emerald-400/50 hover:-translate-y-0.5 transition-all duration-150 cursor-pointer flex flex-col justify-between group"
            >
              <div>
                <div className="text-sm font-bold text-white group-hover:text-emerald-300 transition-colors">
                  {ROLE_LABELS[roleKey]}
                </div>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{ROLE_DESCRIPTIONS[roleKey]}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs font-semibold text-emerald-400">
                <span>{busyRole === roleKey ? 'Signing in...' : 'Enter as ' + ROLE_LABELS[roleKey]}</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Capabilities Asymmetric Bento */}
      <section id="capabilities" className="max-w-7xl mx-auto px-6 py-12">
        <h2 className="text-2xl font-bold text-white mb-6">Built for Commercial Transport, NGOs &amp; Enterprises</h2>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 glass-panel rounded-2xl overflow-hidden flex flex-col justify-between">
            <div className="relative h-52 w-full overflow-hidden border-b border-white/10 bg-[#070E1C]">
              <img
                src="/src/assets/images/mombasa_corridor_hub_1796558124126.jpg"
                alt="East African Inland Container Depot at dusk with commercial freight fleet bays"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A1324] via-[#0A1324]/30 to-transparent" />
              <div className="absolute bottom-3 left-6 text-xs font-medium text-emerald-300">
                01. Dispatch, Tracking &amp; Geofencing
              </div>
            </div>

            <div className="p-6 flex-1 flex flex-col justify-between">
              <div>
                <h3 className="text-xl font-bold text-white">
                  From Trip Request to Verified Odometer Closure
                </h3>
                <p className="text-sm text-slate-300 mt-2 max-w-2xl leading-relaxed">
                  Enforce state transitions across REQUESTED, APPROVED, ASSIGNED, IN PROGRESS, COMPLETED, and REVIEWED.
                  FleetCore prevents double-booking, blocks vehicles flagged unsafe or under repair, and streams corridor
                  coordinates and depot geofence alerts over WebSockets.
                </p>
              </div>
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-white/10 text-xs">
                <div className="flex items-start gap-2.5">
                  <RouteBadgeIcon icon={Truck} />
                  <div>
                    <div className="font-semibold text-white">Collision Guard</div>
                    <div className="text-slate-300 mt-0.5">Blocks overlapping vehicle &amp; driver dispatches</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <RouteBadgeIcon icon={MapPin} />
                  <div>
                    <div className="font-semibold text-white">Transparent GPS Mode</div>
                    <div className="text-slate-300 mt-0.5">Separates Simulated, Manual, and Hardware pings</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <RouteBadgeIcon icon={ShieldCheck} />
                  <div>
                    <div className="font-semibold text-white">Safety Lockout</div>
                    <div className="text-slate-300 mt-0.5">Critical inspection failures halt dispatch immediately</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="glass-panel rounded-2xl p-6 flex flex-col justify-between">
            <div>
              <div className="text-xs text-amber-300 font-medium">02. Fuel &amp; Financial Control</div>
              <h3 className="text-xl font-bold text-white mt-1">KSh Cost-per-km Intelligence</h3>
              <p className="text-sm text-slate-300 mt-2 leading-relaxed">
                Validate odometer progression on every fill at TotalEnergies, Rubis, or Shell. Automatically flag
                efficiency drops above your configured threshold and reconcile trip expenses with decimal precision.
              </p>
              <div className="mt-5 rounded-xl overflow-hidden border border-white/10 h-44 bg-[#070E1C]">
                <img
                  src="/src/assets/images/kenyan_dispatch_operations_1796558124966.jpg"
                  alt="Kenyan fleet supervisor inspecting commercial delivery van at Nairobi depot"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between text-xs font-mono-tabular">
              <span className="text-slate-400">Efficiency Formula</span>
              <span className="font-semibold text-emerald-400">Distance (km) ÷ Litres</span>
            </div>
          </div>

          <div className="glass-panel rounded-2xl p-6">
            <div className="text-xs text-sky-300 font-medium">03. Mobile Driver Portal</div>
            <h3 className="text-lg font-bold text-white mt-1">Thumb-Zone Field Execution</h3>
            <p className="text-sm text-slate-300 mt-2 leading-relaxed">
              Drivers check active trips, submit digital pre-trip checklists, log fuel purchases, and report roadside
              incidents from a dedicated mobile-first view.
            </p>
          </div>

          <div className="lg:col-span-2 glass-panel rounded-2xl p-6 flex flex-col sm:flex-row items-center gap-6">
            <img
              src="/src/assets/images/avatar_fleet_manager_1796553183499.jpg"
              alt="Fleet Operations Director"
              referrerPolicy="no-referrer"
              className="w-20 h-20 rounded-xl object-cover shrink-0 border border-white/20"
            />
            <div>
              <blockquote className="text-sm text-slate-100 leading-relaxed">
                “Moving from WhatsApp fuel slips and scattered spreadsheets to FleetCore cut our Nairobi–Mombasa
                unexplained fuel variance by 18% within the first quarter and eliminated missed NTSA inspection dates.”
              </blockquote>
              <div className="mt-2 text-xs text-slate-400">
                Wanjiru Kamau · Managing Director · Savanna Freight &amp; Logistics Ltd
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Commercial KSh Pricing */}
      <section id="pricing" className="max-w-7xl mx-auto px-6 py-12">
        <div className="mb-6">
          <h2 className="text-2xl font-bold text-white">Transparent Commercial Pricing in KSh</h2>
          <p className="text-sm text-slate-300 mt-1">
            Configurable per-organization plans with M-Pesa Daraja STK Push billing and 14-day onboarding trials.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {(plansData?.plans || []).map((plan) => (
            <div
              key={plan.code}
              className={`glass-panel rounded-2xl p-6 flex flex-col justify-between ${
                plan.code === 'professional'
                  ? 'ring-1 ring-emerald-400/70 border-emerald-400/40 shadow-emerald-950/50'
                  : ''
              }`}
            >
              <div>
                <div className="text-xs text-slate-400">{plan.tagline}</div>
                <h3 className="text-lg font-bold text-white mt-1">{plan.name}</h3>
                <div className="mt-3 text-2xl font-extrabold font-mono-tabular text-emerald-400">
                  {plan.code === 'enterprise' ? 'Custom' : formatMoney(plan.monthlyPriceKes, 'KES')}
                  {plan.code !== 'enterprise' && <span className="text-xs font-normal text-slate-400"> / mo</span>}
                </div>
                <div className="mt-2 text-xs text-slate-300 font-mono-tabular">
                  Up to {plan.vehicleLimit} vehicles · {plan.userLimit} users
                </div>
                <ul className="mt-4 pt-4 border-t border-white/10 space-y-2 text-xs text-slate-200">
                  {(plan.featuresJson || []).map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Button
                variant={plan.code === 'professional' ? 'emerald' : 'outline'}
                className="w-full mt-6"
                onClick={() => navigate('/onboarding')}
              >
                {plan.code === 'enterprise' ? 'Configure Enterprise' : `Start ${plan.name}`}
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-white/10 bg-[#050912]/85 mt-12">
        <MaasaiDivider className="opacity-70" />
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <FleetCoreLogo size="xs" wordmarkClassName="text-sm font-bold" />
            <span>·</span>
            <span>Enterprise Fleet Management &amp; Intelligence SaaS</span>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/login" className="hover:text-white">Sign In</Link>
            <Link to="/register" className="hover:text-white">Create Organization</Link>
            <a href="/api/v1/docs" target="_blank" rel="noreferrer" className="hover:text-white">
              OpenAPI Explorer
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

function RouteBadgeIcon({ icon: Icon }: { icon: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center shrink-0">
      <Icon className="w-4 h-4" />
    </div>
  );
}
