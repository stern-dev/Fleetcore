import fs from 'node:fs';
import path from 'node:path';

export type EnvCheckStatus = 'READY' | 'WARNING' | 'MISSING';

export interface EnvCheckItem {
  key: string;
  label: string;
  configured: boolean;
  required: boolean;
  status: EnvCheckStatus;
  detail: string;
}

export interface EnvironmentReadinessReport {
  ready: boolean;
  nodeEnv: string;
  databaseConfigured: boolean;
  sessionSecretConfigured: boolean;
  appUrlConfigured: boolean;
  firebaseConfigured: boolean;
  mpesaConfigured: boolean;
  mpesaEnvironment: 'sandbox' | 'production';
  resendConfigured: boolean;
  emailConfigured: boolean;
  emailProvider: 'RESEND' | 'SENDGRID' | 'NONE';
  smsConfigured: boolean;
  smsProvider: 'AFRICASTALKING' | 'TWILIO' | 'NONE';
  geminiConfigured: boolean;
  googleMapsConfigured: boolean;
  warnings: string[];
  checks: EnvCheckItem[];
}

function isNonEmpty(value: string | undefined, placeholders: string[] = []): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !placeholders.includes(trimmed);
}

function hasFirebaseConfigFile(): boolean {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return false;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: unknown };
    return typeof raw?.projectId === 'string' && raw.projectId.trim().length > 0;
  } catch {
    return false;
  }
}

