// ASCII synthetic pages with real offsets, including optional blank pages.
export function samplePdf(
  text: string,
  more: string[] = [],
  rotation = 0,
  raster: boolean | ReadonlyMap<number, string> = false,
) {
  const pages = [text, ...more];
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [i, page] of pages.entries()) {
    const body =
      'BT /F1 14 Tf 12 55 Td (' +
      page +
      ') Tj ET' +
      (typeof raster !== 'boolean'
        ? (raster.get(i + 1) ?? '')
        : raster
          ? '\nq 640 0 0 100 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 /F /AHx ID\nFF>\nEI Q'
          : '');
    parts.push(
      `<< /Type /Page /Parent 2 0 R /Rotate ${rotation} /MediaBox [0 0 640 100] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`,
      '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream',
    );
  }
  let pdf = '%PDF-1.4\n',
    xref = 'xref\n0 ' + (parts.length + 1) + '\n0000000000 65535 f \n';
  for (const [i, p] of parts.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + 1 + ' 0 obj\n' + p + '\nendobj\n';
  }
  return Buffer.from(
    pdf +
      xref +
      'trailer\n<< /Size ' +
      (parts.length + 1) +
      ' /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  );
}
