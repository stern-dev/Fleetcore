import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check, Copy, Download, MessageCircle, Printer, Share2, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  buildWhatsAppShareUrl,
  formatReceiptShareText,
  type ReceiptDocument,
} from '../shared/receipts.ts';
import { downloadReceiptPdf, shareReceiptDocument } from '../lib/receiptPdf.ts';
import { FleetCoreLogo } from './FleetCoreLogo.tsx';
import { Button } from './ui/primitives.tsx';

function ReceiptPaperSheet({ doc, forPrint = false }: { doc: ReceiptDocument; forPrint?: boolean }) {
  return (
    <article
      className={
        forPrint
          ? 'bg-white text-slate-900 w-full p-2 font-sans'
          : 'bg-white text-slate-900 rounded-xl border border-slate-200 shadow-xl overflow-hidden font-sans'
      }
    >
      <div className="maasai-trim" />
      <div className={forPrint ? 'p-5 space-y-5' : 'p-6 sm:p-8 space-y-6'}>
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="flex items-start gap-3.5 min-w-0">
            <FleetCoreLogo
              surface="light"
              size="lg"
              showWordmark={false}
              className="mt-0.5"
              alt="FleetCore Verified Receipt Emblem"
            />
            <div className="space-y-1 min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-widest text-[#006B3F]">
                FleetCore Official Record
              </div>
              <h2 className="text-xl font-bold text-slate-900 font-display tracking-tight">
                {doc.organizationName}
              </h2>
              <p className="text-sm font-semibold text-slate-700">{doc.documentTitle}</p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Issued {doc.issuedAt}</span>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-slate-700">{doc.status}</span>
              </div>
            </div>
          </div>
          <div className="sm:text-right space-y-1 shrink-0">
            <div className="text-base font-bold font-mono-tabular text-[#006B3F]">{doc.receiptNumber}</div>
            <div className="text-xs font-mono-tabular text-slate-500 flex items-center sm:justify-end gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#006B3F]" />
              <span>Verify: {doc.verificationCode}</span>
            </div>
          </div>
        </header>

        {/* Summary Headline */}
        <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Summary</div>
          <div className="text-sm font-bold text-slate-900 mt-0.5">{doc.summaryHeadline}</div>
        </div>

        {/* Metadata 2-column grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
          {doc.metaFields.map((field) => (
            <div key={field.label} className="pb-2 border-b border-slate-100">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {field.label}
              </div>
              <div
                className={`text-xs sm:text-sm font-medium text-slate-900 mt-0.5 ${
                  field.mono ? 'font-mono-tabular' : ''
                }`}
              >
                {field.value}
              </div>
            </div>
          ))}
        </div>

        {/* Line Items Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="py-2.5 px-3.5 font-semibold">Item &amp; Details</th>
                <th className="py-2.5 px-3.5 font-semibold">Qty / Ref</th>
                <th className="py-2.5 px-3.5 font-semibold text-right">Amount / Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {doc.lineItems.map((item, idx) => (
                <tr key={`${item.label}-${idx}`}>
                  <td className="py-2.5 px-3.5">
                    <div className="font-semibold text-slate-900">{item.label}</div>
                    {item.detail && <div className="text-slate-600 mt-0.5">{item.detail}</div>}
                  </td>
                  <td className="py-2.5 px-3.5 font-mono-tabular text-slate-700 whitespace-nowrap">
                    {item.quantityOrUnit || '—'}
                  </td>
                  <td className="py-2.5 px-3.5 text-right font-mono-tabular font-bold text-slate-900 whitespace-nowrap">
                    {item.amountDisplay || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Total / Verdict Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-3">
          <span className="text-xs sm:text-sm font-bold text-emerald-950">{doc.totalLabel}</span>
          <span className="text-base sm:text-lg font-bold font-mono-tabular text-[#006B3F]">
            {doc.totalDisplay}
          </span>
        </div>

        {/* Notes */}
        {doc.notes && (
          <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <span className="font-semibold text-slate-900">Notes: </span>
            <span>{doc.notes}</span>
          </div>
        )}

        {/* Two-Column Sign-Off Block */}
        <footer className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-8">
          <div className="pt-6 border-t border-slate-300">
            <div className="text-xs font-bold text-slate-900">{doc.leftSignatureName}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{doc.leftSignatureLabel}</div>
          </div>
          <div className="pt-6 border-t border-slate-300">
            <div className="text-xs font-bold text-slate-900">{doc.rightSignatureName}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{doc.rightSignatureLabel}</div>
          </div>
        </footer>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono-tabular">
          <span>{doc.organizationName} · Official Fleet Record</span>
          <span>Verification Code: {doc.verificationCode}</span>
        </div>
      </div>
    </article>
  );
}

