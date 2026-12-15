import { jsPDF } from 'jspdf';
import { formatReceiptShareText, type ReceiptDocument } from '../shared/receipts.ts';
import { FLEETCORE_EMBLEM_LIGHT_SRC } from '../components/FleetCoreLogo.tsx';

let cachedReceiptEmblemPromise: Promise<string | null> | null = null;

export function loadReceiptEmblemDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedReceiptEmblemPromise) {
    return cachedReceiptEmblemPromise;
  }

  cachedReceiptEmblemPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const size = 192;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);
        // Subtle 1.24x zoom so the centered shield fills the PDF badge crisp and clean
        const zoom = 1.24;
        const drawSize = size * zoom;
        const offset = (size - drawSize) / 2;
        ctx.drawImage(img, offset, offset, drawSize, drawSize);
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = FLEETCORE_EMBLEM_LIGHT_SRC;
  });

  return cachedReceiptEmblemPromise;
}

export function drawVectorShieldFallback(pdf: jsPDF, x: number, y: number, size: number) {
  pdf.setFillColor(5, 9, 18);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(x, y, size, size, 1.8, 1.8, 'FD');

  // Mini Kenyan tricolor pulse inside the PDF fallback mark
  const midY = y + size / 2;
  pdf.setDrawColor(0, 107, 63);
  pdf.setLineWidth(0.65);
  pdf.line(x + 2, midY, x + size * 0.38, midY);
  pdf.line(x + size * 0.38, midY, x + size * 0.48, midY - 2.4);
  pdf.line(x + size * 0.48, midY - 2.4, x + size * 0.56, midY + 2.2);

  pdf.setDrawColor(187, 25, 36);
  pdf.line(x + size * 0.56, midY + 2.2, x + size * 0.68, midY - 1.5);
  pdf.line(x + size * 0.68, midY - 1.5, x + size * 0.76, midY);
  pdf.line(x + size * 0.76, midY, x + size - 2, midY);
}

