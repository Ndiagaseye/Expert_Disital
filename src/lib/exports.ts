import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ExportTableOptions {
  title: string;
  subtitle?: string;
  filename: string;
  columns: string[];
  rows: (string | number | null | undefined)[][];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSpreadsheetText(value: string): string {
  // Neutralize formula injection when opened in spreadsheet tools
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function exportToExcel({ title, filename, columns, rows }: ExportTableOptions): void {
  const sheetName = escapeXml(title.replace(/[:\\/?*[\]]/g, '').slice(0, 31) || 'Données');

  const headerCells = columns
    .map(
      (col) =>
        `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(sanitizeSpreadsheetText(col))}</Data></Cell>`,
    )
    .join('');

  const bodyRows = rows
    .map((row) => {
      const cells = row
        .map((cell) => {
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            return `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`;
          }
          const str = cell === null || cell === undefined ? '' : String(cell);
          return `<Cell><Data ss:Type="String">${escapeXml(sanitizeSpreadsheetText(str))}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Header">
      <Font ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#2563EB" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="${sheetName}">
    <Table>
      <Row>${headerCells}</Row>
      ${bodyRows}
    </Table>
  </Worksheet>
</Workbook>`;

  const blob = new Blob(['\uFEFF', xml], {
    type: 'application/vnd.ms-excel;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToCSV({ filename, columns, rows }: Omit<ExportTableOptions, 'title' | 'subtitle'>): void {
  const escapeCsvCell = (raw: string | number | null | undefined): string => {
    if (raw === null || raw === undefined) return '';
    const str = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : sanitizeSpreadsheetText(String(raw));
    const needsQuotes = /[;"\r\n,]/.test(str);
    const escaped = str.replace(/"/g, '""');
    return needsQuotes ? `"${escaped}"` : escaped;
  };

  const lines = [
    columns.map(escapeCsvCell).join(';'),
    ...rows.map((row) => row.map(escapeCsvCell).join(';')),
  ];

  const blob = new Blob(['\uFEFF', lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function cleanPdfText(value: string): string {
  return value.replace(/\u202f|\u00a0/g, ' ').replace(/[’‘]/g, "'");
}

export function exportToPDF({ title, subtitle, filename, columns, rows }: ExportTableOptions): void {
  const doc = new jsPDF({
    orientation: columns.length > 6 ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  // Brand header bar
  doc.setFillColor(17, 24, 39); // #111827
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 64, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('EXPERT DIGITAL', 40, 29);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(191, 219, 254);
  doc.text('Business Management Platform', 40, 44);

  const exportDate = cleanPdfText(
    new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date()),
  );
  doc.text(exportDate, doc.internal.pageSize.getWidth() - 40, 36, { align: 'right' });

  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(cleanPdfText(title), 40, 96);

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(75, 85, 99);
    doc.text(cleanPdfText(subtitle), 40, 114);
  }

  const safeHead = columns.map(cleanPdfText);
  const safeRows = rows.map((row) =>
    row.map((cell) => (cell === null || cell === undefined ? '-' : cleanPdfText(String(cell)))),
  );

  autoTable(doc, {
    startY: subtitle ? 130 : 114,
    head: [safeHead],
    body: safeRows,
    theme: 'striped',
    headStyles: {
      fillColor: [37, 99, 235], // #2563EB
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
      cellPadding: 7,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [31, 41, 55],
      cellPadding: 6,
    },
    alternateRowStyles: {
      fillColor: [243, 244, 246],
    },
    margin: { left: 40, right: 40, bottom: 40 },
    didDrawPage: (data) => {
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFontSize(8);
      doc.setTextColor(107, 114, 128);
      doc.text(
        `EXPERT DIGITAL - Page ${data.pageNumber}`,
        doc.internal.pageSize.getWidth() / 2,
        pageHeight - 20,
        { align: 'center' },
      );
    },
  });

  doc.save(`${filename}.pdf`);
}
