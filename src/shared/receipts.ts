import { formatMoney } from './rbac.ts';

export type ReceiptDocumentType =
  | 'TRIP_VOUCHER'
  | 'MAINTENANCE_JOB_CARD'
  | 'FUEL_SLIP'
  | 'EXPENSE_VOUCHER'
  | 'INSPECTION_CERTIFICATE'
  | 'BILLING_RECEIPT';

export interface ReceiptMetaField {
  label: string;
  value: string;
  mono?: boolean;
}

export interface ReceiptLineItem {
  label: string;
  detail?: string;
  quantityOrUnit?: string;
  amountDisplay?: string;
  numericAmount?: number;
}

export interface ReceiptDocument {
  documentType: ReceiptDocumentType;
  documentTitle: string;
  receiptNumber: string;
  verificationCode: string;
  issuedAt: string;
  status: string;
  organizationName: string;
  currency: string;
  summaryHeadline: string;
  metaFields: ReceiptMetaField[];
  lineItems: ReceiptLineItem[];
  totalLabel: string;
  totalDisplay: string;
  notes?: string | null;
  leftSignatureLabel: string;
  leftSignatureName: string;
  rightSignatureLabel: string;
  rightSignatureName: string;
  fileName: string;
}

function formatDateTime(value?: string | Date | null): string {
  if (!value) return new Date().toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' });
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' });
}

function shortRef(id: unknown, fallback = '000000'): string {
  const raw = String(id || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!raw) return fallback;
  return raw.slice(0, 6);
}

export function buildVerificationCode(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return `FC-${unsigned.toString(36).toUpperCase().padStart(6, '0').slice(0, 6)}`;
}

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'Receipt';
}