export function ReceiptPreviewModal({
  receipt,
  onClose,
}: {
  receipt: ReceiptDocument | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!receipt) {
      document.body.classList.remove('printing-receipt');
      return;
    }
    document.body.classList.add('printing-receipt');
    return () => {
      document.body.classList.remove('printing-receipt');
    };
  }, [receipt]);

  const handleCopySummary = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(formatReceiptShareText(receipt));
      setCopied(true);
      toast.success('Receipt summary copied to clipboard');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Clipboard access unavailable — use Download PDF or WhatsApp');
    }
  };

  const handleDownloadPdf = async () => {
    if (!receipt) return;
    try {
      await downloadReceiptPdf(receipt);
      toast.success(`Saved ${receipt.fileName}`);
    } catch (err) {
      console.error('PDF export failed:', err);
      toast.error('Unable to generate PDF in this browser');
    }
  };

  const handleShare = async () => {
    if (!receipt) return;
    setSharing(true);
    try {
      const result = await shareReceiptDocument(receipt);
      toast.success(result.message);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        toast.error('Unable to share automatically — use Download PDF or WhatsApp');
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <>
      <DialogPrimitive.Root open={Boolean(receipt)} onOpenChange={(open) => !open && onClose()}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="no-print fixed inset-0 z-50 bg-black/75 backdrop-blur-md" />
          <DialogPrimitive.Content className="no-print fixed left-1/2 top-1/2 z-50 w-[95vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-[#0A1324]/95 backdrop-blur-2xl border border-white/15 text-slate-100 shadow-2xl shadow-black/80 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="maasai-trim shrink-0" />

            {/* Toolbar */}
            <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-sm sm:text-base font-bold text-white truncate">
                  {receipt ? `${receipt.receiptNumber} · ${receipt.documentTitle}` : 'Receipt Preview'}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-xs text-slate-400">
                  Print clean A4 copy, download PDF, or share with drivers &amp; supervisors
                </DialogPrimitive.Description>
              </div>
              <DialogPrimitive.Close
                aria-label="Close receipt preview"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>

            {receipt && (
              <>
                <div className="px-5 py-3 bg-white/[0.03] border-b border-white/10 flex flex-wrap items-center gap-2 shrink-0">
                  <Button variant="emerald" size="sm" onClick={handleDownloadPdf}>
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => window.print()}>
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Receipt</span>
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleShare} disabled={sharing}>
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{sharing ? 'Preparing...' : 'Share PDF'}</span>
                  </Button>
                  <a
                    href={buildWhatsAppShareUrl(receipt)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all duration-150 whitespace-nowrap shrink-0 h-9 px-3.5 text-xs bg-white/[0.06] text-emerald-300 border border-emerald-400/30 hover:bg-emerald-500/15 hover:border-emerald-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                  <Button variant="ghost" size="sm" onClick={handleCopySummary}>
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy Summary'}</span>
                  </Button>
                </div>

                {/* Scrollable Paper Sheet Preview */}
                <div className="p-4 sm:p-6 overflow-y-auto bg-slate-950/60">
                  <ReceiptPaperSheet doc={receipt} />
                </div>
              </>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Dedicated clean print-only portal rendered on document.body */}
      {receipt &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-receipt-sheet">
            <ReceiptPaperSheet doc={receipt} forPrint />
          </div>,
          document.body
        )}
    </>
  );
}
