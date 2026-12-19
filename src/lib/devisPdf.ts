import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { DevisRecord, ParametresRecord } from '../shared/types.ts';
import { formatDate } from './format.ts';

// jsPDF built-in Helvetica renders Unicode narrow no-break space (\u202f) incorrectly.
// Use plain ASCII spaces for crisp thousands grouping inside PDFs.
function formatPdfMoney(amount: number, devise: string): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${digits} ${devise}`;
}

export function exportDevisPDF(
  devis: DevisRecord,
  parametres: ParametresRecord | null,
  dateFormat = 'DD/MM/YYYY',
): void {
  const devise = parametres?.devise ?? 'FCFA';
  const companyName = parametres?.nomEntreprise ?? 'EXPERT DIGITAL';
  const companyAddress = parametres?.adresse ?? 'Dakar, Sénégal';
  const companyPhone = parametres?.telephone ?? '';
  const companyEmail = parametres?.email ?? '';
  const companyWeb = parametres?.siteWeb ?? '';

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;

  // Top midnight header banner
  doc.setFillColor(17, 24, 39); // #111827
  doc.rect(0, 0, pageWidth, 108, 'F');

  // Thin cobalt bottom accent strip on header
  doc.setFillColor(37, 99, 235); // #2563EB
  doc.rect(0, 108, pageWidth, 4, 'F');

  // Agency logo block (simple geometric mark) + name
  doc.setFillColor(37, 99, 235);
  doc.roundedRect(margin, 28, 32, 32, 6, 6, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('E', margin + 10.5, 50);

  doc.setFontSize(16);
  doc.text(companyName.toUpperCase(), margin + 42, 43);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(191, 219, 254);
  doc.text('Business Management Platform', margin + 42, 57);

  // Right side: DEVIS title + number
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('DEVIS', pageWidth - margin, 44, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(203, 213, 225);
  doc.text(`N° ${devis.numero}`, pageWidth - margin, 62, { align: 'right' });
  doc.setFontSize(8.5);
  doc.text(
    `Émis le ${formatDate(devis.dateEmission, dateFormat)}  |  Valable jusqu'au ${formatDate(devis.dateValidite, dateFormat)}`,
    pageWidth - margin,
    78,
    { align: 'right' },
  );
  doc.text(`Statut : ${devis.statut}`, pageWidth - margin, 92, { align: 'right' });

  // Emitter / Client 2-column block
  const infoTop = 138;
  const colWidth = (pageWidth - margin * 2 - 24) / 2;

  // Emitter
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235);
  doc.text('ÉMETTEUR', margin, infoTop);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text(companyName, margin, infoTop + 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(75, 85, 99);
  let yLeft = infoTop + 30;
  if (companyAddress) {
    doc.text(companyAddress, margin, yLeft);
    yLeft += 13;
  }
  if (companyPhone) {
    doc.text(`Tél : ${companyPhone}`, margin, yLeft);
    yLeft += 13;
  }
  if (companyEmail) {
    doc.text(companyEmail, margin, yLeft);
    yLeft += 13;
  }
  if (companyWeb) {
    doc.text(companyWeb, margin, yLeft);
  }

  // Client
  const rightX = margin + colWidth + 24;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(rightX - 10, infoTop - 12, colWidth + 10, 86, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235);
  doc.text('CLIENT', rightX, infoTop);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text(devis.clientEntreprise || devis.clientNom, rightX, infoTop + 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(75, 85, 99);
  let yRight = infoTop + 30;
  if (devis.clientEntreprise && devis.clientNom !== devis.clientEntreprise) {
    doc.text(`À l'attention de : ${devis.clientNom}`, rightX, yRight);
    yRight += 13;
  }
  if (devis.clientAdresse) {
    doc.text(devis.clientAdresse, rightX, yRight);
    yRight += 13;
  }
  if (devis.clientTelephone) {
    doc.text(`Tél : ${devis.clientTelephone}`, rightX, yRight);
    yRight += 13;
  }
  if (devis.clientEmail) {
    doc.text(devis.clientEmail, rightX, yRight);
  }

  // Objet strip
  const objetY = 232;
  doc.setFillColor(243, 244, 246);
  doc.roundedRect(margin, objetY, pageWidth - margin * 2, 32, 5, 5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(17, 24, 39);
  doc.text('Objet : ', margin + 12, objetY + 20);
  doc.setFont('helvetica', 'normal');
  doc.text(devis.objet, margin + 48, objetY + 20, { maxWidth: pageWidth - margin * 2 - 60 });

  // Line items table
  const tableRows = devis.lignes.map((l) => {
    const label = l.description ? `${l.designation}\n${l.description}` : l.designation;
    return [
      label,
      String(l.quantite),
      formatPdfMoney(l.prixUnitaire, devise),
      formatPdfMoney(l.totalLigne, devise),
    ];
  });

  autoTable(doc, {
    startY: objetY + 46,
    head: [['Désignation & Description', 'Qté', 'Prix unitaire HT', 'Total HT']],
    body: tableRows,
    theme: 'striped',
    headStyles: {
      fillColor: [17, 24, 39],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 8,
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [31, 41, 55],
      cellPadding: 8,
      valign: 'top',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 'auto' },
      1: { cellWidth: 50, halign: 'center' },
      2: { cellWidth: 108, halign: 'right' },
      3: { cellWidth: 108, halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: margin, right: margin },
  });

  const afterTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 420;
  let currentY = afterTableY + 18;

  // Ensure enough space for totals + signature block
  if (currentY > pageHeight - 210) {
    doc.addPage();
    currentY = 48;
  }

  // Totals box on the right
  const totalsWidth = 235;
  const totalsX = pageWidth - margin - totalsWidth;

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(75, 85, 99);
  doc.text('Sous-total HT', totalsX + 10, currentY + 14);
  doc.setTextColor(17, 24, 39);
  doc.text(formatPdfMoney(devis.sousTotalHt, devise), pageWidth - margin - 10, currentY + 14, {
    align: 'right',
  });
  let ty = currentY + 30;

  if (devis.remisePourcent > 0 || devis.montantRemise > 0) {
    doc.setTextColor(75, 85, 99);
    doc.text(`Remise (${devis.remisePourcent}%)`, totalsX + 10, ty);
    doc.setTextColor(239, 68, 68);
    doc.text(`- ${formatPdfMoney(devis.montantRemise, devise)}`, pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 16;

    doc.setTextColor(75, 85, 99);
    doc.text('Total HT net', totalsX + 10, ty);
    doc.setTextColor(17, 24, 39);
    doc.text(formatPdfMoney(devis.totalHtApresRemise, devise), pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 16;
  }

  doc.setTextColor(75, 85, 99);
  doc.text(`TVA (${devis.tvaPourcent}%)`, totalsX + 10, ty);
  doc.setTextColor(17, 24, 39);
  doc.text(formatPdfMoney(devis.montantTva, devise), pageWidth - margin - 10, ty, {
    align: 'right',
  });
  ty += 14;

  // Highlighted Total TTC band
  doc.setFillColor(37, 99, 235);
  doc.roundedRect(totalsX, ty, totalsWidth, 32, 5, 5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('TOTAL TTC', totalsX + 12, ty + 20);
  doc.text(formatPdfMoney(devis.totalTtc, devise), pageWidth - margin - 12, ty + 20, {
    align: 'right',
  });

  // Left side: Conditions & Notes
  const notesWidth = totalsX - margin - 20;
  let ny = currentY + 12;
  if (devis.conditions) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text('Conditions de règlement', margin, ny);
    ny += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(75, 85, 99);
    const lines = doc.splitTextToSize(devis.conditions, notesWidth);
    doc.text(lines, margin, ny);
    ny += lines.length * 11 + 10;
  }
  if (devis.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text('Notes', margin, ny);
    ny += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(75, 85, 99);
    const lines = doc.splitTextToSize(devis.notes, notesWidth);
    doc.text(lines, margin, ny);
  }

  // Signature block
  const sigY = Math.max(ty + 62, currentY + 135);
  if (sigY < pageHeight - 95) {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(pageWidth - margin - 200, sigY, 200, 74, 5, 5, 'D');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(75, 85, 99);
    doc.text('Bon pour accord — Signature & cachet', pageWidth - margin - 188, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text('Date : ____ / ____ / ________', pageWidth - margin - 188, sigY + 62);
  }

  // Footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 36, pageWidth - margin, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(107, 114, 128);
    doc.text(
      `${companyName}  •  ${companyEmail}${companyPhone ? `  •  ${companyPhone}` : ''}`,
      margin,
      pageHeight - 22,
    );
    doc.text(`Page ${p} / ${totalPages}`, pageWidth - margin, pageHeight - 22, { align: 'right' });
  }

  doc.save(`${devis.numero}.pdf`);
}