export function buildTripReceipt(params: {
  trip: any;
  vehicle?: any;
  driver?: any;
  fuelTransactions?: any[];
  expenses?: any[];
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { trip, vehicle, driver, fuelTransactions = [], expenses = [], organizationName, currency = 'KES' } = params;
  const tripCode = trip?.tripCode || `TRP-${shortRef(trip?.id)}`;
  const receiptNumber = `RCP-${tripCode}`;
  const vehicleLabel = vehicle
    ? `${vehicle.registrationNumber} · ${vehicle.make || ''} ${vehicle.model || ''}`.trim()
    : trip?.vehicleReg
      ? `${trip.vehicleReg}${trip.vehicleName ? ` · ${trip.vehicleName}` : ''}`
      : 'Unassigned';
  const driverName = driver?.fullName || trip?.driverName || 'Pending Driver';

  const lineItems: ReceiptLineItem[] = [
    {
      label: 'Authorized Route & Dispatch',
      detail: `${trip?.departureLocation || 'Origin'} -> ${trip?.destination || 'Destination'}`,
      quantityOrUnit: trip?.distanceTravelledKm > 0 ? `${Number(trip.distanceTravelledKm).toLocaleString()} km` : 'Scheduled',
      amountDisplay: trip?.cargoOrPassengers || 'Standard Dispatch',
    },
  ];

  let totalCost = 0;
  for (const f of fuelTransactions) {
    const amt = Number(f.totalAmount || 0);
    totalCost += amt;
    lineItems.push({
      label: `Fuel · ${f.station || 'Fuel Station'}`,
      detail: `${f.fuelType || 'Diesel'} · Odo ${Number(f.odometerKm || 0).toLocaleString()} km`,
      quantityOrUnit: `${Number(f.litres || 0).toFixed(1)} L`,
      amountDisplay: formatMoney(amt, currency),
      numericAmount: amt,
    });
  }

  for (const e of expenses) {
    const amt = Number(e.amount || 0);
    totalCost += amt;
    lineItems.push({
      label: `${e.category || 'Expense'}`,
      detail: e.description || 'Trip operational expense',
      quantityOrUnit: e.expenseDate || '—',
      amountDisplay: formatMoney(amt, e.currency || currency),
      numericAmount: amt,
    });
  }

  const startOdo = trip?.startOdometerKm != null ? `${Number(trip.startOdometerKm).toLocaleString()} km` : '—';
  const endOdo = trip?.endOdometerKm != null ? `${Number(trip.endOdometerKm).toLocaleString()} km` : '—';

  return {
    documentType: 'TRIP_VOUCHER',
    documentTitle: 'Trip Dispatch & Completion Voucher',
    receiptNumber,
    verificationCode: buildVerificationCode(`${trip?.id || tripCode}|${receiptNumber}|${totalCost}`),
    issuedAt: formatDateTime(trip?.actualArrival || trip?.actualDeparture || trip?.createdAt),
    status: String(trip?.status || 'REQUESTED').replace(/_/g, ' '),
    organizationName,
    currency,
    summaryHeadline: `${trip?.departureLocation || 'Origin'} to ${trip?.destination || 'Destination'}`,
    metaFields: [
      { label: 'Trip Code', value: tripCode, mono: true },
      { label: 'Vehicle', value: vehicleLabel, mono: true },
      { label: 'Assigned Driver', value: driverName },
      { label: 'Odometer Range', value: `${startOdo} -> ${endOdo}`, mono: true },
      { label: 'Planned Window', value: `${formatDateTime(trip?.plannedDeparture)} -> ${formatDateTime(trip?.plannedArrival)}` },
      { label: 'Cargo / Manifest', value: trip?.cargoOrPassengers || 'General Logistics' },
    ],
    lineItems,
    totalLabel: totalCost > 0 ? 'Logged Trip Fuel & Expenses' : 'Logged Distance',
    totalDisplay:
      totalCost > 0
        ? formatMoney(totalCost, currency)
        : trip?.distanceTravelledKm > 0
          ? `${Number(trip.distanceTravelledKm).toLocaleString()} km`
          : String(trip?.status || 'Pending'),
    notes: trip?.completionNotes || trip?.rejectionReason || trip?.purpose || null,
    leftSignatureLabel: 'Driver Sign-Off',
    leftSignatureName: driverName,
    rightSignatureLabel: 'Dispatch Supervisor',
    rightSignatureName: 'Fleet Control Officer',
    fileName: `FleetCore-${sanitizeFileSegment(receiptNumber)}.pdf`,
  };
}

export function buildMaintenanceReceipt(params: {
  record: any;
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { record, organizationName, currency = 'KES' } = params;
  const ref = record?.invoiceRef || `MNT-${shortRef(record?.id)}`;
  const labour = Number(record?.labourCost || 0);
  const parts = Number(record?.partsCost || 0);
  const total = Number(record?.totalCost ?? labour + parts);

  return {
    documentType: 'MAINTENANCE_JOB_CARD',
    documentTitle: 'Workshop Maintenance Job Card',
    receiptNumber: ref,
    verificationCode: buildVerificationCode(`${record?.id || ref}|${total}|${record?.odometerAtServiceKm || 0}`),
    issuedAt: formatDateTime(record?.completedAt || record?.scheduledDate || record?.createdAt),
    status: String(record?.status || 'IN_PROGRESS').replace(/_/g, ' '),
    organizationName,
    currency,
    summaryHeadline: `${record?.vehicleReg || 'Vehicle'} · ${record?.title || 'Workshop Service'}`,
    metaFields: [
      { label: 'Work Order Ref', value: ref, mono: true },
      { label: 'Vehicle', value: `${record?.vehicleReg || '—'}${record?.vehicleModel ? ` · ${record.vehicleModel}` : ''}`, mono: true },
      { label: 'Garage / Workshop', value: record?.garageName || 'Authorized Workshop' },
      { label: 'Lead Mechanic', value: record?.mechanicName || 'Workshop Technician' },
      { label: 'Service Odometer', value: record?.odometerAtServiceKm != null ? `${Number(record.odometerAtServiceKm).toLocaleString()} km` : '—', mono: true },
      { label: 'Workshop Downtime', value: `${Number(record?.downtimeHours || 0)} hours`, mono: true },
    ],
    lineItems: [
      {
        label: 'Workshop Labour & Diagnostics',
        detail: `${record?.maintenanceType || 'PREVENTIVE'} · ${record?.title || 'Service'}`,
        quantityOrUnit: `${Number(record?.downtimeHours || 0)} hrs`,
        amountDisplay: formatMoney(labour, currency),
        numericAmount: labour,
      },
      {
        label: 'Replacement Parts & Consumables',
        detail: record?.description || 'OEM / Approved workshop spares',
        quantityOrUnit: '1 Lot',
        amountDisplay: formatMoney(parts, currency),
        numericAmount: parts,
      },
    ],
    totalLabel: 'Total Workshop Cost',
    totalDisplay: formatMoney(total, currency),
    notes: record?.description || null,
    leftSignatureLabel: 'Workshop Mechanic',
    leftSignatureName: record?.mechanicName || record?.garageName || 'Technician',
    rightSignatureLabel: 'Maintenance Clearance',
    rightSignatureName: 'Fleet Operations',
    fileName: `FleetCore-${sanitizeFileSegment(ref)}.pdf`,
  };
}

export function buildFuelReceipt(params: {
  tx: any;
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { tx, organizationName, currency = 'KES' } = params;
  const receiptNumber = `FUL-${shortRef(tx?.id)}`;
  const litres = Number(tx?.litres || 0);
  const unitPrice = Number(tx?.unitPrice || 0);
  const total = Number(tx?.totalAmount ?? litres * unitPrice);

  return {
    documentType: 'FUEL_SLIP',
    documentTitle: 'Official Fuel Purchase Receipt',
    receiptNumber,
    verificationCode: buildVerificationCode(`${tx?.id || receiptNumber}|${tx?.odometerKm || 0}|${total}`),
    issuedAt: formatDateTime(tx?.purchasedAt || tx?.createdAt),
    status: String(tx?.status || 'PENDING').replace(/_/g, ' '),
    organizationName,
    currency,
    summaryHeadline: `${tx?.vehicleReg || 'Vehicle'} · ${tx?.station || 'Fuel Station'}`,
    metaFields: [
      { label: 'Fuel Slip #', value: receiptNumber, mono: true },
      { label: 'Vehicle', value: tx?.vehicleReg || '—', mono: true },
      { label: 'Driver', value: tx?.driverName || 'Unlinked Driver' },
      { label: 'Linked Trip', value: tx?.tripCode || 'General Fleet Fill', mono: true },
      { label: 'Odometer Reading', value: `${Number(tx?.odometerKm || 0).toLocaleString()} km`, mono: true },
      {
        label: 'Calculated Economy',
        value: tx?.calculatedEfficiencyKmPerL ? `${tx.calculatedEfficiencyKmPerL} km/L` : 'Baseline Fill',
        mono: true,
      },
    ],
    lineItems: [
      {
        label: `${tx?.fuelType || 'Diesel'} Fuel Pump Purchase`,
        detail: `${tx?.station || 'Fuel Station'} @ ${formatMoney(unitPrice, currency)}/L`,
        quantityOrUnit: `${litres.toFixed(2)} L`,
        amountDisplay: formatMoney(total, currency),
        numericAmount: total,
      },
    ],
    totalLabel: 'Total Fuel Amount',
    totalDisplay: formatMoney(total, currency),
    notes:
      [
        tx?.isAnomaly && tx?.anomalyReason ? `Anomaly Notice: ${tx.anomalyReason}` : null,
        tx?.reviewNotes ? `Review Note: ${tx.reviewNotes}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || null,
    leftSignatureLabel: 'Driver Sign-Off',
    leftSignatureName: tx?.driverName || 'Driver',
    rightSignatureLabel: 'Finance / Fuel Approver',
    rightSignatureName: 'Fleet Finance Desk',
    fileName: `FleetCore-${sanitizeFileSegment(receiptNumber)}.pdf`,
  };
}

export function buildExpenseReceipt(params: {
  expense: any;
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { expense, organizationName, currency = 'KES' } = params;
  const curr = expense?.currency || currency;
  const receiptNumber = `EXP-${shortRef(expense?.id)}`;
  const amount = Number(expense?.amount || 0);

  return {
    documentType: 'EXPENSE_VOUCHER',
    documentTitle: 'Operational Expense Voucher',
    receiptNumber,
    verificationCode: buildVerificationCode(`${expense?.id || receiptNumber}|${amount}|${expense?.expenseDate || ''}`),
    issuedAt: formatDateTime(expense?.expenseDate || expense?.createdAt),
    status: String(expense?.status || 'PENDING').replace(/_/g, ' '),
    organizationName,
    currency: curr,
    summaryHeadline: `${expense?.category || 'Expense'} · ${expense?.vehicleReg || 'General Operations'}`,
    metaFields: [
      { label: 'Voucher #', value: receiptNumber, mono: true },
      { label: 'Expense Category', value: expense?.category || 'Operational' },
      { label: 'Vehicle', value: expense?.vehicleReg || 'General Fleet', mono: true },
      { label: 'Driver', value: expense?.driverName || 'Unlinked' },
      { label: 'Linked Trip', value: expense?.tripCode || 'None', mono: true },
      { label: 'Expense Date', value: expense?.expenseDate || formatDateTime(expense?.createdAt), mono: true },
    ],
    lineItems: [
      {
        label: expense?.category || 'Operational Expense',
        detail: expense?.description || 'Fleet operational charge',
        quantityOrUnit: '1 Item',
        amountDisplay: formatMoney(amount, curr),
        numericAmount: amount,
      },
    ],
    totalLabel: 'Voucher Total',
    totalDisplay: formatMoney(amount, curr),
    notes: expense?.rejectionReason ? `Rejection Reason: ${expense.rejectionReason}` : null,
    leftSignatureLabel: 'Submitted By',
    leftSignatureName: expense?.driverName || 'Operations Staff',
    rightSignatureLabel: 'Finance Approval',
    rightSignatureName: 'Finance Officer',
    fileName: `FleetCore-${sanitizeFileSegment(receiptNumber)}.pdf`,
  };
}

export function buildInspectionReceipt(params: {
  inspection: any;
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { inspection, organizationName, currency = 'KES' } = params;
  const receiptNumber = `INS-${shortRef(inspection?.id)}`;
  const rawItems: any[] = Array.isArray(inspection?.items) ? inspection.items : [];

  const lineItems: ReceiptLineItem[] =
    rawItems.length > 0
      ? rawItems.map((item) => ({
          label: item.label || item.key || 'Inspection Point',
          detail: `${item.category || 'Safety'}${item.critical ? ' · Critical Safety Item' : ''}${item.notes ? ` · ${item.notes}` : ''}`,
          quantityOrUnit: item.critical ? 'Critical' : 'Standard',
          amountDisplay: String(item.status || 'PASS'),
        }))
      : [
          {
            label: `${String(inspection?.inspectionType || 'PRE_TRIP').replace(/_/g, ' ')} Safety Checklist`,
            detail: inspection?.damageNotes || 'Digital vehicle roadworthiness verification',
            quantityOrUnit: `${Number(inspection?.odometerKm || 0).toLocaleString()} km`,
            amountDisplay: String(inspection?.overallResult || 'PASS'),
          },
        ];

  return {
    documentType: 'INSPECTION_CERTIFICATE',
    documentTitle: 'Roadworthiness Inspection Certificate',
    receiptNumber,
    verificationCode: buildVerificationCode(`${inspection?.id || receiptNumber}|${inspection?.odometerKm || 0}|${inspection?.overallResult || ''}`),
    issuedAt: formatDateTime(inspection?.inspectedAt || inspection?.createdAt),
    status: `${String(inspection?.overallResult || 'PASS')} · ${String(inspection?.approvalStatus || 'CLEARED')}`,
    organizationName,
    currency,
    summaryHeadline: `${inspection?.vehicleReg || 'Vehicle'} · ${String(inspection?.inspectionType || 'PRE_TRIP').replace(/_/g, ' ')} Check`,
    metaFields: [
      { label: 'Certificate #', value: receiptNumber, mono: true },
      { label: 'Vehicle', value: `${inspection?.vehicleReg || '—'}${inspection?.vehicleModel ? ` · ${inspection.vehicleModel}` : ''}`, mono: true },
      { label: 'Inspector / Driver', value: inspection?.driverName || 'Fleet Inspector' },
      { label: 'Inspection Type', value: String(inspection?.inspectionType || 'PRE_TRIP').replace(/_/g, ' ') },
      { label: 'Odometer Reading', value: `${Number(inspection?.odometerKm || 0).toLocaleString()} km`, mono: true },
      { label: 'Critical Defects', value: inspection?.hasCriticalFailure ? 'Yes — Dispatch Blocked' : 'None Reported' },
    ],
    lineItems,
    totalLabel: 'Roadworthiness Verdict',
    totalDisplay: inspection?.hasCriticalFailure ? 'OUT OF SERVICE (FLAGGED)' : 'CLEARED FOR DISPATCH',
    notes: inspection?.damageNotes || 'All safety checklist items verified.',
    leftSignatureLabel: 'Inspecting Driver / Officer',
    leftSignatureName: inspection?.driverName || 'Inspector',
    rightSignatureLabel: 'Safety & Fleet Clearance',
    rightSignatureName: 'Fleet Compliance',
    fileName: `FleetCore-${sanitizeFileSegment(receiptNumber)}.pdf`,
  };
}

export function buildInvoiceReceipt(params: {
  invoice: any;
  organizationName: string;
  currency?: string;
}): ReceiptDocument {
  const { invoice, organizationName, currency = 'KES' } = params;
  const curr = invoice?.currency || currency;
  const receiptNumber = invoice?.invoiceNumber || `INV-${shortRef(invoice?.id)}`;
  const amount = Number(invoice?.amountKes || 0);
  const mpesaReceipt = invoice?.latestMpesaReceipt || invoice?.providerRef || 'Pending M-Pesa Confirmation';
  const txList: any[] = Array.isArray(invoice?.transactions) ? invoice.transactions : [];

  const lineItems: ReceiptLineItem[] = [
    {
      label: 'FleetCore SaaS Subscription Billing',
      detail: invoice?.notes || `Subscription invoice ${receiptNumber}`,
      quantityOrUnit: '1 Cycle',
      amountDisplay: formatMoney(amount, curr),
      numericAmount: amount,
    },
    ...txList.slice(0, 3).map((tx) => ({
      label: `M-Pesa STK Attempt (${tx.phoneNumber || '254...'})`,
      detail: tx.resultDesc || tx.checkoutRequestId || 'Safaricom Daraja STK Push',
      quantityOrUnit: tx.mpesaReceiptNumber || tx.status,
      amountDisplay: formatMoney(Number(tx.amountKes ?? amount), curr),
    })),
  ];

  return {
    documentType: 'BILLING_RECEIPT',
    documentTitle: 'Subscription Invoice & M-Pesa Receipt',
    receiptNumber,
    verificationCode: buildVerificationCode(`${invoice?.id || receiptNumber}|${mpesaReceipt}|${amount}`),
    issuedAt: formatDateTime(invoice?.paidAt || invoice?.issuedAt),
    status: String(invoice?.status || 'PENDING').replace(/_/g, ' '),
    organizationName,
    currency: curr,
    summaryHeadline: `${receiptNumber} · M-Pesa Ref: ${mpesaReceipt}`,
    metaFields: [
      { label: 'Invoice #', value: receiptNumber, mono: true },
      { label: 'M-Pesa Receipt', value: mpesaReceipt, mono: true },
      { label: 'Payment Provider', value: invoice?.provider || 'MPESA_DARAJA' },
      { label: 'Billing Account', value: organizationName },
      { label: 'Issued Date', value: formatDateTime(invoice?.issuedAt), mono: true },
      { label: 'Settlement Date', value: invoice?.paidAt ? formatDateTime(invoice.paidAt) : 'Awaiting Payment', mono: true },
    ],
    lineItems,
    totalLabel: invoice?.status === 'PAID' ? 'Total Paid (KES)' : 'Total Amount Due',
    totalDisplay: formatMoney(amount, curr),
    notes: invoice?.lastError || invoice?.notes || null,
    leftSignatureLabel: 'Account Administrator',
    leftSignatureName: organizationName,
    rightSignatureLabel: 'Verified Payment Ref',
    rightSignatureName: mpesaReceipt,
    fileName: `FleetCore-${sanitizeFileSegment(receiptNumber)}.pdf`,
  };
}

export function formatReceiptShareText(doc: ReceiptDocument): string {
  const lines: string[] = [
    `${doc.organizationName} — ${doc.documentTitle}`,
    `Receipt #: ${doc.receiptNumber} (${doc.status})`,
    `Issued: ${doc.issuedAt}`,
    ...doc.metaFields.slice(0, 5).map((f) => `${f.label}: ${f.value}`),
    `${doc.totalLabel}: ${doc.totalDisplay}`,
    `Verification Code: ${doc.verificationCode}`,
  ];
  if (doc.notes) {
    lines.push(`Notes: ${doc.notes}`);
  }
  return lines.join('\n');
}

export function buildWhatsAppShareUrl(doc: ReceiptDocument): string {
  return `https://wa.me/?text=${encodeURIComponent(formatReceiptShareText(doc))}`;
}
