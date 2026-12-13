import { decimal } from '../shared/calculations.js';

export function moneyLabel(value) {
  const raw = decimal(value ?? 0);
  const [integer,fraction] = raw.replace('-', '').split('.');
  return (raw.startsWith('-') ? '−' : '') + '₹' + BigInt(integer).toLocaleString('en-IN') + '.' + fraction;
}

export function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function csvValue(raw) {
  const value = String(raw ?? '');
  const untrustedFormula = /^\s*[=+@-]/.test(value) && !/^-?\d+(?:\.\d+)?$/.test(value);
  return '"' + (untrustedFormula ? "'" : '') + value.replaceAll('"','""') + '"';
}
export function exportCsv(filename, columns, rows) {
  const values = [columns.map(column => column.label), ...rows.map(row => columns.map(column => column.export ? column.export(row) : row[column.key]))];
  download(filename + '.csv', '\uFEFF' + values.map(line => line.map(csvValue).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}

export function exportExcel(filename, columns, rows) {
  const xml = value => String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const cell = (value,numeric) => '<Cell><Data ss:Type="' + (numeric && /^-?\d+(?:\.\d+)?$/.test(value) ? 'Number' : 'String')
    + '">' + xml(value) + '</Data></Cell>';
  const head = '<Row>' + columns.map(column => cell(column.label,false)).join('') + '</Row>';
  const body = rows.map(row => '<Row>' + columns.map(column => cell(column.export ? column.export(row) : row[column.key],column.numeric)).join('') + '</Row>');
  download(filename + '.xml', '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'
    + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
    + '<Worksheet ss:Name="Report"><Table>' + head + body.join('') + '</Table></Worksheet></Workbook>', 'application/vnd.ms-excel');
}

export async function tabularPdf(title, columns, rows, summary = [], logo = '') {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const pdf = new jsPDF({ format: 'a4', orientation: columns.length > 8 ? 'landscape' : 'portrait' });
  const clean = value => String(value ?? '').replaceAll('₹','Rs. ').replaceAll('−','-').replaceAll('·','-');
  const height = pdf.internal.pageSize.getHeight();
  const write = (value, y) => {
    const lines = pdf.splitTextToSize(clean(value), pdf.internal.pageSize.getWidth() - 28);
    for (const line of lines) {
      if (y > height - 22) { pdf.addPage(); y = 18; }
      pdf.text(line, 14, y);
      y += 4.8;
    }
    return y;
  };
  pdf.setFontSize(18);
  let y = 18;
  if (logo) {
    const dimensions = pdf.getImageProperties(logo);
    const scale = Math.min(36 / dimensions.width, 18 / dimensions.height);
    pdf.addImage(logo, dimensions.fileType, 14, y - 5, dimensions.width * scale, dimensions.height * scale);
    y += 22;
  }
  y = write(title, y) + 5;
  pdf.setFontSize(10);
  for (const line of summary) {
    if (!line) continue;
    y = write(line,y);
  }
  autoTable(pdf, {
    startY: y + 5, head: [columns.map(column => column.label)],
    body: rows.map(row => columns.map(column => clean(column.export ? column.export(row) : row[column.key]))),
    headStyles: { fillColor: [37,56,105] }, styles: { fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak' },
    didDrawPage: () => pdf.text(String(pdf.internal.getCurrentPageInfo().pageNumber), pdf.internal.pageSize.getWidth()-18, height-8),
  });
  return pdf;
}