export function validateEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  options?: { firebaseConfigPresent?: boolean },
): EnvironmentReadinessReport {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  const hasSqlHost = isNonEmpty(env.SQL_HOST);
  const hasSqlUser = isNonEmpty(env.SQL_USER);
  const hasSqlPassword = isNonEmpty(env.SQL_PASSWORD);
  const hasSqlDb = isNonEmpty(env.SQL_DB_NAME);
  const hasDatabaseUrl = isNonEmpty(env.DATABASE_URL);
  const databaseConfigured = (hasSqlHost && hasSqlUser && hasSqlPassword && hasSqlDb) || hasDatabaseUrl;

  const sessionSecretConfigured =
    isNonEmpty(env.SESSION_SECRET) && (env.SESSION_SECRET?.trim().length ?? 0) >= 16;

  const appUrlConfigured = isNonEmpty(env.APP_URL, ['MY_APP_URL']);

  const firebaseConfigured =
    typeof options?.firebaseConfigPresent === 'boolean'
      ? options.firebaseConfigPresent
      : hasFirebaseConfigFile() || isNonEmpty(env.FIREBASE_PROJECT_ID) || isNonEmpty(env.GOOGLE_CLOUD_PROJECT);

  const mpesaEnvironment: 'sandbox' | 'production' =
    env.MPESA_ENV?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
  const mpesaConfigured =
    isNonEmpty(env.MPESA_SHORTCODE) &&
    isNonEmpty(env.MPESA_CONSUMER_KEY) &&
    isNonEmpty(env.MPESA_CONSUMER_SECRET) &&
    isNonEmpty(env.MPESA_PASSKEY);

  const resendConfigured = isNonEmpty(env.RESEND_API_KEY);
  const sendgridConfigured = isNonEmpty(env.SENDGRID_API_KEY);
  const emailConfigured = resendConfigured || sendgridConfigured;
  const emailProvider: 'RESEND' | 'SENDGRID' | 'NONE' = resendConfigured
    ? 'RESEND'
    : sendgridConfigured
      ? 'SENDGRID'
      : 'NONE';

  const africasTalkingConfigured =
    isNonEmpty(env.AFRICASTALKING_API_KEY) && isNonEmpty(env.AFRICASTALKING_USERNAME);
  const twilioConfigured =
    isNonEmpty(env.TWILIO_ACCOUNT_SID) &&
    isNonEmpty(env.TWILIO_AUTH_TOKEN) &&
    isNonEmpty(env.TWILIO_FROM_NUMBER);
  const smsConfigured = africasTalkingConfigured || twilioConfigured;
  const smsProvider: 'AFRICASTALKING' | 'TWILIO' | 'NONE' = africasTalkingConfigured
    ? 'AFRICASTALKING'
    : twilioConfigured
      ? 'TWILIO'
      : 'NONE';
  const smsEnv: 'sandbox' | 'production' =
    env.AFRICASTALKING_ENV?.trim().toLowerCase() === 'production' || twilioConfigured
      ? 'production'
      : 'sandbox';

  const geminiConfigured = isNonEmpty(env.GEMINI_API_KEY, ['MY_GEMINI_API_KEY']);
  const googleMapsConfigured = isNonEmpty(env.VITE_GOOGLE_MAPS_API_KEY);

  const checks: EnvCheckItem[] = [
    {
      key: 'database',
      label: 'PostgreSQL / Cloud SQL',
      configured: databaseConfigured,
      required: true,
      status: databaseConfigured ? 'READY' : 'MISSING',
      detail: databaseConfigured
        ? hasDatabaseUrl && !hasSqlHost
          ? 'Connection URL detected'
          : 'Cloud SQL credentials detected'
        : 'Database connection variables missing',
    },
    {
      key: 'session_secret',
      label: 'Session Signing Key',
      configured: sessionSecretConfigured,
      required: isProd,
      status: sessionSecretConfigured ? 'READY' : 'WARNING',
      detail: sessionSecretConfigured
        ? 'Persistent HMAC secret active'
        : 'Using ephemeral in-memory key (sessions reset on restart)',
    },
    {
      key: 'firebase_auth',
      label: 'Firebase Auth Project',
      configured: firebaseConfigured,
      required: false,
      status: firebaseConfigured ? 'READY' : 'WARNING',
      detail: firebaseConfigured
        ? 'Google sign-in project linked'
        : 'Firebase project config unavailable',
    },
    {
      key: 'app_url',
      label: 'Public App URL',
      configured: appUrlConfigured,
      required: false,
      status: appUrlConfigured ? 'READY' : 'WARNING',
      detail: appUrlConfigured
        ? 'External origin configured for CORS & callbacks'
        : 'Defaulting to same-origin / localhost',
    },
    {
      key: 'mpesa',
      label: 'M-Pesa Daraja Billing',
      configured: mpesaConfigured,
      required: false,
      status: mpesaConfigured ? 'READY' : 'WARNING',
      detail: mpesaConfigured
        ? `Configured (${mpesaEnvironment})`
        : `Not configured (${mpesaEnvironment} manual/fallback mode)`,
    },
    {
      key: 'resend',
      label: 'Outbound Email Delivery',
      configured: emailConfigured,
      required: false,
      status: emailConfigured ? 'READY' : 'WARNING',
      detail: emailConfigured
        ? `Active provider: ${emailProvider === 'RESEND' ? 'Resend' : 'SendGrid'}`
        : 'Not configured (copyable links & codes active)',
    },
    {
      key: 'sms',
      label: 'Outbound SMS Delivery',
      configured: smsConfigured,
      required: false,
      status: smsConfigured ? 'READY' : 'WARNING',
      detail: smsConfigured
        ? `Active provider: ${smsProvider === 'AFRICASTALKING' ? `Africa's Talking (${smsEnv})` : 'Twilio'}`
        : "Not configured (set Africa's Talking or Twilio env vars)",
    },
    {
      key: 'gemini',
      label: 'Gemini AI Route Analysis',
      configured: geminiConfigured,
      required: false,
      status: geminiConfigured ? 'READY' : 'WARNING',
      detail: geminiConfigured
        ? 'Server-side Gemini API key active'
        : 'Not configured (AI dispatch brief unavailable)',
    },
    {
      key: 'google_maps',
      label: 'Google Maps Platform',
      configured: googleMapsConfigured,
      required: false,
      status: googleMapsConfigured ? 'READY' : 'WARNING',
      detail: googleMapsConfigured
        ? 'Browser Maps API key detected'
        : 'Not configured (set VITE_GOOGLE_MAPS_API_KEY for route map & search)',
    },
  ];

  const warnings = checks
    .filter((c) => c.status !== 'READY')
    .map((c) => `${c.label}: ${c.detail}`);

  return {
    ready: databaseConfigured,
    nodeEnv,
    databaseConfigured,
    sessionSecretConfigured,
    appUrlConfigured,
    firebaseConfigured,
    mpesaConfigured,
    mpesaEnvironment,
    resendConfigured,
    emailConfigured,
    emailProvider,
    smsConfigured,
    smsProvider,
    geminiConfigured,
    googleMapsConfigured,
    warnings,
    checks,
  };
}

export function logStartupEnvironmentSummary(): EnvironmentReadinessReport {
  const report = validateEnvironment();
  const readyCount = report.checks.filter((c) => c.status === 'READY').length;
  console.log(
    `[env] Startup audit (${report.nodeEnv}): ${readyCount}/${report.checks.length} checks ready, database=${report.databaseConfigured ? 'ok' : 'missing'}.`,
  );
  for (const check of report.checks) {
    if (check.status === 'MISSING') {
      console.error(`[env] MISSING ${check.label}: ${check.detail}`);
    } else if (check.status === 'WARNING') {
      console.warn(`[env] NOTICE ${check.label}: ${check.detail}`);
    }
  }
  return report;
}
