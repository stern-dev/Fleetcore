import { jsPDF } from 'jspdf';
import { drawVectorShieldFallback, loadReceiptEmblemDataUrl } from './receiptPdf.ts';

export interface FleetReportPayload {
  type?: string;
  title: string;
  organizationName: string;
  generatedAt: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
}

function formatCellValue(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = String(value).trim();
  return text.length > 0 ? text : '—';
}

function computeColumnWidths(headers: string[], rows: FleetReportPayload['rows'], totalWidth: number): number[] {
  const sample = rows.slice(0, 40);
  const weights = headers.map((header, idx) => {
    let maxLen = header.length;
    for (const row of sample) {
      const len = Math.min(44, formatCellValue(row[idx]).length);
      if (len > maxLen) maxLen = len;
    }
    return Math.max(8, Math.min(36, maxLen));
  });
  const sum = weights.reduce((acc, w) => acc + w, 0) || 1;
  return weights.map((w) => (w / sum) * totalWidth);
}

function drawTricolorStripe(pdf: jsPDF, margin: number, y: number, contentWidth: number) {
  const stripeSegments = [
    { ratio: 0.32, color: [0, 107, 63] as const },
    { ratio: 0.035, color: [248, 250, 252] as const },
    { ratio: 0.32, color: [187, 25, 36] as const },
    { ratio: 0.035, color: [245, 158, 11] as const },
    { ratio: 0.29, color: [11, 21, 38] as const },
  ];
  let sx = margin;
  for (const seg of stripeSegments) {
    const w = contentWidth * seg.ratio;
    pdf.setFillColor(seg.color[0], seg.color[1], seg.color[2]);
    pdf.rect(sx, y, w, 1.8, 'F');
    sx += w;
  }
}

function drawTableHeader(
  pdf: jsPDF,
  headers: string[],
  colWidths: number[],
  margin: number,
  y: number,
  contentWidth: number,
): number {
  const headerHeight = 8;
  pdf.setFillColor(11, 21, 38);
  pdf.rect(margin, y, contentWidth, headerHeight, 'F');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(255, 255, 255);

  let x = margin;
  headers.forEach((header, idx) => {
    const w = colWidths[idx];
    const clipped = pdf.splitTextToSize(header.toUpperCase(), Math.max(6, w - 3));
    pdf.text(clipped[0] || header.toUpperCase(), x + 1.5, y + 5.2);
    x += w;
  });

  return y + headerHeight;
}

function buildReportPdfDocument(report: FleetReportPayload, emblemDataUrl: string | null): jsPDF {
  const isLandscape = report.headers.length >= 7;
  const pdf = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = isLandscape ? 297 : 210;
  const pageHeight = isLandscape ? 210 : 297;
  const margin = 13;
  const footerReserve = 12;
  const contentWidth = pageWidth - margin * 2;
  const colWidths = computeColumnWidths(report.headers, report.rows, contentWidth);

  const generatedLabel = (() => {
    const d = new Date(report.generatedAt);
    return Number.isNaN(d.getTime()) ? report.generatedAt : d.toLocaleString();
  })();

  let y = 11;
  drawTricolorStripe(pdf, margin, y, contentWidth);
  y += 6.5;

  // Brand emblem + org header
  const emblemSize = 13.5;
  if (emblemDataUrl) {
    pdf.addImage(emblemDataUrl, 'JPEG', margin, y - 0.5, emblemSize, emblemSize);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(margin, y - 0.5, emblemSize, emblemSize, 1.5, 1.5, 'S');
  } else {
    drawVectorShieldFallback(pdf, margin, y - 0.5, emblemSize);
  }

  const textX = margin + emblemSize + 4;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(0, 107, 63);
  pdf.text('FLEETCORE OFFICIAL EXPORT', textX, y + 2);

  pdf.setFontSize(13.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(report.organizationName || 'FleetCore Workspace', textX, y + 7.2);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(report.title || 'Fleet Report', textX, y + 12);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`${report.rows.length} ${report.rows.length === 1 ? 'record' : 'records'}`, pageWidth - margin, y + 4.2, {
    align: 'right',
  });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`Generated: ${generatedLabel}`, pageWidth - margin, y + 9, { align: 'right' });

  y += 16.5;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.35);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 5;

  y = drawTableHeader(pdf, report.headers, colWidths, margin, y, contentWidth);

  if (report.rows.length === 0) {
    pdf.setFillColor(248, 250, 252);
    pdf.rect(margin, y, contentWidth, 12, 'F');
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text('No records matched this report period.', margin + 4, y + 7.5);
  } else {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);

    report.rows.forEach((row, rowIdx) => {
      const wrappedCells = report.headers.map((_, colIdx) => {
        const text = formatCellValue(row[colIdx]);
        const maxWidth = Math.max(6, colWidths[colIdx] - 3);
        const lines = pdf.splitTextToSize(text, maxWidth) as string[];
        return lines.slice(0, 3);
      });
      const maxLines = Math.max(1, ...wrappedCells.map((c) => c.length));
      const rowHeight = Math.max(6.2, maxLines * 3.4 + 2.6);

      if (y + rowHeight > pageHeight - footerReserve) {
        pdf.addPage();
        y = 11;
        drawTricolorStripe(pdf, margin, y, contentWidth);
        y += 4;
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8);
        pdf.setTextColor(71, 85, 105);
        pdf.text(`${report.organizationName} — ${report.title} (cont.)`, margin, y + 3);
        y += 5.5;
        y = drawTableHeader(pdf, report.headers, colWidths, margin, y, contentWidth);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.5);
      }

      if (rowIdx % 2 === 1) {
        pdf.setFillColor(248, 250, 252);
        pdf.rect(margin, y, contentWidth, rowHeight, 'F');
      }

      let x = margin;
      pdf.setTextColor(15, 23, 42);
      wrappedCells.forEach((lines, colIdx) => {
        lines.forEach((line, lineIdx) => {
          pdf.text(line, x + 1.5, y + 4 + lineIdx * 3.4);
        });
        x += colWidths[colIdx];
      });

      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.15);
      pdf.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
      y += rowHeight;
    });
  }

  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(148, 163, 184);
    pdf.text(
      `Generated by FleetCore ERP · ${report.organizationName}`,
      margin,
      pageHeight - 6,
    );
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  }

  return pdf;
}

export async function generateFleetReportPdfBlob(report: FleetReportPayload): Promise<Blob> {
  const emblemDataUrl = await loadReceiptEmblemDataUrl();
  const pdf = buildReportPdfDocument(report, emblemDataUrl);
  return pdf.output('blob');
}

export async function downloadFleetReportPdf(report: FleetReportPayload, slug?: string): Promise<void> {
  const emblemDataUrl = await loadReceiptEmblemDataUrl();
  const pdf = buildReportPdfDocument(report, emblemDataUrl);
  const safeSlug = (slug || report.type || report.title || 'fleet-report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const dateTag = new Date().toISOString().slice(0, 10);
  pdf.save(`fleetcore-${safeSlug}-${dateTag}.pdf`);
}
