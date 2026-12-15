import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Download,
  FileText,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { invalidateComplianceQueries } from '../lib/fleetSync.ts';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  isIsoDateString,
  isSafeDocumentMime,
  normalizeDocumentMime,
} from '../shared/documents.ts';
import {
  getRequirementMeta,
  requiresReviewerNote,
  type ComplianceAssetType,
  type ComplianceDecision,
  type ComplianceRequirementType,
  type ComplianceReviewRecord,
} from '../shared/compliance.ts';
import { Button, FieldLabel, Input, Modal, SelectInput, StatusText } from './ui/primitives.tsx';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const ACCEPT_ATTR = ALLOWED_DOCUMENT_MIME_TYPES.join(',') + ',.pdf,.jpg,.jpeg,.png,.webp,.csv,.txt';

export interface ComplianceRenewalTarget {
  assetType: ComplianceAssetType;
  assetId: string;
  assetLabel: string;
  requirementType: ComplianceRequirementType;
  currentExpiryDate?: string | null;
  currentReference?: string | null;
  currentIssuer?: string | null;
}

export interface SelectableComplianceOption {
  key: string;
  assetType: ComplianceAssetType;
  assetId: string;
  assetLabel: string;
  requirementType: ComplianceRequirementType;
  currentExpiryDate?: string | null;
  currentReference?: string | null;
  currentIssuer?: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function defaultProposedExpiry(currentExpiry?: string | null): string {
  const base = currentExpiry && isIsoDateString(currentExpiry)
    ? new Date(`${currentExpiry}T00:00:00Z`)
    : new Date();
  const now = new Date();
  const anchor = base.getTime() > now.getTime() ? base : now;
  const next = new Date(Date.UTC(anchor.getUTCFullYear() + 1, anchor.getUTCMonth(), anchor.getUTCDate()));
  return next.toISOString().slice(0, 10);
}

export function ComplianceRenewalModal({
  open,
  onOpenChange,
  target,
  options,
  driverSelfService = false,
  onSubmitted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ComplianceRenewalTarget | null;
  options?: SelectableComplianceOption[];
  driverSelfService?: boolean;
  onSubmitted?: () => void;
}) {
  const { apiFetch } = useAuth();
  const qc = useQueryClient();

  const [selectedOptionKey, setSelectedOptionKey] = useState('');
  const [proposedExpiryDate, setProposedExpiryDate] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [issuerName, setIssuerName] = useState('');
  const [submissionNotes, setSubmissionNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<{
    fileName: string;
    mimeType: string;
    size: number;
    dataBase64: string;
  } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const effectiveTarget: ComplianceRenewalTarget | null = useMemo(() => {
    if (target) return target;
    if (!options || options.length === 0) return null;
    return options.find((o) => o.key === selectedOptionKey) || options[0] || null;
  }, [target, options, selectedOptionKey]);

  useEffect(() => {
    if (!open) return;
    if (!target && options && options.length > 0 && !selectedOptionKey) {
      setSelectedOptionKey(options[0].key);
    }
  }, [open, target, options, selectedOptionKey]);

  useEffect(() => {
    if (!open || !effectiveTarget) return;
    setProposedExpiryDate(defaultProposedExpiry(effectiveTarget.currentExpiryDate));
    setReferenceNumber(effectiveTarget.currentReference || '');
    setIssuerName(effectiveTarget.currentIssuer || '');
    setSubmissionNotes('');
    setSelectedFile(null);
    setFileError(null);
  }, [open, effectiveTarget?.assetId, effectiveTarget?.requirementType]);

  const meta = effectiveTarget ? getRequirementMeta(effectiveTarget.requirementType) : null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFileError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const inferredMime =
      normalizeDocumentMime(file.type) !== 'application/octet-stream'
        ? normalizeDocumentMime(file.type)
        : file.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : file.name.toLowerCase().endsWith('.png')
            ? 'image/png'
            : file.name.toLowerCase().endsWith('.webp')
              ? 'image/webp'
              : file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg')
                ? 'image/jpeg'
                : file.name.toLowerCase().endsWith('.csv')
                  ? 'text/csv'
                  : file.name.toLowerCase().endsWith('.txt')
                    ? 'text/plain'
                    : 'application/octet-stream';

    if (!isSafeDocumentMime(inferredMime)) {
      setSelectedFile(null);
      setFileError('Unsupported file type. Upload a PDF, JPG, PNG, or WEBP document.');
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      setFileError('Selected file is empty.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setSelectedFile(null);
      setFileError('File exceeds the 2 MB maximum upload limit.');
      return;
    }
    try {
      const dataBase64 = await readFileAsBase64(file);
      setSelectedFile({
        fileName: file.name,
        mimeType: inferredMime,
        size: file.size,
        dataBase64,
      });
    } catch (err: any) {
      setSelectedFile(null);
      setFileError(err?.message || 'Unable to read selected file.');
    }
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveTarget) throw new Error('Select a compliance record first.');
      if (!isIsoDateString(proposedExpiryDate)) throw new Error('Enter a valid expiry date (YYYY-MM-DD).');
      if (!selectedFile) throw new Error('Attach a renewal certificate or licence scan before submitting.');

      if (driverSelfService) {
        return apiFetch('/compliance/my-licence/renew', {
          method: 'POST',
          body: JSON.stringify({
            proposedExpiryDate,
            licenceNumber: referenceNumber.trim() || undefined,
            submissionNotes: submissionNotes.trim() || undefined,
            file: {
              fileName: selectedFile.fileName,
              mimeType: selectedFile.mimeType,
              dataBase64: selectedFile.dataBase64,
            },
          }),
        });
      }

      return apiFetch('/compliance/reviews', {
        method: 'POST',
        body: JSON.stringify({
          assetType: effectiveTarget.assetType,
          assetId: effectiveTarget.assetId,
          requirementType: effectiveTarget.requirementType,
          proposedExpiryDate,
          referenceNumber: referenceNumber.trim() || undefined,
          issuerName: meta?.supportsIssuer ? issuerName.trim() || undefined : undefined,
          submissionNotes: submissionNotes.trim() || undefined,
          file: {
            fileName: selectedFile.fileName,
            mimeType: selectedFile.mimeType,
            dataBase64: selectedFile.dataBase64,
          },
        }),
      });
    },
    onSuccess: () => {
      toast.success(
        driverSelfService
          ? 'Renewed driving licence uploaded for manager verification'
          : 'Renewal document submitted to the compliance review queue'
      );
      invalidateComplianceQueries(qc);
      onOpenChange(false);
      onSubmitted?.();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={driverSelfService ? 'Upload Renewed Driving Licence' : 'Submit Compliance Renewal'}
      description={
        driverSelfService
          ? 'Attach a clear scan or photo of your renewed NTSA driving licence. A fleet manager will review and update your record.'
          : 'Upload the renewed document and proposed expiry date. Approval automatically updates the linked vehicle or driver record.'
      }
      maxWidthClass="max-w-lg"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitMutation.mutate();
        }}
        className="space-y-4"
      >
        {!target && options && options.length > 0 && (
          <div>
            <FieldLabel htmlFor="renewal-obligation-select">Vehicle / Driver Requirement</FieldLabel>
            <SelectInput
              id="renewal-obligation-select"
              value={selectedOptionKey || options[0]?.key || ''}
              onChange={(e) => setSelectedOptionKey(e.target.value)}
            >
              {options.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.assetLabel} · {getRequirementMeta(opt.requirementType).label}
                  {opt.currentExpiryDate ? ` (Current: ${opt.currentExpiryDate})` : ' (Not set)'}
                </option>
              ))}
            </SelectInput>
          </div>
        )}

        {effectiveTarget && meta && (
          <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-white">{effectiveTarget.assetLabel}</div>
              <div className="text-slate-400">{meta.label}</div>
            </div>
            <div className="text-right">
              <div className="text-slate-400">Current Expiry</div>
              <div className="font-mono-tabular text-slate-200 font-medium">
                {effectiveTarget.currentExpiryDate || 'Not set'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="renewal-expiry-date">New Expiry Date</FieldLabel>
            <Input
              id="renewal-expiry-date"
              type="date"
              required
              value={proposedExpiryDate}
              onChange={(e) => setProposedExpiryDate(e.target.value)}
            />
          </div>
          {meta && (
            <div>
              <FieldLabel htmlFor="renewal-reference">{meta.referenceLabel} (Optional)</FieldLabel>
              <Input
                id="renewal-reference"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                maxLength={80}
                placeholder={meta.referencePlaceholder}
              />
            </div>
          )}
        </div>

        {meta?.supportsIssuer && (
          <div>
            <FieldLabel htmlFor="renewal-issuer">{meta.issuerLabel} (Optional)</FieldLabel>
            <Input
              id="renewal-issuer"
              value={issuerName}
              onChange={(e) => setIssuerName(e.target.value)}
              maxLength={120}
              placeholder={meta.issuerPlaceholder}
            />
          </div>
        )}

        <div>
          <FieldLabel htmlFor="renewal-file-input">Certificate / Licence Scan (PDF, JPG, PNG, WEBP · Max 2 MB)</FieldLabel>
          <label
            htmlFor="renewal-file-input"
            className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/20 bg-slate-950/55 px-4 py-5 text-center cursor-pointer hover:border-emerald-400/50 hover:bg-white/[0.04] transition-colors"
          >
            <Upload className="w-5 h-5 text-emerald-400" />
            {selectedFile ? (
              <div className="text-xs">
                <div className="font-semibold text-white break-all">{selectedFile.fileName}</div>
                <div className="text-slate-400 font-mono-tabular mt-0.5">
                  {formatBytes(selectedFile.size)} · Click to replace file
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-300">
                <span className="font-semibold text-emerald-400">Choose file</span> to attach renewal proof
              </div>
            )}
            <input
              id="renewal-file-input"
              type="file"
              accept={ACCEPT_ATTR}
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
          {fileError && <p className="text-xs text-rose-400 mt-1.5">{fileError}</p>}
        </div>

        <div>
          <FieldLabel htmlFor="renewal-notes">Notes for Reviewer (Optional)</FieldLabel>
          <textarea
            id="renewal-notes"
            rows={2}
            maxLength={500}
            value={submissionNotes}
            onChange={(e) => setSubmissionNotes(e.target.value)}
            placeholder="e.g. Paid via eCitizen, updated smart DL card issued"
            className="w-full rounded-lg border border-white/15 bg-slate-950/65 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="emerald"
            disabled={!effectiveTarget || !selectedFile || !proposedExpiryDate || submitMutation.isPending}
          >
            {submitMutation.isPending ? 'Uploading...' : 'Submit for Review'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ComplianceReviewDecisionModal({
  open,
  onOpenChange,
  review,
  canApprove,
  onDecided,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  review: ComplianceReviewRecord | null;
  canApprove: boolean;
  onDecided?: () => void;
}) {
  const { apiFetch, token, activeOrg } = useAuth();
  const qc = useQueryClient();

  const [approvedExpiryDate, setApprovedExpiryDate] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [issuerName, setIssuerName] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const meta = review ? getRequirementMeta(review.requirementType) : null;
  const isPending = review?.status === 'PENDING_REVIEW';
  const editable = Boolean(review && isPending && canApprove);

  useEffect(() => {
    if (!open || !review) return;
    setApprovedExpiryDate(review.approvedExpiryDate || review.proposedExpiryDate || '');
    setReferenceNumber(review.referenceNumber || '');
    setIssuerName(review.issuerName || '');
    setReviewerNotes(review.reviewerNotes || '');
  }, [open, review?.id]);

  useEffect(() => {
    if (!open || !review?.document?.id || !token || !activeOrg?.id) {
      setPreviewUrl(null);
      setPreviewText(null);
      setPreviewMime(null);
      setPreviewError(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    const doc = review.document;
    const normMime = normalizeDocumentMime(doc.mimeType);

    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewUrl(null);
    setPreviewText(null);
    setPreviewMime(normMime);

    fetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/preview`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'x-organization-id': activeOrg.id,
      },
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Unable to load attached document preview.');
        }
        const blob = await res.blob();
        if (cancelled) return;
        if (normMime === 'text/plain' || normMime === 'text/csv' || normMime === 'application/vnd.ms-excel') {
          const text = await blob.text();
          if (!cancelled) setPreviewText(text.slice(0, 8000));
        } else {
          objectUrl = URL.createObjectURL(blob);
          setPreviewUrl(objectUrl);
        }
      })
      .catch((err: any) => {
        if (!cancelled) setPreviewError(err?.message || 'Document preview unavailable.');
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, review?.document?.id, review?.document?.mimeType, token, activeOrg?.id]);

  const handleDownload = async () => {
    if (!review?.document || !token || !activeOrg?.id) return;
    try {
      const res = await fetch(`/api/v1/documents/${encodeURIComponent(review.document.id)}/download`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'x-organization-id': activeOrg.id,
        },
      });
      if (!res.ok) throw new Error('Unable to download attachment.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = review.document.fileName || 'compliance-document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.message || 'Download failed');
    }
  };

  const decisionMutation = useMutation({
    mutationFn: async (decision: ComplianceDecision) => {
      if (!review) throw new Error('No review selected.');
      if (requiresReviewerNote(decision) && reviewerNotes.trim().length < 3) {
        throw new Error('Add a brief reviewer note explaining what must be fixed or why it was rejected.');
      }
      if (decision === 'APPROVED' && approvedExpiryDate && !isIsoDateString(approvedExpiryDate)) {
        throw new Error('Confirmed expiry date must be a valid YYYY-MM-DD date.');
      }
      return apiFetch(`/compliance/reviews/${encodeURIComponent(review.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          ...(decision === 'APPROVED'
            ? {
                approvedExpiryDate: approvedExpiryDate || review.proposedExpiryDate,
                referenceNumber: referenceNumber.trim() || undefined,
                issuerName: meta?.supportsIssuer ? issuerName.trim() || undefined : undefined,
              }
            : {}),
          reviewerNotes: reviewerNotes.trim() || undefined,
        }),
      });
    },
    onSuccess: (_data, decision) => {
      if (decision === 'APPROVED') {
        toast.success('Renewal approved and expiry date updated on the record');
      } else if (decision === 'CHANGES_REQUESTED') {
        toast.warning('Changes requested from submitter');
      } else {
        toast.error('Renewal submission rejected');
      }
      invalidateComplianceQueries(qc);
      onOpenChange(false);
      onDecided?.();
    },
    onError: (err: Error) => toast.error(err.message),
  });

  if (!review || !meta) return null;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Compliance Review · ${review.assetLabel}`}
      description={`${meta.label} · Submitted ${new Date(review.submittedAt).toLocaleString()}`}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* Left: Document Preview */}
          <div className="md:col-span-6 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-emerald-400" />
                <span>Attached Proof</span>
              </span>
              {review.document && (
                <Button variant="ghost" size="sm" onClick={handleDownload}>
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </Button>
              )}
            </div>
            <div className="rounded-xl border border-white/12 bg-slate-950/75 min-h-[260px] max-h-[380px] overflow-hidden flex items-center justify-center">
              {!review.document ? (
                <p className="text-xs text-slate-400 px-4 text-center">No document file is linked to this submission.</p>
              ) : previewLoading ? (
                <p className="text-xs text-slate-400">Loading document preview...</p>
              ) : previewError ? (
                <p className="text-xs text-rose-400 px-4 text-center">{previewError}</p>
              ) : previewUrl && previewMime?.startsWith('image/') ? (
                <img
                  src={previewUrl}
                  alt={review.document.fileName}
                  className="max-h-[380px] w-full object-contain"
                />
              ) : previewUrl && previewMime === 'application/pdf' ? (
                <iframe
                  src={previewUrl}
                  title={review.document.fileName}
                  className="w-full h-[360px] bg-white"
                />
              ) : previewText !== null ? (
                <pre className="w-full h-[320px] overflow-auto p-3 text-[11px] font-mono-tabular text-slate-200 whitespace-pre-wrap">
                  {previewText}
                </pre>
              ) : (
                <p className="text-xs text-slate-400 px-4 text-center">
                  Preview unavailable for this file format. Use Download above.
                </p>
              )}
            </div>
            {review.document && (
              <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
                <span className="truncate">{review.document.fileName}</span>
                <span className="font-mono-tabular shrink-0">{formatBytes(review.document.fileSizeBytes)}</span>
              </div>
            )}
          </div>

          {/* Right: Metadata & Decision Controls */}
          <div className="md:col-span-6 space-y-3 text-xs">
            <div className="space-y-1.5 border-b border-white/10 pb-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Review Status</span>
                <StatusText status={review.status} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Previous Expiry</span>
                <span className="font-mono-tabular text-slate-200">{review.previousExpiryDate || 'Not set'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Proposed Expiry</span>
                <span className="font-mono-tabular text-emerald-400 font-semibold">{review.proposedExpiryDate}</span>
              </div>
              {review.approvedExpiryDate && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Approved Expiry</span>
                  <span className="font-mono-tabular text-emerald-300 font-semibold">{review.approvedExpiryDate}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Submitted By</span>
                <span className="text-slate-200 truncate">
                  {review.submittedByEmail || 'Unknown'}
                  {review.submittedByRole ? ` · ${review.submittedByRole.replace(/_/g, ' ')}` : ''}
                </span>
              </div>
              {review.submissionNotes && (
                <div className="pt-1">
                  <div className="text-slate-400">Submitter Notes</div>
                  <p className="text-slate-200 mt-0.5">{review.submissionNotes}</p>
                </div>
              )}
            </div>

            {editable ? (
              <div className="space-y-3">
                <div>
                  <FieldLabel htmlFor="decision-expiry-date">Confirmed Expiry Date (Applied on Approval)</FieldLabel>
                  <Input
                    id="decision-expiry-date"
                    type="date"
                    value={approvedExpiryDate}
                    onChange={(e) => setApprovedExpiryDate(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="decision-reference">{meta.referenceLabel} (Optional)</FieldLabel>
                  <Input
                    id="decision-reference"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    maxLength={80}
                    placeholder={meta.referencePlaceholder}
                  />
                </div>
                {meta.supportsIssuer && (
                  <div>
                    <FieldLabel htmlFor="decision-issuer">{meta.issuerLabel} (Optional)</FieldLabel>
                    <Input
                      id="decision-issuer"
                      value={issuerName}
                      onChange={(e) => setIssuerName(e.target.value)}
                      maxLength={120}
                      placeholder={meta.issuerPlaceholder}
                    />
                  </div>
                )}
                <div>
                  <FieldLabel htmlFor="decision-notes">
                    Reviewer Notes (Required to request changes or reject)
                  </FieldLabel>
                  <textarea
                    id="decision-notes"
                    rows={3}
                    maxLength={500}
                    value={reviewerNotes}
                    onChange={(e) => setReviewerNotes(e.target.value)}
                    placeholder="Optional verification note, or reason for requesting a re-upload..."
                    className="w-full rounded-lg border border-white/15 bg-slate-950/65 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                {review.referenceNumber && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{meta.referenceLabel}</span>
                    <span className="font-mono-tabular text-slate-200">{review.referenceNumber}</span>
                  </div>
                )}
                {meta.supportsIssuer && review.issuerName && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{meta.issuerLabel}</span>
                    <span className="text-slate-200">{review.issuerName}</span>
                  </div>
                )}
                {review.reviewedByEmail && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Reviewed By</span>
                    <span className="text-slate-200 truncate">{review.reviewedByEmail}</span>
                  </div>
                )}
                {review.reviewedAt && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Reviewed At</span>
                    <span className="font-mono-tabular text-slate-200">
                      {new Date(review.reviewedAt).toLocaleString()}
                    </span>
                  </div>
                )}
                {review.reviewerNotes && (
                  <div className="pt-1">
                    <div className="text-slate-400">Reviewer Notes</div>
                    <p className="text-slate-200 mt-0.5">{review.reviewerNotes}</p>
                  </div>
                )}
                {isPending && !canApprove && (
                  <p className="text-slate-400 pt-2">
                    Awaiting approval from a Fleet Manager, Maintenance Officer, or Organization Owner.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-white/10">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {editable && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={decisionMutation.isPending}
                onClick={() => decisionMutation.mutate('CHANGES_REQUESTED')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Request Changes</span>
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={decisionMutation.isPending}
                onClick={() => decisionMutation.mutate('REJECTED')}
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Reject</span>
              </Button>
              <Button
                type="button"
                variant="emerald"
                disabled={decisionMutation.isPending || !approvedExpiryDate}
                onClick={() => decisionMutation.mutate('APPROVED')}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Approve &amp; Update Date</span>
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
