import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  Ticket,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, type RoleKey } from '../shared/rbac.ts';
import { Button, FieldLabel, GlassCard, Input, MaasaiDivider, SelectInput } from '../components/ui/primitives.tsx';
import { FleetCoreLogo } from '../components/FleetCoreLogo.tsx';

export function LoginPage({ mode = 'login' }: { mode?: 'login' | 'register' | 'recover' }) {
  const {
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    requestPasswordReset,
    confirmPasswordReset,
    startDemoSession,
  } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paramInvite = (searchParams.get('invite') || searchParams.get('code') || '').trim();
  const paramEmail = (searchParams.get('email') || '').trim();
  const paramResetCode = (searchParams.get('code') || '').trim();

  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(paramEmail);
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(paramInvite);
  const [showPassword, setShowPassword] = useState(false);

  // Password recovery state
  const [recoveryStep, setRecoveryStep] = useState<'request' | 'confirm'>(
    mode === 'recover' && paramResetCode ? 'confirm' : 'request',
  );
  const [recoveryEmail, setRecoveryEmail] = useState(paramEmail);
  const [recoveryCode, setRecoveryCode] = useState(paramResetCode);
  const [newPassword, setNewPassword] = useState('');
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);

  useEffect(() => {
    if (paramInvite) setInviteCode(paramInvite);
    if (paramEmail) {
      setEmail(paramEmail);
      setRecoveryEmail(paramEmail);
    }
    if (mode === 'recover' && paramResetCode) {
      setRecoveryCode(paramResetCode);
      setRecoveryStep('confirm');
    }
  }, [mode, paramEmail, paramInvite, paramResetCode]);

  const routeAfterAuth = (orgs: { id: string }[]) => {
    if (orgs.length === 0) navigate('/onboarding');
    else navigate('/app/dashboard');
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === 'register') {
        const orgs = await registerWithEmail({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          inviteCode: inviteCode.trim() || undefined,
        });
        toast.success(
          orgs.length > 0
            ? 'Account created and joined organization workspace'
            : 'Account created — set up or join an organization'
        );
        routeAfterAuth(orgs);
      } else {
        const orgs = await signInWithEmail(email.trim(), password);
        toast.success('Signed in to FleetCore');
        routeAfterAuth(orgs);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setBusy(true);
    try {
      const orgs = await signInWithGoogle();
      toast.success('Authenticated with Google');
      routeAfterAuth(orgs);
    } catch (err: any) {
      toast.error(err?.message || 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const msg = await requestPasswordReset(recoveryEmail.trim());
      setRecoveryMessage(msg);
      setRecoveryStep('confirm');
      toast.success('Recovery instructions prepared');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to process recovery request');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const orgs = await confirmPasswordReset({
        email: recoveryEmail.trim(),
        code: recoveryCode.trim(),
        newPassword,
      });
      toast.success('Password updated and signed in');
      routeAfterAuth(orgs);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to reset password');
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
          <Link to="/" className="inline-flex items-center justify-center" aria-label="FleetCore Home">
            <FleetCoreLogo size="xl" orientation="vertical" />
          </Link>
          <p className="text-sm text-slate-300 mt-1">
            {mode === 'register'
              ? 'Create your FleetCore account or join with an invite'
              : mode === 'recover'
                ? 'Account access & password recovery'
                : 'Sign in to your fleet command center'}
          </p>
        </div>

        <GlassCard className="p-0 overflow-hidden">
          <MaasaiDivider />
          <div className="p-6 space-y-5">
            {mode === 'recover' ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3 text-xs text-slate-300 leading-relaxed">
                  <KeyRound className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    Reset your FleetCore password using a recovery code, or sign in directly with Google Workspace if
                    your email is linked.
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setRecoveryStep('request')}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      recoveryStep === 'request'
                        ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Request Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecoveryStep('confirm')}
                    className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      recoveryStep === 'confirm'
                        ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Enter Recovery Code
                  </button>
                </div>

                {recoveryMessage && (
                  <div className="p-3 rounded-lg border border-emerald-400/30 bg-emerald-500/12 text-xs text-emerald-200 leading-relaxed">
                    {recoveryMessage}
                  </div>
                )}

                {recoveryStep === 'request' ? (
                  <form onSubmit={handleRequestReset} className="space-y-3">
                    <div>
                      <FieldLabel htmlFor="rec-email">Account Email</FieldLabel>
                      <Input
                        id="rec-email"
                        type="email"
                        required
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        placeholder="director@company.co.ke"
                      />
                    </div>
                    <Button type="submit" variant="emerald" className="w-full" disabled={busy}>
                      {busy ? 'Preparing Recovery...' : 'Send Recovery Instructions'}
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleConfirmReset} className="space-y-3">
                    <div>
                      <FieldLabel htmlFor="rec-confirm-email">Account Email</FieldLabel>
                      <Input
                        id="rec-confirm-email"
                        type="email"
                        required
                        value={recoveryEmail}
                        onChange={(e) => setRecoveryEmail(e.target.value)}
                        placeholder="director@company.co.ke"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="rec-code">Recovery Code</FieldLabel>
                      <Input
                        id="rec-code"
                        required
                        value={recoveryCode}
                        onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                        placeholder="8-character code"
                        className="font-mono-tabular uppercase"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="rec-new-pass">New Password (min 8 chars)</FieldLabel>
                      <Input
                        id="rec-new-pass"
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Choose a strong password"
                      />
                    </div>
                    <Button type="submit" variant="emerald" className="w-full" disabled={busy}>
                      {busy ? 'Updating Password...' : 'Update Password & Sign In'}
                    </Button>
                  </form>
                )}

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-white/12" />
                  <span className="flex-shrink mx-3 text-xs text-slate-400">Or use Google</span>
                  <div className="flex-grow border-t border-white/12" />
                </div>

                <Button variant="outline" className="w-full" onClick={handleGoogle} disabled={busy}>
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Sign In with Google</span>
                </Button>

                <div className="text-center text-xs pt-1">
                  <Link to="/login" className="text-emerald-400 font-semibold hover:underline">
                    Back to Sign In
                  </Link>
                </div>
              </div>
            ) : (
              <>
                {/* Auth Mode Switcher */}
                <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl">
                  <Link
                    to="/login"
                    className={`flex-1 text-center py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Sign In
                  </Link>
                  <Link
                    to="/register"
                    className={`flex-1 text-center py-1.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      mode === 'register'
                        ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Create Account
                  </Link>
                </div>

                {/* Email & Password Form */}
                <form onSubmit={handleEmailAuth} className="space-y-3">
                  {mode === 'register' && (
                    <div>
                      <FieldLabel htmlFor="auth-name">Full Name</FieldLabel>
                      <Input
                        id="auth-name"
                        required
                        minLength={2}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Amina Wanjiku"
                      />
                    </div>
                  )}

                  <div>
                    <FieldLabel htmlFor="auth-email">Work Email</FieldLabel>
                    <Input
                      id="auth-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.co.ke"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                        Password
                      </label>
                      {mode === 'login' && (
                        <Link to="/recover" className="text-[11px] text-emerald-400 hover:underline">
                          Forgot password?
                        </Link>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={mode === 'register' ? 8 : 1}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                        className="pr-10"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {mode === 'register' && (
                    <div>
                      <FieldLabel htmlFor="auth-invite">Invitation Code (Optional)</FieldLabel>
                      <Input
                        id="auth-invite"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value)}
                        placeholder="Paste team invite code if joining an existing org"
                        className="font-mono-tabular text-xs"
                      />
                    </div>
                  )}

                  <Button type="submit" variant="emerald" size="lg" className="w-full" disabled={busy}>
                    {mode === 'register' ? (
                      <>
                        <UserPlus className="w-4 h-4" />
                        <span>{busy ? 'Creating Account...' : 'Create Account'}</span>
                      </>
                    ) : (
                      <>
                        <Mail className="w-4 h-4" />
                        <span>{busy ? 'Signing In...' : 'Sign In with Email'}</span>
                      </>
                    )}
                  </Button>
                </form>

                <div className="relative flex py-0.5 items-center">
                  <div className="flex-grow border-t border-white/12" />
                  <span className="flex-shrink mx-3 text-xs text-slate-400">Or continue with</span>
                  <div className="flex-grow border-t border-white/12" />
                </div>

                <Button variant="outline" size="lg" className="w-full" onClick={handleGoogle} disabled={busy}>
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>{mode === 'register' ? 'Sign Up with Google' : 'Sign In with Google'}</span>
                </Button>

                <div className="relative flex py-0.5 items-center">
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
                      New account →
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
  const { user, activeOrg, signInWithGoogle, acceptInvitation, apiFetch, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paramInviteCode = (searchParams.get('code') || searchParams.get('invite') || '').trim();
  const requestedMode =
    searchParams.get('mode') === 'invite' || Boolean(paramInviteCode) ? 'invite' : 'create';
  const [onboardingMode, setOnboardingMode] = useState<'create' | 'invite'>(requestedMode);
  const [inviteCode, setInviteCode] = useState(paramInviteCode);

  useEffect(() => {
    setOnboardingMode(requestedMode);
    if (paramInviteCode) setInviteCode(paramInviteCode);
  }, [paramInviteCode, requestedMode]);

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
      const createdRes = await apiFetch<{ organization?: { id?: string } }>('/organizations', {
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
      await refreshSession(createdRes?.organization?.id);
      toast.success('Organization onboarded successfully');
      navigate('/app/dashboard');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to onboard organization');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await acceptInvitation(inviteCode.trim());
      toast.success('Joined organization workspace');
      navigate('/app/dashboard');
    } catch (err: any) {
      toast.error(err?.message || 'Unable to join with invite code');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen kenya-ambient-bg py-12 px-6 text-slate-100">
      <div className="max-w-xl mx-auto">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <Link to="/" className="inline-flex items-center" aria-label="FleetCore Home">
              <FleetCoreLogo size="md" />
            </Link>
            <h1 className="text-2xl font-bold text-white mt-3">Workspace Onboarding</h1>
            <p className="text-sm text-slate-300 mt-1">
              Create a new organization tenant or join an existing team with an invitation code.
            </p>
          </div>
          <Building2 className="w-8 h-8 text-emerald-400" />
        </div>

        <GlassCard className="p-0 overflow-hidden">
          <MaasaiDivider />
          <div className="p-6 space-y-5">
            {(!user || user.isDemoSession) && (
              <div className="p-3.5 rounded-lg bg-white/[0.06] border border-white/12 text-xs text-slate-200 flex flex-wrap items-center justify-between gap-3">
                <span>Sign in with email or Google to create or join a production tenant.</span>
                <div className="flex items-center gap-2">
                  <Link
                    to="/register"
                    className="inline-flex items-center justify-center h-9 px-3 rounded-lg border border-white/18 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white whitespace-nowrap"
                  >
                    Email Sign Up
                  </Link>
                  <Button size="sm" variant="emerald" onClick={() => signInWithGoogle()}>
                    Google Sign In
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-xl">
              <button
                type="button"
                onClick={() => setOnboardingMode('create')}
                className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  onboardingMode === 'create'
                    ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Create New Organization
              </button>
              <button
                type="button"
                onClick={() => setOnboardingMode('invite')}
                className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  onboardingMode === 'invite'
                    ? 'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Join with Invite Code
              </button>
            </div>

            {onboardingMode === 'invite' ? (
              <form onSubmit={handleAcceptInvite} className="space-y-4">
                <div>
                  <FieldLabel htmlFor="join-invite-code">Organization Invitation Code</FieldLabel>
                  <Input
                    id="join-invite-code"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="Paste the invite token shared by your organization owner"
                    className="font-mono-tabular"
                  />
                  {user && !user.isDemoSession && (
                    <p className="text-xs text-slate-400 mt-1.5">
                      Signed in as <span className="text-slate-200 font-medium">{user.email}</span>. Your invitation must
                      match this email address.
                    </p>
                  )}
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <Button variant="ghost" onClick={() => navigate(activeOrg ? '/app/dashboard' : '/')}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="emerald"
                    disabled={submitting || !inviteCode.trim() || !user || user.isDemoSession}
                  >
                    <Ticket className="w-4 h-4" />
                    <span>{submitting ? 'Joining Workspace...' : 'Join Organization'}</span>
                  </Button>
                </div>
              </form>
            ) : (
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
                  <Button variant="ghost" onClick={() => navigate(activeOrg ? '/app/dashboard' : '/')}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="emerald" disabled={submitting || !name.trim()}>
                    {submitting ? 'Creating Organization...' : 'Create Workspace'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
