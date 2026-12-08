import React, { useEffect, useRef, useState } from 'react';
import { Download, Eye, FileText, Paperclip, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../context/AuthContext.tsx';
import { Button, FieldLabel, Modal } from './ui/primitives.tsx';

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_BYTES = 2 * 1024 * 1024;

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

export function ReceiptAttachmentInput({
  entityType,
  receiptUrl,
  onChange,
  label = 'Receipt Slip / Attachment (Optional · JPG, PNG, WEBP, PDF max 2 MB)',
}: {
  entityType: 'FUEL' | 'EXPENSE';
  receiptUrl: string | null;
  onChange: (nextUrl: string | null) => void;
  label?: string;
}) {
  const { apiFetch } = useAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadedMeta, setUploadedMeta] = useState<{ fileName: string; fileSizeBytes: number } | null>(null);

  useEffect(() => {
    if (!receiptUrl) {
      setUploadedMeta(null);
    }
  }, [receiptUrl]);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!ALLOWED_TYPES.has(file.type)) {
      toast.error('Unsupported file type. Upload a JPG, PNG, WEBP image or PDF document.');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('File exceeds the 2 MB upload limit.');
      return;
    }

    setUploading(true);
    try {
      const dataBase64 = await readFileAsBase64(file);
      const res = await apiFetch<{
        receiptUrl: string;
        document: { fileName: string; fileSizeBytes: number };
      }>('/receipts/upload', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          fileName: file.name,
          mimeType: file.type,
          dataBase64,
        }),
      });
      setUploadedMeta(res.document);
      onChange(res.receiptUrl);
      toast.success(`Attached ${res.document.fileName}`);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to upload receipt attachment');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <FieldLabel>{label}</FieldLabel>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={handleFileSelected}
        className="hidden"
      />

      {receiptUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/30 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate text-emerald-200 font-medium">
              {uploadedMeta
                ? `${uploadedMeta.fileName} (${Math.max(1, Math.round(uploadedMeta.fileSizeBytes / 1024))} KB)`
                : 'Receipt attachment uploaded'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <ReceiptAttachmentViewer receiptUrl={receiptUrl} label="Preview" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setUploadedMeta(null);
                onChange(null);
              }}
              aria-label="Remove attachment"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading...' : 'Attach Image or PDF'}</span>
          </Button>
          <span className="text-[11px] text-slate-400">Stored in tenant document vault</span>
        </div>
      )}
    </div>
  );
}

export function ReceiptAttachmentViewer({
  receiptUrl,
  label = 'Attachment',
}: {
  receiptUrl?: string | null;
  label?: string;
}) {
  const { token, activeOrg } = useAuth();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('');
  const [fileName, setFileName] = useState<string>('receipt-attachment');

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

  if (!receiptUrl) return null;

  const isInternalDoc = receiptUrl.startsWith('/api/v1/documents/');

  const loadAttachment = async () => {
    setOpen(true);
    if (!isInternalDoc) return;
    if (blobUrl) return;

    setLoading(true);
    setError(null);
    try {
      const headers = new Headers();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (activeOrg?.id) headers.set('x-organization-id', activeOrg.id);
      const res = await fetch(receiptUrl, { headers });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Unable to load attachment (${res.status})`);
      }
      const cd = res.headers.get('content-disposition') || '';
      const nameMatch = /filename="([^"]+)"/i.exec(cd);
      if (nameMatch?.[1]) setFileName(nameMatch[1]);
      const contentType = res.headers.get('content-type') || 'application/octet-stream';
      setMimeType(contentType);
      const blob = await res.blob();
      setBlobUrl(URL.createObjectURL(blob));
    } catch (err: any) {
      setError(err?.message || 'Unable to load attachment preview');
    } finally {
      setLoading(false);
    }
  };

  if (!isInternalDoc) {
    return (
      <a
        href={receiptUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-sky-300 hover:text-sky-200 hover:bg-white/[0.06] whitespace-nowrap"
      >
        <Paperclip className="w-3.5 h-3.5" />
        <span>{label}</span>
      </a>
    );
  }

  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={loadAttachment}>
        <Eye className="w-3.5 h-3.5 text-sky-300" />
        <span className="text-sky-300">{label}</span>
      </Button>

      <Modal
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen && blobUrl) {
            URL.revokeObjectURL(blobUrl);
            setBlobUrl(null);
          }
        }}
        title={`Attached Receipt · ${fileName}`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          {loading && (
            <div className="h-56 rounded-xl bg-white/[0.05] animate-pulse flex items-center justify-center text-xs text-slate-300">
              Loading secure attachment...
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 p-3 text-xs text-rose-300">
              {error}
            </div>
          )}
          {!loading && !error && blobUrl && (
            <div className="space-y-3">
              {mimeType.startsWith('image/') ? (
                <div className="rounded-xl overflow-hidden border border-white/15 bg-slate-950 flex items-center justify-center max-h-[60vh]">
                  <img
                    src={blobUrl}
                    alt={fileName}
                    className="max-h-[60vh] w-auto object-contain"
                  />
                </div>
              ) : (
                <iframe
                  title={fileName}
                  src={blobUrl}
                  className="w-full h-[60vh] rounded-xl border border-white/15 bg-white"
                />
              )}
              <div className="flex justify-end gap-2">
                <a
                  href={blobUrl}
                  download={fileName}
                  className="inline-flex items-center gap-2 rounded-lg font-medium h-9 px-3.5 text-xs bg-gradient-to-r from-[#006B3F] to-[#059669] text-white hover:brightness-110"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download File</span>
                </a>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
