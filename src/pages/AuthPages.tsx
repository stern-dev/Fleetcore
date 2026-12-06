import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Building2, KeyRound, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import { Button, FieldLabel, GlassCard, Input, MaasaiDivider, SelectInput } from '../components/ui/primitives.tsx';

export function LoginPage({ mode = 'login' }: { mode?: 'login' | 'register' | 'recover' }) {
  const { signInWithGoogle, startDemoSession } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoverySent, setRecoverySent] = useState(false);

  const handleGoogle = async () => {
    setBusy(true);
    try {
      const orgs = await signInWithGoogle();
      toast.success('Authenticated with Google');
      if (orgs.length === 0) navigate('/onboarding');
      else navigate('/app/dashboard');
    } catch (err: any) {
      toast.error(err?.message || 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async (role: RoleKey) => {
    setBusy(true);
    try {
      await startDemoSession(role);
      toast.success(`Entered Savanna Freight demo as ${ROLE_LABELS[role]}`);
      navigate(role === 'DRIVER' ? '/driver' : role === 'SUPER_ADMIN' ? '/app/super-admin' : '/app/dashboard');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to start demo session');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen kenya-ambient-bg flex flex-col justify-center items-center p-6 text-slate-100">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <Link to="/" className="text-2xl font-extrabold font-display text-white">
            FleetCore
          </Link>
          <p className="text-sm text-slate-300 mt-1">
            {mode === 'register'
              ? 'Create your organization workspace'
              : mode === 'recover'
                ? 'Account access & recovery'
                : 'Sign in to your fleet command center'}
          </p>
        </div>

        <GlassCard className="p-0 overflow-hidden">
          <MaasaiDivider />
          <div className="p-6 space-y-5">
            {mode === 'recover' ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3 text-sm text-slate-200">
                  <KeyRound className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    FleetCore uses verified Google OAuth authentication for production tenant accounts. Enter your work
                    email to verify recovery guidance or return to Google Sign-In.
                  </p>
                </div>
                {recoverySent ? (
                  <div className="p-3 rounded-lg border border-emerald-400/30 bg-emerald-500/15 text-xs text-emerald-300 font-medium">
                    If {recoveryEmail} is linked to a Google Workspace account, recover access via accounts.google.com and
                    sign back into FleetCore.
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setRecoverySent(true);
                    }}
                    className="space-y-3"
                  >
                    <div>
                      <FieldLabel htmlFor="rec-email">Organization Email</FieldLabel>
                      <Input
                        id="rec-email"
                        type="email"
                        required
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        placeholder="director@company.co.ke"
                      />
                    </div>
                    <Button type="submit" variant="emerald" className="w-full">
                      Check Account Access
                    </Button>
                  </form>
                )}
                <div className="text-center text-xs">
                  <Link to="/login" className="text-emerald-400 font-semibold hover:underline">
                    Back to Sign In
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <Button variant="emerald" size="lg" className="w-full" onClick={handleGoogle} disabled={busy}>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{mode === 'register' ? 'Continue with Google to Onboard' : 'Sign In with Google'}</span>
                </Button>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-white/12" />
                  <span className="flex-shrink mx-3 text-xs text-slate-400">Or explore Kenya Demo Sandbox</span>
                  <div className="flex-grow border-t border-white/12" />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(['ORGANIZATION_OWNER', 'FLEET_MANAGER', 'OPERATIONS_MANAGER', 'DRIVER'] as RoleKey[]).map((rk) => (
                    <Button key={rk} variant="outline" size="sm" onClick={() => handleDemo(rk)} disabled={busy}>
                      {ROLE_LABELS[rk]}
                    </Button>
                  ))}
                </div>

                <div className="pt-3 border-t border-white/12 flex items-center justify-between text-xs text-slate-400">
                  <Link to="/recover" className="hover:text-white">
                    Account recovery
                  </Link>
                  {mode === 'login' ? (
                    <Link to="/register" className="text-emerald-400 font-semibold hover:underline">
                      New organization →
                    </Link>
                  ) : (
                    <Link to="/login" className="text-emerald-400 font-semibold hover:underline">
                      Existing user sign in →
                    </Link>
                  )}
                </div>
              </>
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

export function OnboardingPage() {
  const { user, signInWithGoogle, apiFetch, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Logistics & Freight');
  const [country, setCountry] = useState('Kenya');
  const [currency, setCurrency] = useState('KES');
  const [registrationPin, setRegistrationPin] = useState('');
  const [planCode, setPlanCode] = useState('business');
  const [departmentsText, setDepartmentsText] = useState('Long-Haul Corridor, Last-Mile Delivery, Maintenance');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (!user || user.isDemoSession) {
        await signInWithGoogle();
      }
      const depts = departmentsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiFetch('/organizations', {
        method: 'POST',
        body: JSON.stringify({
          name,
          industry,
          country,
          currency,
          distanceUnit: 'km',
          fuelUnit: 'litres',
          registrationPin: registrationPin || undefined,
          planCode,
          departments: depts,
        }),
      });
      await refreshSession();
      toast.success('Organization onboarded successfully');
      navigate('/app/dashboard');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to onboard organization');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen kenya-ambient-bg py-12 px-6 text-slate-100">
      <div className="max-w-xl mx-auto">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <Link to="/" className="text-xl font-extrabold font-display text-white">
              FleetCore
            </Link>
            <h1 className="text-2xl font-bold text-white mt-2">Onboard Your Organization</h1>
            <p className="text-sm text-slate-300 mt-1">
              Configure your tenant workspace, currency, departments, and 14-day commercial trial.
            </p>
          </div>
          <Building2 className="w-8 h-8 text-emerald-400" />
        </div>

        <GlassCard className="p-0 overflow-hidden">
          <MaasaiDivider />
          <div className="p-6">
            {(!user || user.isDemoSession) && (
              <div className="mb-5 p-3.5 rounded-lg bg-white/[0.06] border border-white/12 text-xs text-slate-200 flex items-center justify-between gap-3">
                <span>Sign in with Google to create a dedicated production tenant.</span>
                <Button size="sm" variant="emerald" onClick={() => signInWithGoogle()}>
                  Sign In
                </Button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <FieldLabel htmlFor="org-name">Organization Name</FieldLabel>
                <Input
                  id="org-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rift Valley Hauliers Ltd"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel htmlFor="org-industry">Industry</FieldLabel>
                  <SelectInput id="org-industry" value={industry} onChange={(e) => setIndustry(e.target.value)}>
                    <option>Logistics &amp; Freight</option>
                    <option>Delivery &amp; Courier</option>
                    <option>Construction &amp; Civil</option>
                    <option>Car Rental &amp; Mobility</option>
                    <option>NGO &amp; Humanitarian</option>
                    <option>University / School Fleet</option>
                    <option>Corporate Fleet</option>
                  </SelectInput>
                </div>
                <div>
                  <FieldLabel htmlFor="org-country">Country</FieldLabel>
                  <Input id="org-country" value={country} onChange={(e) => setCountry(e.target.value)} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <FieldLabel htmlFor="org-currency">Default Currency</FieldLabel>
                  <SelectInput id="org-currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    <option value="KES">KSh (KES)</option>
                    <option value="USD">USD ($)</option>
                    <option value="UGX">UGX</option>
                    <option value="TZS">TZS</option>
                    <option value="EUR">EUR (€)</option>
                  </SelectInput>
                </div>
                <div>
                  <FieldLabel htmlFor="org-plan">Starting Plan</FieldLabel>
                  <SelectInput id="org-plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
                    <option value="starter">Starter (KSh 2,500)</option>
                    <option value="business">Business (KSh 6,500)</option>
                    <option value="professional">Professional (KSh 12,500)</option>
                    <option value="enterprise">Enterprise</option>
                  </SelectInput>
                </div>
                <div>
                  <FieldLabel htmlFor="org-pin">KRA PIN / Tax ID</FieldLabel>
                  <Input
                    id="org-pin"
                    value={registrationPin}
                    onChange={(e) => setRegistrationPin(e.target.value)}
                    placeholder="Optional"
                  />
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="org-depts">Initial Departments (comma-separated)</FieldLabel>
                <Input
                  id="org-depts"
                  value={departmentsText}
                  onChange={(e) => setDepartmentsText(e.target.value)}
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <Button variant="ghost" onClick={() => navigate('/')}>
                  Cancel
                </Button>
                <Button type="submit" variant="emerald" disabled={submitting || !name.trim()}>
                  {submitting ? 'Creating Organization...' : 'Create Workspace'}
                </Button>
              </div>
            </form>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
