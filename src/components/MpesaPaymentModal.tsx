import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatMoney } from '../shared/rbac.ts';
import { Button, FieldLabel, Input, Modal, StatusText } from './ui/primitives.tsx';

export interface MpesaTransactionRecord {
  id: string;
  invoiceId: string;
  phoneNumber: string;
  amountKes: string | number;
  merchantRequestId?: string | null;
  checkoutRequestId: string;
  status: string;
  resultCode?: number | null;
  resultDesc?: string | null;
  mpesaReceiptNumber?: string | null;
  transactionDate?: string | null;
  isSandbox: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface BillingInvoiceRecord {
  id: string;
  invoiceNumber: string;
  amountKes: string | number;
  currency: string;
  status: string;
  paymentProvider: string;
  providerRef?: string | null;
  checkoutRequestId?: string | null;
  latestMpesaReceipt?: string | null;
  lastError?: string | null;
  notes?: string | null;
  issuedAt: string;
  paidAt?: string | null;
  transactions?: MpesaTransactionRecord[];
}

export function MpesaPaymentModal({
  open,
  onOpenChange,
  invoice,
  defaultPhone,
  mpesaConfigured,
  mpesaEnvironment,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice: BillingInvoiceRecord | null;
  defaultPhone: string;
  mpesaConfigured: boolean;
  mpesaEnvironment: 'sandbox' | 'production';
}) {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();

  const [phoneNumber, setPhoneNumber] = useState(defaultPhone || '254712345678');
  const [activeCheckoutId, setActiveCheckoutId] = useState<string | null>(null);
  const [forceInputMode, setForceInputMode] = useState(false);

  useEffect(() => {
    if (!open || !invoice) return;
    setPhoneNumber(defaultPhone || '254712345678');
    setForceInputMode(false);
    const pendingTx = (invoice.transactions || []).find(
      (t) => t.status === 'PENDING' || t.status === 'INITIATED'
    );
    if (pendingTx) {
      setActiveCheckoutId(pendingTx.checkoutRequestId);
    } else if (invoice.status === 'PROCESSING' && invoice.checkoutRequestId) {
      setActiveCheckoutId(invoice.checkoutRequestId);
    } else {
      setActiveCheckoutId(null);
    }
  }, [open, invoice?.id, defaultPhone]);

  const initiateMutation = useMutation({
    mutationFn: (payload: { invoiceId: string; phoneNumber: string }) =>
      apiFetch<{
        transaction: MpesaTransactionRecord;
        invoice: BillingInvoiceRecord;
        dispatch: { customerMessage: string; isSandbox: boolean };
      }>('/billing/mpesa/stk-push', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setForceInputMode(false);
      setActiveCheckoutId(res.transaction.checkoutRequestId);
      toast.success(
        res.dispatch.isSandbox
          ? 'Sandbox STK prompt recorded. Use simulation controls below to confirm.'
          : 'M-Pesa STK Push sent. Enter your PIN on your handset.'
      );
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const statusQuery = useQuery({
    queryKey: ['mpesa-stk-status', activeCheckoutId],
    queryFn: () =>
      apiFetch<{
        transaction: MpesaTransactionRecord;
        invoice: BillingInvoiceRecord | null;
        subscription: { status: string; currentPeriodEnd?: string } | null;
      }>(`/billing/mpesa/status/${encodeURIComponent(activeCheckoutId!)}`),
    enabled: Boolean(open && activeCheckoutId && !forceInputMode),
    refetchInterval: (query) => {
      const txStatus = query.state.data?.transaction?.status;
      if (!txStatus || txStatus === 'INITIATED' || txStatus === 'PENDING') {
        return 2500;
      }
      return false;
    },
  });

  const simulateMutation = useMutation({
    mutationFn: (outcome: 'PAID' | 'CANCELLED' | 'FAILED') =>
      apiFetch<{
        settled: boolean;
        transaction: MpesaTransactionRecord;
        invoice: BillingInvoiceRecord;
        subscription: { status: string } | null;
      }>('/billing/mpesa/sandbox-simulate', {
        method: 'POST',
        body: JSON.stringify({
          checkoutRequestId: activeCheckoutId,
          outcome,
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['mpesa-stk-status', activeCheckoutId] });
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
      if (res.transaction.status === 'PAID') {
        toast.success(`Payment confirmed (${res.transaction.mpesaReceiptNumber}). Subscription activated.`);
      } else {
        toast.error(res.transaction.resultDesc || 'Sandbox payment did not complete.');
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const currentTx = statusQuery.data?.transaction || null;
  const txStatus = currentTx?.status || '';
  const isTerminal = txStatus === 'PAID' || txStatus === 'FAILED' || txStatus === 'CANCELLED';

  useEffect(() => {
    if (isTerminal) {
      qc.invalidateQueries({ queryKey: ['billing-overview'] });
    }
  }, [isTerminal, qc]);

  if (!invoice) return null;

  const isWaiting = Boolean(
    activeCheckoutId && !forceInputMode && (!currentTx || txStatus === 'PENDING' || txStatus === 'INITIATED')
  );
  const isPaid = txStatus === 'PAID' || (!forceInputMode && invoice.status === 'PAID');
  const isFailed = !forceInputMode && (txStatus === 'FAILED' || txStatus === 'CANCELLED');

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="M-Pesa STK Push Payment"
      description={`Invoice ${invoice.invoiceNumber} · ${formatMoney(Number(invoice.amountKes), invoice.currency || 'KES')}`}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-white/12 bg-white/[0.04] p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Amount Due</span>
            <span className="text-base font-bold font-mono-tabular text-emerald-400">
              {formatMoney(Number(invoice.amountKes), invoice.currency || 'KES')}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Daraja Gateway</span>
            <span className="font-medium text-slate-200">
              {mpesaConfigured
                ? `Live Daraja (${mpesaEnvironment})`
                : 'Sandbox Mode · Daraja secrets unconfigured'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Invoice Status</span>
            <StatusText status={statusQuery.data?.invoice?.status || invoice.status} />
          </div>
        </div>

        {!activeCheckoutId || forceInputMode ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              initiateMutation.mutate({ invoiceId: invoice.id, phoneNumber });
            }}
          >
            <div>
              <FieldLabel htmlFor="mpesa-stk-phone">Kenyan M-Pesa Phone Number</FieldLabel>
              <Input
                id="mpesa-stk-phone"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="254712345678 or 0712345678"
                className="font-mono-tabular"
                required
              />
              <p className="text-[11px] text-slate-400 mt-1.5">
                Accepts Safaricom/Airtel formats (<span className="font-mono-tabular text-slate-200">2547...</span> or{' '}
                <span className="font-mono-tabular text-slate-200">07...</span>). An M-Pesa PIN prompt will be dispatched to this handset.
              </p>
            </div>

            {invoice.lastError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-300">
                Previous attempt: {invoice.lastError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="emerald"
                size="sm"
                disabled={initiateMutation.isPending}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>{initiateMutation.isPending ? 'Sending Prompt...' : 'Send M-Pesa STK Prompt'}</span>
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/12 bg-white/[0.03] p-4 space-y-3.5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white">1. STK Prompt Dispatched</div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
                    Ref: {activeCheckoutId}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                {isPaid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                ) : isFailed ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white">
                    2. {isPaid ? 'PIN Verified' : isFailed ? 'Authorization Interrupted' : 'Awaiting M-Pesa PIN'}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    {isWaiting
                      ? `Polling live status every 2.5s for ${currentTx?.phoneNumber || phoneNumber}...`
                      : currentTx?.resultDesc || 'Callback received.'}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <ShieldCheck
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    isPaid ? 'text-emerald-400' : 'text-slate-600'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white">
                    3. Subscription Activation
                  </div>
                  {isPaid ? (
                    <div className="text-[11px] text-emerald-300 font-medium space-y-0.5">
                      <div>
                        Receipt:{' '}
                        <span className="font-mono-tabular font-bold text-white">
                          {currentTx?.mpesaReceiptNumber || invoice.latestMpesaReceipt || 'CONFIRMED'}
                        </span>
                      </div>
                      <div>Organization subscription is now ACTIVE for 30 days.</div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-400">
                      Activates automatically once Safaricom confirms payment.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {currentTx?.isSandbox && isWaiting && (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-amber-300">
                  Sandbox Mode · Daraja Secrets Unconfigured
                </div>
                <p className="text-[11px] text-amber-100/85 leading-relaxed">
                  No live Safaricom credentials are set in server environment. Trigger an explicit sandbox callback outcome to test settlement and subscription activation:
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="emerald"
                    size="sm"
                    disabled={simulateMutation.isPending}
                    onClick={() => simulateMutation.mutate('PAID')}
                  >
                    Simulate Payment Confirmed
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={simulateMutation.isPending}
                    onClick={() => simulateMutation.mutate('CANCELLED')}
                  >
                    Simulate PIN Cancelled
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {isWaiting ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => statusQuery.refetch()}
                  disabled={statusQuery.isFetching}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${statusQuery.isFetching ? 'animate-spin' : ''}`} />
                  <span>Check Status Now</span>
                </Button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                {isFailed && (
                  <Button
                    variant="emerald"
                    size="sm"
                    onClick={() => setForceInputMode(true)}
                  >
                    Retry STK Push
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                  {isPaid ? 'Done' : 'Close'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
