import { z } from 'zod';
import { allowedAttachment } from './office-editor-filter.js';

type Values = Record<string, string | string[]>;
export const collisionPolicies = [
  'Überspringen',
  'Freie Nummer anhängen',
  'Zur Prüfung vorlegen',
] as const;
export type CollisionPolicy = (typeof collisionPolicies)[number];
// Explicitly synthetic instants for both surfaces of the manual simulator.
// The archive adapter never supplies these defaults for actual documents.
export const sampleTimes = {
  receivedAt: '2027-01-11T00:12:00Z',
  sentAt: '2027-01-10T18:35:00Z',
};

const canonical = (value: string) => value.normalize('NFKC').toLowerCase();
const maxPartBytes = 255;
const encoder = new TextEncoder();
const instantInput = z.iso.datetime({ offset: true });
function safeSpelling(input: string) {
  const name = input.normalize('NFKC');
  const device = name.split('.')[0].trimEnd();
  return (
    !!name &&
    name.trim() === name &&
    !name.startsWith('.') &&
    !name.endsWith('.') &&
    !/[\\/:*?"<>|{}\p{Cc}\p{Cf}\p{Cs}]/u.test(name) &&
    !/%[0-9a-f]{2}/iu.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/iu.test(device)
  );
}

function withinPartLimit(input: string) {
  return (
    encoder.encode(input).length <= maxPartBytes &&
    encoder.encode(input.normalize('NFKC')).length <= maxPartBytes
  );
}

export function safePart(input: string) {
  return safeSpelling(input) && withinPartLimit(input);
}

function nameParts(name: string) {
  // Dots in ordinary names are part of the stem. Keep compressed tar suffixes
  // together when adding a number or restoring the source extension.
  const dot =
    name.match(/\.tar\.(?:gz|bz2|xz|zst|lz|lzma|lz4|lzo|br|z)$/iu)?.index ??
    name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

function fitName(stem: string, suffix: string) {
  const full = stem + suffix;
  if (!safeSpelling(full)) return;
  if (withinPartLimit(full)) return full;
  let prefix = '';
  for (const { segment } of new Intl.Segmenter().segment(stem)) {
    if (!withinPartLimit(prefix + segment + suffix)) break;
    prefix += segment;
  }
  const fitted = prefix.replace(/[ .]+$/u, '') + suffix;
  if (prefix && safePart(fitted)) return fitted;
}
export function chooseName(
  name: string,
  existing: readonly string[],
  policy: CollisionPolicy,
) {
  if (!safePart(name) || !collisionPolicies.includes(policy))
    return { status: 'review' } as const;
  const used = new Set(existing.map(canonical));
  if (!used.has(canonical(name))) return { status: 'ready', name } as const;
  if (policy === 'Überspringen') return { status: 'skip' } as const;
  if (policy === 'Freie Nummer anhängen') {
    const [stem, extension] = nameParts(name);
    for (let n = 2; n <= used.size + 2; n++) {
      const candidate = fitName(stem, ' (' + n + ')' + extension);
      if (!candidate) break;
      if (!used.has(canonical(candidate)))
        return { status: 'ready', name: candidate } as const;
    }
  }
  return { status: 'review' } as const;
}
export function archivePath(
  v: Values,
  file: string,
  customer: string,
  times: { receivedAt?: string; sentAt?: string },
) {
  const { folder, pattern, zone, dateSource, conflict } = v;
  if (
    typeof folder !== 'string' ||
    typeof pattern !== 'string' ||
    !pattern ||
    !safePart(file) ||
    !collisionPolicies.some((item) => item === conflict) ||
    !Array.isArray(v.access) ||
    !v.access.includes('Ziel schreiben') ||
    !v.access.includes('Anhang') ||
    v.storage === 'Gesperrte Ablage'
  )
    return;
  const template = folder + '/' + pattern;
  if (
    template.includes('{kunde}') &&
    (!safePart(customer) || !v.access.includes('Kundenzuordnung'))
  )
    return;
  const [stem, extension] = nameParts(file);
  let date = '';
  if (template.includes('{datum}')) {
    const instant =
      dateSource === 'Eingang'
        ? times.receivedAt
        : dateSource === 'Versand'
          ? times.sentAt
          : undefined;
    const timestamp = instant?.replace(
      /(T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$/u,
      '$1:00$2',
    );
    if (
      !timestamp ||
      !instantInput.safeParse(timestamp).success ||
      timestamp.endsWith('-00:00') ||
      typeof zone !== 'string' ||
      !zone
    )
      return;
    try {
      date = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(timestamp));
    } catch {
      return;
    }
  }
  const tokens: Record<string, string> = {
    kunde: customer,
    datei: file,
    stamm: stem,
    datum: date,
  };
  const expand = (value: string) =>
    value.replace(
      /\{(kunde|datei|stamm|datum)\}/gu,
      (_, key: string) => tokens[key],
    );
  const segments = folder.split('/').map(expand);
  if (
    !segments.every(safePart) ||
    segments.length > 20 ||
    (v.drive === 'Persönlich' && canonical(segments[0]) === 'kunden')
  )
    return;
  const [before, after, repeated] = pattern.split('{datei}');
  if (repeated !== undefined) return;
  let base = expand(before);
  const stripSourceExtension = (text: string) => {
    const [without, found] = nameParts(text);
    if (!extension) return text;
    if (canonical(text) === canonical(extension)) return '';
    return canonical(found) === canonical(extension) ? without : text;
  };
  if (after === undefined) base = stripSourceExtension(base);
  else {
    const tail = expand(after);
    const suffix = stripSourceExtension(tail);
    // A filename token followed by another explicit extension must not
    // disguise the original file. Normal suffix text belongs before its extension.
    if (extension && tail.startsWith('.') && suffix === tail) return;
    base += stem + suffix;
  }
  const name = fitName(base, extension);
  if (!name) return;
  return {
    folder: segments.join('/'),
    name,
    path: [...segments, name].join('/'),
  };
}
export function samplePaths(
  v: Values,
  files: string,
  customer: string,
  times: Parameters<typeof archivePath>[3],
) {
  const paths: string[] = [];
  const names = new Map<string, string[]>();
  for (const file of files.split(',').map((s) => s.trim())) {
    if (!file || !allowedAttachment(v, file, customer)) continue;
    const target = archivePath(v, file, customer, times);
    if (!target) return;
    const key = canonical(target.folder);
    const existing = names.get(key) ?? [];
    const choice = chooseName(
      target.name,
      existing,
      v.conflict as CollisionPolicy,
    );
    if (choice.status === 'review') return;
    if (choice.status === 'skip') continue;
    existing.push(choice.name);
    names.set(key, existing);
    paths.push(target.folder + '/' + choice.name);
  }
  return paths.length ? paths : undefined;
}
