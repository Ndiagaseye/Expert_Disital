import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { FactureRecord, ParametresRecord } from '../shared/types.ts';
import { formatDate } from './format.ts';

// jsPDF built-in Helvetica renders Unicode narrow no-break space (\u202f) incorrectly.
// Use plain ASCII spaces for crisp thousands grouping inside PDFs.
function formatPdfMoney(amount: number, devise: string): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${digits} ${devise}`;
}

export function exportFacturePDF(
  facture: FactureRecord,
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
  doc.rect(0, 0, pageWidth, 114, 'F');

  // Thin cobalt bottom accent strip on header
  doc.setFillColor(37, 99, 235); // #2563EB
  doc.rect(0, 114, pageWidth, 4, 'F');

  // Agency logo block
  doc.setFillColor(37, 99, 235);
  doc.roundedRect(margin, 30, 32, 32, 6, 6, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('E', margin + 10.5, 52);

  doc.setFontSize(16);
  doc.text(companyName.toUpperCase(), margin + 42, 45);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(191, 219, 254);
  doc.text('Business Management Platform', margin + 42, 59);

  // Right side: FACTURE title + number + dates
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('FACTURE', pageWidth - margin, 42, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(203, 213, 225);
  doc.text(`N° ${facture.numero}`, pageWidth - margin, 60, { align: 'right' });
  doc.setFontSize(8.5);
  doc.text(
    `Émise le ${formatDate(facture.dateEmission, dateFormat)}  |  Échéance le ${formatDate(facture.dateEcheance, dateFormat)}`,
    pageWidth - margin,
    76,
    { align: 'right' },
  );
  const metaLine = facture.devisNumero
    ? `Statut : ${facture.statut}  |  Réf. devis : ${facture.devisNumero}`
    : `Statut : ${facture.statut}`;
  doc.text(metaLine, pageWidth - margin, 90, { align: 'right' });
  doc.text(`Mode de paiement : ${facture.modePaiement}`, pageWidth - margin, 103, { align: 'right' });

  // Emitter / Client 2-column block
  const infoTop = 144;
  const colWidth = (pageWidth - margin * 2 - 24) / 2;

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

  // Client box
  const rightX = margin + colWidth + 24;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(rightX - 10, infoTop - 12, colWidth + 10, 86, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235);
  doc.text('FACTURÉ À', rightX, infoTop);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 24, 39);
  doc.text(facture.clientEntreprise || facture.clientNom, rightX, infoTop + 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(75, 85, 99);
  let yRight = infoTop + 30;
  if (facture.clientEntreprise && facture.clientNom !== facture.clientEntreprise) {
    doc.text(`À l'attention de : ${facture.clientNom}`, rightX, yRight);
    yRight += 13;
  }
  if (facture.clientAdresse) {
    doc.text(facture.clientAdresse, rightX, yRight);
    yRight += 13;
  }
  if (facture.clientTelephone) {
    doc.text(`Tél : ${facture.clientTelephone}`, rightX, yRight);
    yRight += 13;
  }
  if (facture.clientEmail) {
    doc.text(facture.clientEmail, rightX, yRight);
  }

  // Objet strip
  const objetY = 238;
  doc.setFillColor(243, 244, 246);
  doc.roundedRect(margin, objetY, pageWidth - margin * 2, 32, 5, 5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(17, 24, 39);
  doc.text('Objet : ', margin + 12, objetY + 20);
  doc.setFont('helvetica', 'normal');
  doc.text(facture.objet, margin + 48, objetY + 20, { maxWidth: pageWidth - margin * 2 - 60 });

  // Line items table
  const tableRows = facture.lignes.map((l) => {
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

  if (currentY > pageHeight - 230) {
    doc.addPage();
    currentY = 48;
  }

  // Totals box on the right
  const totalsWidth = 245;
  const totalsX = pageWidth - margin - totalsWidth;

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(75, 85, 99);
  doc.text('Sous-total HT', totalsX + 10, currentY + 14);
  doc.setTextColor(17, 24, 39);
  doc.text(formatPdfMoney(facture.sousTotalHt, devise), pageWidth - margin - 10, currentY + 14, {
    align: 'right',
  });
  let ty = currentY + 30;

  if (facture.remisePourcent > 0 || facture.montantRemise > 0) {
    doc.setTextColor(75, 85, 99);
    doc.text(`Remise (${facture.remisePourcent}%)`, totalsX + 10, ty);
    doc.setTextColor(239, 68, 68);
    doc.text(`- ${formatPdfMoney(facture.montantRemise, devise)}`, pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 16;

    doc.setTextColor(75, 85, 99);
    doc.text('Total HT net', totalsX + 10, ty);
    doc.setTextColor(17, 24, 39);
    doc.text(formatPdfMoney(facture.totalHtApresRemise, devise), pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 16;
  }

  doc.setTextColor(75, 85, 99);
  doc.text(`TVA (${facture.tvaPourcent}%)`, totalsX + 10, ty);
  doc.setTextColor(17, 24, 39);
  doc.text(formatPdfMoney(facture.montantTva, devise), pageWidth - margin - 10, ty, {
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
  doc.text(formatPdfMoney(facture.totalTtc, devise), pageWidth - margin - 12, ty + 20, {
    align: 'right',
  });
  ty += 44;

  // Paid & Remaining balance rows
  const resteAPayer = Math.max(0, Number(facture.totalTtc || 0) - Number(facture.montantPaye || 0));
  if (Number(facture.montantPaye || 0) > 0 || facture.statut === 'Payée') {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(16, 185, 129);
    doc.text(
      facture.datePaiement ? `Montant réglé (${formatDate(facture.datePaiement, dateFormat)})` : 'Montant réglé',
      totalsX + 10,
      ty,
    );
    doc.text(formatPdfMoney(facture.montantPaye, devise), pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 16;

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(resteAPayer > 0 ? 239 : 16, resteAPayer > 0 ? 68 : 185, resteAPayer > 0 ? 68 : 129);
    doc.text('Reste à payer', totalsX + 10, ty);
    doc.text(formatPdfMoney(resteAPayer, devise), pageWidth - margin - 10, ty, {
      align: 'right',
    });
    ty += 14;
  }

  // Left side: Conditions & Notes + status stamp
  const notesWidth = totalsX - margin - 20;
  let ny = currentY + 12;
  if (facture.conditions) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text('Conditions de paiement', margin, ny);
    ny += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(75, 85, 99);
    const lines = doc.splitTextToSize(facture.conditions, notesWidth);
    doc.text(lines, margin, ny);
    ny += lines.length * 11 + 10;
  }
  if (facture.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text('Notes', margin, ny);
    ny += 13;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(75, 85, 99);
    const lines = doc.splitTextToSize(facture.notes, notesWidth);
    doc.text(lines, margin, ny);
    ny += lines.length * 11 + 14;
  }

  if (facture.statut === 'Payée' && ny < pageHeight - 90) {
    doc.setDrawColor(16, 185, 129);
    doc.setLineWidth(1.5);
    doc.roundedRect(margin, ny + 4, 108, 30, 4, 4, 'D');
    doc.setTextColor(16, 185, 129);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('PAYÉE', margin + 54, ny + 23, { align: 'center' });
    doc.setLineWidth(0.5);
  } else if (facture.statut === 'Annulée' && ny < pageHeight - 90) {
    doc.setDrawColor(239, 68, 68);
    doc.setLineWidth(1.5);
    doc.roundedRect(margin, ny + 4, 118, 30, 4, 4, 'D');
    doc.setTextColor(239, 68, 68);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('ANNULÉE', margin + 59, ny + 23, { align: 'center' });
    doc.setLineWidth(0.5);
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

  doc.save(`${facture.numero}.pdf`);
}
