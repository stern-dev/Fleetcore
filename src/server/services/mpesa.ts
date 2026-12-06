import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  invoices,
  mpesaTransactions,
  organizationSubscriptions,
  subscriptionPlans,
} from '../../db/schema.ts';
import { createNotificationIfNew, recordAuditLog } from '../audit.ts';
import { broadcastToOrganization } from '../ws.ts';

export type MpesaEnvironment = 'sandbox' | 'production';
export type MpesaTransactionStatus = 'INITIATED' | 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';

export interface StkPushDispatchResult {
  merchantRequestId: string;
  checkoutRequestId: string;
  responseCode: string;
  responseDescription: string;
  customerMessage: string;
  isSandbox: boolean;
  environment: MpesaEnvironment;
}

export interface ParsedDarajaCallback {
  merchantRequestId: string | null;
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  mpesaReceiptNumber: string | null;
  amount: number | null;
  transactionDate: string | null;
  phoneNumber: string | null;
  rawBody: Record<string, unknown>;
}

/**
 * Normalizes Kenyan Safaricom/Airtel/Telkom phone numbers to canonical 2547XXXXXXXX / 2541XXXXXXXX.
 */
export function normalizeKenyanPhone(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\s\-()]/g, '')
    .replace(/^\+/, '');

  let normalized = cleaned;
  if (/^0[17]\d{8}$/.test(cleaned)) {
    normalized = `254${cleaned.slice(1)}`;
  } else if (/^[17]\d{8}$/.test(cleaned)) {
    normalized = `254${cleaned}`;
  }

  if (!/^254[17]\d{8}$/.test(normalized)) {
    throw new Error('Invalid Kenyan M-Pesa phone number. Use 2547XXXXXXXX or 07XXXXXXXX format.');
  }
  return normalized;
}

export function isDarajaConfigured(): boolean {
  return Boolean(
    process.env.MPESA_CONSUMER_KEY &&
      process.env.MPESA_CONSUMER_SECRET &&
      process.env.MPESA_SHORTCODE &&
      process.env.MPESA_PASSKEY
  );
}

export function getMpesaEnvironment(): MpesaEnvironment {
  return process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox';
}

export function getDarajaBaseUrl(env: MpesaEnvironment = getMpesaEnvironment()): string {
  return env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
}

/**
 * Formats YYYYMMDDHHmmss in East Africa Time (UTC+3), as required by Safaricom Daraja.
 */
export function formatDarajaTimestamp(date: Date = new Date()): string {
  const eat = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    eat.getUTCFullYear(),
    pad(eat.getUTCMonth() + 1),
    pad(eat.getUTCDate()),
    pad(eat.getUTCHours()),
    pad(eat.getUTCMinutes()),
    pad(eat.getUTCSeconds()),
  ].join('');
}

export function generateDarajaPassword(shortcode: string, passkey: string, timestamp: string): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
}

