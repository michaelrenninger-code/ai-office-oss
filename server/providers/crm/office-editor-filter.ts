const mime: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
// Shared by the editor and synthetic server trials. No file or mailbox access.
export function attachmentMatches(
  v: Record<string, string | string[]>,
  file: string,
  customer: string,
) {
  const extension = file.includes('.')
    ? file.split('.').at(-1)!.toLowerCase()
    : '';
  const type = Object.hasOwn(mime, extension) ? mime[extension] : '';
  const text = (key: string) => String(v[key] ?? '').trim();
  if (
    text('keyword') &&
    !file.toLowerCase().includes(text('keyword').toLowerCase())
  )
    return false;
  const groups: boolean[] = [];
  for (const suffix of ['A', 'B']) {
    const expected = text('mime' + suffix),
      company = text('customer' + suffix);
    if (!expected && !company) continue;
    if (
      (expected && !type) ||
      (company &&
        (!customer ||
          !Array.isArray(v.access) ||
          !v.access.includes('Kundenzuordnung')))
    )
      return false;
    const checks = [
      ...(expected ? [type === expected] : []),
      ...(company ? [customer === company] : []),
    ];
    const match =
      v['gate' + suffix] === 'UND'
        ? checks.every(Boolean)
        : checks.some(Boolean);
    groups.push(v['neg' + suffix] === 'Ausschließen' ? !match : match);
  }
  return (
    !groups.length ||
    (v.combine === 'UND' ? groups.every(Boolean) : groups.some(Boolean))
  );
}
export function extraFilters(v: Record<string, string | string[]>) {
  return ['mimeA', 'mimeB', 'customerA', 'customerB', 'keyword'].some((k) =>
    String(v[k] ?? '').trim(),
  );
}

// Use the same predicates for audit, synthetic test input and event matching.
export function allowedAttachment(
  values: Record<string, string | string[]>,
  name: string,
  customer: string,
) {
  const types = String(values.types ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase());
  return (
    attachmentMatches(values, name, customer) &&
    (!values.types?.length ||
      types.some((ext) => name.toLowerCase().endsWith('.' + ext)))
  );
}

export function attachmentWitness(values: Record<string, string | string[]>) {
  if (
    !Array.isArray(values.access) ||
    !values.access.includes('Anhang') ||
    ['keyword', 'mimeA', 'mimeB', 'customerA', 'customerB'].some(
      (key) => values[key] !== undefined && typeof values[key] !== 'string',
    )
  )
    return;
  const keyword = String(values.keyword ?? '').trim();
  if (keyword.includes(',')) return;
  const customers = [values.customerA, values.customerB].filter(
    (x): x is string => typeof x === 'string',
  );
  let other = 'Prüfbeispiel';
  while (customers.includes(other)) other += '·';
  const extensions = values.types?.length
    ? String(values.types)
        .split(',')
        .map((x) => x.trim().toLowerCase())
    : [...Object.keys(mime), 'dat'];
  for (const ext of new Set(extensions)) {
    if (ext.includes(',')) continue;
    const fileName = keyword + 'Beleg.' + ext;
    if (fileName.length > 2000) continue;
    for (const customer of [...customers, other]) {
      if (
        customer.length <= 140 &&
        allowedAttachment(values, fileName, customer)
      )
        return { fileName, customer };
    }
  }
}