function buildJsPdfDocument(doc: ReceiptDocument, emblemDataUrl: string | null): jsPDF {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 12;

  // Maasai Kenyan tricolor top stripe
  const stripeSegments = [
    { w: 58, color: [0, 107, 63] as const },
    { w: 6, color: [248, 250, 252] as const },
    { w: 58, color: [187, 25, 36] as const },
    { w: 6, color: [245, 158, 11] as const },
    { w: 52, color: [11, 21, 38] as const },
  ];
  let sx = margin;
  for (const seg of stripeSegments) {
    pdf.setFillColor(seg.color[0], seg.color[1], seg.color[2]);
    pdf.rect(sx, y, seg.w, 1.8, 'F');
    sx += seg.w;
  }
  y += 7;

  // FleetCore Light Shield Emblem + Company Header & Receipt Number
  const emblemSize = 14.5;
  if (emblemDataUrl) {
    pdf.addImage(emblemDataUrl, 'JPEG', margin, y - 1, emblemSize, emblemSize);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(margin, y - 1, emblemSize, emblemSize, 1.5, 1.5, 'S');
  } else {
    drawVectorShieldFallback(pdf, margin, y - 1, emblemSize);
  }

  const textX = margin + emblemSize + 4;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(0, 107, 63);
  pdf.text('FLEETCORE OFFICIAL RECORD', textX, y + 1.5);

  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.text(doc.organizationName, textX, y + 6.8);

  pdf.setFontSize(11);
  pdf.setTextColor(0, 107, 63);
  pdf.text(doc.receiptNumber, pageWidth - margin, y + 3.5, { align: 'right' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(doc.documentTitle, textX, y + 11.5);
  pdf.text(`Status: ${doc.status}`, pageWidth - margin, y + 8.5, { align: 'right' });

  pdf.setFontSize(8.5);
  pdf.text(`Issued: ${doc.issuedAt}`, textX, y + 15.8);
  pdf.text(`Verification: ${doc.verificationCode}`, pageWidth - margin, y + 13.2, { align: 'right' });

  y += 19.5;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.35);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 7;

  // Summary Headline Box
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.roundedRect(margin, y - 4, contentWidth, 10.5, 1.5, 1.5, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  const headlineLines = pdf.splitTextToSize(doc.summaryHeadline, contentWidth - 8);
  pdf.text(headlineLines[0] || doc.summaryHeadline, margin + 4, y + 2.5);
  y += 12;

  // 2-Column Metadata Grid
  const colWidth = (contentWidth - 8) / 2;
  for (let i = 0; i < doc.metaFields.length; i += 2) {
    const left = doc.metaFields[i];
    const right = doc.metaFields[i + 1];

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(left.label.toUpperCase(), margin, y);
    if (right) {
      pdf.text(right.label.toUpperCase(), margin + colWidth + 8, y);
    }

    y += 4;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    const leftVal = pdf.splitTextToSize(left.value || '—', colWidth);
    pdf.text(leftVal[0] || '—', margin, y);
    if (right) {
      const rightVal = pdf.splitTextToSize(right.value || '—', colWidth);
      pdf.text(rightVal[0] || '—', margin + colWidth + 8, y);
    }
    y += 7.5;
  }

  y += 2;
  // Line Items Table Header
  pdf.setFillColor(15, 23, 42);
  pdf.rect(margin, y, contentWidth, 8, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(255, 255, 255);
  pdf.text('ITEM / DESCRIPTION', margin + 3, y + 5.3);
  pdf.text('QTY / UNIT', margin + 108, y + 5.3);
  pdf.text('AMOUNT / RESULT', pageWidth - margin - 3, y + 5.3, { align: 'right' });
  y += 12;

  // Line Items Rows
  for (const item of doc.lineItems) {
    if (y > 240) {
      pdf.addPage();
      y = 20;
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    const labelLines = pdf.splitTextToSize(item.label, 98);
    pdf.text(labelLines[0] || item.label, margin + 3, y);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(String(item.quantityOrUnit || '—').slice(0, 22), margin + 108, y);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(String(item.amountDisplay || '—'), pageWidth - margin - 3, y, { align: 'right' });

    if (item.detail) {
      y += 4.3;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      const detailLines = pdf.splitTextToSize(item.detail, 98);
      pdf.text(detailLines.slice(0, 2), margin + 3, y);
      y += detailLines.slice(0, 2).length * 3.8;
    } else {
      y += 4;
    }

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(margin, y + 1.5, pageWidth - margin, y + 1.5);
    y += 6;
  }

  // Total Summary Row
  y += 2;
  pdf.setFillColor(240, 253, 244);
  pdf.setDrawColor(167, 243, 208);
  pdf.roundedRect(margin, y - 4, contentWidth, 12, 1.5, 1.5, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(6, 78, 59);
  pdf.text(doc.totalLabel, margin + 4, y + 3.5);
  pdf.setFontSize(11.5);
  pdf.text(doc.totalDisplay, pageWidth - margin - 4, y + 3.5, { align: 'right' });
  y += 15;

  // Notes
  if (doc.notes) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text('NOTES / OBSERVATIONS', margin, y);
    y += 4.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(51, 65, 85);
    const noteLines = pdf.splitTextToSize(doc.notes, contentWidth);
    pdf.text(noteLines.slice(0, 3), margin, y);
    y += noteLines.slice(0, 3).length * 4.2 + 4;
  }

  // Sign-off Block near bottom
  const sigY = Math.max(y + 12, 248);
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.line(margin, sigY, margin + 76, sigY);
  pdf.line(pageWidth - margin - 76, sigY, pageWidth - margin, sigY);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(doc.leftSignatureName, margin, sigY + 4.5);
  pdf.text(doc.rightSignatureName, pageWidth - margin - 76, sigY + 4.5);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(doc.leftSignatureLabel, margin, sigY + 8.5);
  pdf.text(doc.rightSignatureLabel, pageWidth - margin - 76, sigY + 8.5);

  pdf.setFontSize(7.5);
  pdf.setTextColor(148, 163, 184);
  pdf.text(
    `Generated by FleetCore ERP · Verification ${doc.verificationCode}`,
    pageWidth / 2,
    286,
    { align: 'center' }
  );

  return pdf;
}

export async function generateReceiptPdfBlob(doc: ReceiptDocument): Promise<Blob> {
  const emblemDataUrl = await loadReceiptEmblemDataUrl();
  const pdf = buildJsPdfDocument(doc, emblemDataUrl);
  return pdf.output('blob');
}

export async function downloadReceiptPdf(doc: ReceiptDocument): Promise<void> {
  const emblemDataUrl = await loadReceiptEmblemDataUrl();
  const pdf = buildJsPdfDocument(doc, emblemDataUrl);
  pdf.save(doc.fileName);
}

export async function shareReceiptDocument(
  doc: ReceiptDocument
): Promise<{ method: 'web_share_file' | 'web_share_text' | 'clipboard'; message: string }> {
  const summary = formatReceiptShareText(doc);
  const title = `${doc.organizationName} · ${doc.receiptNumber}`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const blob = await generateReceiptPdfBlob(doc);
      const pdfFile = new File([blob], doc.fileName, { type: 'application/pdf' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({ title, text: summary, files: [pdfFile] });
        return { method: 'web_share_file', message: 'PDF receipt shared successfully.' };
      }
      await navigator.share({ title, text: summary });
      return { method: 'web_share_text', message: 'Receipt summary shared successfully.' };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      // Fall through cleanly to clipboard copy when iframe/desktop restricts Web Share
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(summary);
    return {
      method: 'clipboard',
      message: 'Receipt summary copied to clipboard — paste directly or use Download PDF.',
    };
  }

  return {
    method: 'clipboard',
    message: 'Use Download PDF or WhatsApp to share this receipt.',
  };
}
