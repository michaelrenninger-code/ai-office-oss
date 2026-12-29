import { z } from 'zod';

const sourceLimit = 4000;
const identifier = /^[A-Za-z\d]+(?:[._-][A-Za-z\d]+)*$/u;
const unreadable = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029\ufffd]/u;
const filename = /^[^<>:"/\\|?*]+\.txt$/iu;
const serialPrefix = 'Seriennummer: ';
const attachment = z.strictObject({
  id: z
    .string()
    .min(1)
    .refine((value) => value === value.trim() && !unreadable.test(value)),
  name: z
    .string()
    .regex(filename)
    .refine((value) => value === value.trim() && !unreadable.test(value)),
  content: z.string().min(1),
});
const reportSource = z.strictObject({
  kind: z.literal('serial-report'),
  serial: z.string().regex(identifier),
  attachments: z.array(attachment),
});

function reportSerial(content: string): string | undefined {
  const text = content.startsWith('\ufeff') ? content.slice(1) : content;
  if (/\r(?!\n)/u.test(text) || unreadable.test(text.replace(/[\t\r\n]/gu, '')))
    return;
  const [heading, ...lines] = text.split(/\r?\n/u);
  const reportId = /^Prüfbericht (.+)$/u.exec(heading)?.[1];
  if (!reportId || !identifier.test(reportId)) return;

  let serial: string | undefined;
  for (const line of lines) {
    if (/^\s*prüfbericht(?:\s|:|$)/iu.test(line)) return;
    if (!/^\s*seriennummer\b/iu.test(line)) continue;
    if (serial !== undefined || !line.startsWith(serialPrefix)) return;
    serial = line.slice(serialPrefix.length);
    if (!identifier.test(serial)) return;
  }
  return serial;
}

export function matchReportSource(
  source: string,
): { text: string; matches: number } | undefined {
  if (typeof source !== 'string' || source.length > sourceLimit) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return;
  }
  const input = reportSource.safeParse(parsed);
  if (!input.success) return;
  const { serial, attachments } = input.data;
  // JSON.parse collapses duplicate keys. Once the strict shape is known,
  // count the original keys while skipping quoted values and their escapes.
  const keys = [...source.matchAll(/"(?:[^"\\]|\\.)*"([ \t\r\n]*:)?/gu)].filter(
    ([, isKey]) => isKey,
  ).length;
  if (keys !== 3 + attachments.length * 3) return;

  const ids = new Set<string>();
  let matches = 0;
  let text = serial;
  for (const entry of attachments) {
    if (ids.has(entry.id)) return;
    ids.add(entry.id);
    const found = reportSerial(entry.content);
    if (found === undefined) return;
    if (found === serial) {
      matches += 1;
      text = entry.content;
    }
  }
  return { text: matches === 1 ? text : serial, matches };
}
