export const DOCUMENT_ENTITY_TYPES = [
  'VEHICLE',
  'DRIVER',
  'MAINTENANCE',
  'EXPENSE',
  'INSURANCE',
  'ORGANIZATION',
] as const;

export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/csv',
  'application/vnd.ms-excel',
  'text/plain',
] as const;

export type DocumentExpiryStatus = 'NONE' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';

export interface DocumentExpiryEvaluation {
  status: DocumentExpiryStatus;
  daysRemaining: number | null;
  label: string;
}

const EXPIRING_SOON_DAYS = 30;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDateString(value: string | null | undefined): boolean {
  if (!value || !ISO_DATE_RE.test(value.trim())) return false;
  const [y, m, d] = value.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function normalizeDocumentMime(mimeType: string | null | undefined): string {
  if (!mimeType) return 'application/octet-stream';
  return mimeType.split(';')[0].trim().toLowerCase();
}

export function isSafeDocumentMime(mimeType: string | null | undefined): boolean {
  const normalized = normalizeDocumentMime(mimeType);
  return (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalized);
}

export function isPreviewableDocumentMime(mimeType: string | null | undefined): boolean {
  const normalized = normalizeDocumentMime(mimeType);
  return (
    normalized === 'application/pdf' ||
    normalized === 'image/png' ||
    normalized === 'image/jpeg' ||
    normalized === 'image/webp' ||
    normalized === 'text/csv' ||
    normalized === 'application/vnd.ms-excel' ||
    normalized === 'text/plain'
  );
}

export function evaluateDocumentExpiry(
  expiryDate: string | null | undefined,
  now: Date = new Date(),
  warningWindowDays: number = EXPIRING_SOON_DAYS,
): DocumentExpiryEvaluation {
  if (!expiryDate || !isIsoDateString(expiryDate)) {
    return { status: 'NONE', daysRemaining: null, label: 'No Expiry' };
  }

  const [y, m, d] = expiryDate.trim().split('-').map(Number);
  const expiryUtc = Date.UTC(y, m - 1, d);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysRemaining = Math.round((expiryUtc - todayUtc) / 86_400_000);

  if (daysRemaining < 0) {
    return {
      status: 'EXPIRED',
      daysRemaining,
      label: daysRemaining === -1 ? 'Expired 1d ago' : `Expired ${Math.abs(daysRemaining)}d ago`,
    };
  }
  if (daysRemaining === 0) {
    return { status: 'EXPIRED', daysRemaining: 0, label: 'Expires today' };
  }
  if (daysRemaining <= warningWindowDays) {
    return {
      status: 'EXPIRING_SOON',
      daysRemaining,
      label: daysRemaining === 1 ? 'Expiring in 1d' : `Expiring in ${daysRemaining}d`,
    };
  }
  return {
    status: 'VALID',
    daysRemaining,
    label: `Valid (${expiryDate})`,
  };
}

export interface CsvPreviewData {
  headers: string[];
  rows: string[][];
  truncated: boolean;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseCsvPreview(text: string, maxRows = 100): CsvPreviewData {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { headers: [], rows: [], truncated: false };
  }
  const headers = parseCsvLine(lines[0]);
  const dataLines = lines.slice(1);
  const truncated = dataLines.length > maxRows;
  const rows = dataLines.slice(0, maxRows).map(parseCsvLine);
  return { headers, rows, truncated };
}