export function resolveDarajaCallbackUrl(): string {
  const base =
    process.env.MPESA_CALLBACK_URL?.trim() ||
    `${(process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '')}/api/v1/billing/mpesa/callback`;
  const secret = process.env.MPESA_CALLBACK_SECRET?.trim();
  if (!secret) return base;
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}token=${encodeURIComponent(secret)}`;
}

async function fetchDarajaAccessToken(env: MpesaEnvironment): Promise<string> {
  const key = process.env.MPESA_CONSUMER_KEY?.trim();
  const secret = process.env.MPESA_CONSUMER_SECRET?.trim();
  if (!key || !secret) {
    throw new Error('Safaricom Daraja consumer key/secret missing in server environment.');
  }

  const credentials = Buffer.from(`${key}:${secret}`).toString('base64');
  const url = `${getDarajaBaseUrl(env)}/oauth/v1/generate?grant_type=client_credentials`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Basic ${credentials}` },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Daraja OAuth failed (${response.status}): ${bodyText || response.statusText}`);
  }

  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) {
    throw new Error('Daraja OAuth response did not contain an access_token.');
  }
  return payload.access_token;
}

/**
 * Initiates an M-Pesa STK Push prompt via Safaricom Daraja when credentials are configured,
 * or creates a clearly labeled Sandbox STK request awaiting explicit simulation.
 */
export async function dispatchStkPush(params: {
  phoneNumber: string;
  amountKes: number;
  invoiceNumber: string;
  organizationName: string;
}): Promise<StkPushDispatchResult> {
  const normalizedPhone = normalizeKenyanPhone(params.phoneNumber);
  const environment = getMpesaEnvironment();
  const amountInt = Math.max(1, Math.round(Number(params.amountKes)));

  if (!isDarajaConfigured()) {
    const uid = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();
    return {
      merchantRequestId: `MRQ-SANDBOX-${uid}`,
      checkoutRequestId: `ws_CO_SANDBOX_${Date.now()}_${uid.slice(0, 6)}`,
      responseCode: '0',
      responseDescription: 'Success. Request accepted for sandbox processing',
      customerMessage:
        'Sandbox Mode: Daraja credentials are not set in server secrets. Use the Sandbox Simulation controls below to confirm or cancel.',
      isSandbox: true,
      environment,
    };
  }

  const shortcode = process.env.MPESA_SHORTCODE!.trim();
  const passkey = process.env.MPESA_PASSKEY!.trim();
  const timestamp = formatDarajaTimestamp();
  const password = generateDarajaPassword(shortcode, passkey, timestamp);
  const accessToken = await fetchDarajaAccessToken(environment);
  const callbackUrl = resolveDarajaCallbackUrl();

  const requestBody = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: amountInt,
    PartyA: normalizedPhone,
    PartyB: shortcode,
    PhoneNumber: normalizedPhone,
    CallBackURL: callbackUrl,
    AccountReference: params.invoiceNumber.slice(0, 12),
    TransactionDesc: `${params.organizationName} ${params.invoiceNumber}`.slice(0, 13),
  };

  const response = await fetch(`${getDarajaBaseUrl(environment)}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(20000),
  });

  const data = (await response.json().catch(() => ({}))) as {
    MerchantRequestID?: string;
    CheckoutRequestID?: string;
    ResponseCode?: string;
    ResponseDescription?: string;
    CustomerMessage?: string;
    errorMessage?: string;
  };

  if (!response.ok || data.ResponseCode !== '0' || !data.CheckoutRequestID) {
    throw new Error(
      data.errorMessage ||
        data.ResponseDescription ||
        `Safaricom Daraja STK Push rejected request (${response.status}).`
    );
  }

  return {
    merchantRequestId: data.MerchantRequestID || `MRQ_${Date.now()}`,
    checkoutRequestId: data.CheckoutRequestID,
    responseCode: data.ResponseCode,
    responseDescription: data.ResponseDescription || 'Success. Request accepted for processing',
    customerMessage: data.CustomerMessage || 'M-Pesa PIN prompt sent to your phone.',
    isSandbox: false,
    environment,
  };
}

/**
 * Queries Safaricom Daraja STK Push Query endpoint when live credentials exist.
 * Returns null if the transaction is still awaiting customer PIN action.
 */
export async function queryLiveDarajaStkStatus(checkoutRequestId: string): Promise<{
  resultCode: number;
  resultDesc: string;
} | null> {
  if (!isDarajaConfigured()) return null;

  const environment = getMpesaEnvironment();
  const shortcode = process.env.MPESA_SHORTCODE!.trim();
  const passkey = process.env.MPESA_PASSKEY!.trim();
  const timestamp = formatDarajaTimestamp();
  const password = generateDarajaPassword(shortcode, passkey, timestamp);
  const accessToken = await fetchDarajaAccessToken(environment);

  const response = await fetch(`${getDarajaBaseUrl(environment)}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ResultCode?: string | number;
    ResultDesc?: string;
    errorCode?: string;
  };

  if (!response.ok || data.errorCode === '500.001.1001' || data.ResultCode === undefined) {
    return null;
  }

  const parsedCode = Number(data.ResultCode);
  if (Number.isNaN(parsedCode)) return null;
  return {
    resultCode: parsedCode,
    resultDesc: data.ResultDesc || (parsedCode === 0 ? 'The service request is processed successfully.' : 'Transaction failed'),
  };
}

/**
 * Parses official Safaricom Daraja STK Callback payload: Body.stkCallback.
 */
export function parseDarajaCallbackPayload(body: unknown): ParsedDarajaCallback {
  if (!body || typeof body !== 'object') {
    throw new Error('Empty Daraja callback payload.');
  }

  const raw = body as Record<string, unknown>;
  const stkCallback = (raw.Body as Record<string, unknown> | undefined)?.stkCallback as
    | Record<string, unknown>
    | undefined;

  if (!stkCallback || typeof stkCallback !== 'object') {
    throw new Error('Malformed Daraja callback payload: missing Body.stkCallback.');
  }

  const checkoutRequestId = String(stkCallback.CheckoutRequestID || '').trim();
  if (!checkoutRequestId) {
    throw new Error('Malformed Daraja callback payload: missing CheckoutRequestID.');
  }

  const resultCode = Number(stkCallback.ResultCode);
  if (!Number.isFinite(resultCode)) {
    throw new Error('Malformed Daraja callback payload: invalid ResultCode.');
  }

  const resultDesc = String(stkCallback.ResultDesc || '').trim() || 'Daraja callback received';
  const merchantRequestId = stkCallback.MerchantRequestID ? String(stkCallback.MerchantRequestID) : null;

  const metaItems = ((stkCallback.CallbackMetadata as Record<string, unknown> | undefined)?.Item ||
    []) as Array<{ Name?: string; Value?: unknown }>;

  const findMeta = (name: string): unknown =>
    metaItems.find((item) => item?.Name === name)?.Value;

  const receiptVal = findMeta('MpesaReceiptNumber');
  const amountVal = findMeta('Amount');
  const txDateVal = findMeta('TransactionDate');
  const phoneVal = findMeta('PhoneNumber');

  return {
    merchantRequestId,
    checkoutRequestId,
    resultCode,
    resultDesc,
    mpesaReceiptNumber: receiptVal != null ? String(receiptVal) : null,
    amount: amountVal != null && !Number.isNaN(Number(amountVal)) ? Number(amountVal) : null,
    transactionDate: txDateVal != null ? String(txDateVal) : null,
    phoneNumber: phoneVal != null ? String(phoneVal) : null,
    rawBody: raw,
  };
}

/**
 * Atomically and idempotently settles an M-Pesa transaction, updates its invoice,
 * and auto-activates/extends the organization subscription on verified payment (ResultCode === 0).
 */
export async function settleMpesaTransaction(params: {
  checkoutRequestId: string;
  organizationId?: string;
  resultCode: number;
  resultDesc: string;
  mpesaReceiptNumber?: string | null;
  transactionDate?: string | null;
  callbackPayload?: Record<string, unknown> | null;
  actorUserId?: number | null;
  actorEmail?: string | null;
  ipAddress?: string | null;
}) {
  const now = new Date();

  const outcome = await db.transaction(async (tx) => {
    const whereClause = params.organizationId
      ? and(
          eq(mpesaTransactions.checkoutRequestId, params.checkoutRequestId),
          eq(mpesaTransactions.organizationId, params.organizationId)
        )
      : eq(mpesaTransactions.checkoutRequestId, params.checkoutRequestId);

    const [existingTx] = await tx.select().from(mpesaTransactions).where(whereClause).limit(1);
    if (!existingTx) {
      return { found: false as const };
    }

    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, existingTx.invoiceId))
      .limit(1);

    const [existingSub] = await tx
      .select()
      .from(organizationSubscriptions)
      .where(eq(organizationSubscriptions.organizationId, existingTx.organizationId))
      .limit(1);

    // Idempotency guard: do not re-apply subscription days or overwrite a PAID receipt
    if (existingTx.status === 'PAID') {
      return {
        found: true as const,
        alreadySettled: true,
        transaction: existingTx,
        invoice: invoice || null,
        subscription: existingSub || null,
      };
    }

    const finalStatus: MpesaTransactionStatus =
      params.resultCode === 0 ? 'PAID' : params.resultCode === 1032 ? 'CANCELLED' : 'FAILED';

    const receipt =
      finalStatus === 'PAID'
        ? params.mpesaReceiptNumber ||
          existingTx.mpesaReceiptNumber ||
          `SFC${Date.now().toString().slice(-7).toUpperCase()}`
        : null;

    const [updatedTx] = await tx
      .update(mpesaTransactions)
      .set({
        status: finalStatus,
        resultCode: params.resultCode,
        resultDesc: params.resultDesc,
        mpesaReceiptNumber: receipt,
        transactionDate: params.transactionDate ?? existingTx.transactionDate,
        callbackPayload: params.callbackPayload ?? existingTx.callbackPayload,
        updatedAt: now,
      })
      .where(eq(mpesaTransactions.id, existingTx.id))
      .returning();

    let updatedInvoice = invoice || null;
    let updatedSub = existingSub || null;

    if (finalStatus === 'PAID') {
      if (invoice) {
        const [inv] = await tx
          .update(invoices)
          .set({
            status: 'PAID',
            paidAt: now,
            providerRef: receipt,
            latestMpesaReceipt: receipt,
            checkoutRequestId: existingTx.checkoutRequestId,
            lastError: null,
            notes: `Paid via M-Pesa (${receipt})${existingTx.isSandbox ? ' [Sandbox]' : ''}.`,
            updatedAt: now,
          })
          .where(eq(invoices.id, invoice.id))
          .returning();
        updatedInvoice = inv;
      }

      const targetPlanId = invoice?.planId ?? existingSub?.planId ?? null;
      if (existingSub) {
        const baseAnchor =
          existingSub.status === 'ACTIVE' &&
          existingSub.currentPeriodEnd &&
          existingSub.currentPeriodEnd > now
            ? existingSub.currentPeriodEnd
            : now;
        const nextPeriodEnd = new Date(baseAnchor.getTime() + 30 * 24 * 60 * 60 * 1000);

        const [sub] = await tx
          .update(organizationSubscriptions)
          .set({
            status: 'ACTIVE',
            planId: targetPlanId ?? existingSub.planId,
            currentPeriodStart: now,
            currentPeriodEnd: nextPeriodEnd,
            mpesaPhone: existingTx.phoneNumber,
            updatedAt: now,
          })
          .where(eq(organizationSubscriptions.id, existingSub.id))
          .returning();
        updatedSub = sub;
      } else {
        let fallbackPlanId = targetPlanId;
        if (!fallbackPlanId) {
          const [starterPlan] = await tx
            .select({ id: subscriptionPlans.id })
            .from(subscriptionPlans)
            .where(eq(subscriptionPlans.code, 'starter'))
            .limit(1);
          fallbackPlanId = starterPlan?.id ?? null;
        }
        if (fallbackPlanId) {
          const [sub] = await tx
            .insert(organizationSubscriptions)
            .values({
              organizationId: existingTx.organizationId,
              planId: fallbackPlanId,
              status: 'ACTIVE',
              currentPeriodStart: now,
              currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
              mpesaPhone: existingTx.phoneNumber,
            })
            .returning();
          updatedSub = sub;
        }
      }
    } else if (invoice && invoice.status !== 'PAID') {
      const errorDesc =
        params.resultDesc ||
        (finalStatus === 'CANCELLED'
          ? 'M-Pesa STK prompt cancelled by customer.'
          : 'M-Pesa payment failed.');
      const [inv] = await tx
        .update(invoices)
        .set({
          status: 'FAILED',
          checkoutRequestId: existingTx.checkoutRequestId,
          lastError: errorDesc,
          notes: `${errorDesc}${existingTx.isSandbox ? ' [Sandbox]' : ''}`,
          updatedAt: now,
        })
        .where(eq(invoices.id, invoice.id))
        .returning();
      updatedInvoice = inv;
    }

    return {
      found: true as const,
      alreadySettled: false,
      transaction: updatedTx,
      invoice: updatedInvoice,
      subscription: updatedSub,
    };
  });

  if (!outcome.found || outcome.alreadySettled) {
    return outcome;
  }

  const txRow = outcome.transaction;
  const isPaid = txRow.status === 'PAID';

  await recordAuditLog({
    organizationId: txRow.organizationId,
    userId: params.actorUserId ?? txRow.initiatedByUserId ?? null,
    actorEmail: params.actorEmail ?? 'safaricom-daraja-callback',
    action: isPaid ? 'MPESA_PAYMENT_CONFIRMED' : 'MPESA_PAYMENT_FAILED',
    entityType: 'INVOICE',
    entityId: txRow.invoiceId,
    newValues: {
      checkoutRequestId: txRow.checkoutRequestId,
      status: txRow.status,
      resultCode: txRow.resultCode,
      mpesaReceiptNumber: txRow.mpesaReceiptNumber,
      isSandbox: txRow.isSandbox,
    },
    ipAddress: params.ipAddress ?? null,
  });

  await createNotificationIfNew({
    organizationId: txRow.organizationId,
    category: 'BILLING',
    severity: isPaid ? 'INFO' : 'WARNING',
    title: isPaid
      ? `M-Pesa Payment Confirmed (${txRow.mpesaReceiptNumber})`
      : `M-Pesa Payment ${txRow.status === 'CANCELLED' ? 'Cancelled' : 'Failed'}`,
    message: isPaid
      ? `Invoice ${outcome.invoice?.invoiceNumber || ''} settled for KSh ${Number(txRow.amountKes).toLocaleString()}. Subscription is now ACTIVE.`
      : `STK attempt for invoice ${outcome.invoice?.invoiceNumber || ''} did not complete: ${txRow.resultDesc || txRow.status}.`,
    dedupKey: `mpesa_${txRow.id}_${txRow.status}`,
    entityType: 'INVOICE',
    entityId: txRow.invoiceId,
  });

  broadcastToOrganization(txRow.organizationId, {
    type: 'billing:mpesa_updated',
    payload: {
      checkoutRequestId: txRow.checkoutRequestId,
      invoiceId: txRow.invoiceId,
      status: txRow.status,
      mpesaReceiptNumber: txRow.mpesaReceiptNumber,
    },
  });

  return outcome;
}
