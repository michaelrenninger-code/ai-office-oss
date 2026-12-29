import { z } from 'zod';
import type { Bundle } from '../../../server/providers/crm/acquisition-model.js';
import { checked, subset } from './acquisition-sources.js';

// Keep only the review choices, never the source rows, names or event bodies.
// Original row positions distinguish even identical external IDs. Bind choices
// to the original input and panel scope. The submission controller independently
// verifies the complete request digest before it can send a retry.
const position = z.int().nonnegative();
const selection = z.strictObject({
  omitted: z.array(position).max(1500),
  links: z.array(
    z.tuple([position, position.nullable(), z.string().max(128).nullable()]),
  ),
});
type Selection = z.infer<typeof selection>;
const encoder = new TextEncoder();
async function inputKey(original: Bundle, scope: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(JSON.stringify([scope, original])),
  );
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}
export async function sealChoices(
  original: Bundle,
  kept: number[],
  reviewed: Bundle,
  scope: string,
) {
  const selected = new Set(kept);
  const omitted = original.companies.flatMap((_, i) =>
    selected.has(i) ? [] : [i],
  );
  const links: Selection['links'] = [];
  reviewed.companies.forEach((row, i) => {
    const source = original.companies[kept[i]];
    if (row.companyId !== source.companyId)
      links.push([i, null, row.companyId ?? null]);
    row.contacts.forEach((person, j) => {
      if (person.contactId !== source.contacts[j].contactId)
        links.push([i, j, person.contactId ?? null]);
    });
  });
  if (!links.length && !omitted.length) return '';
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const contents = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await inputKey(original, scope),
    encoder.encode(JSON.stringify({ omitted, links })),
  );
  const bytes = new Uint8Array(iv.length + contents.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(contents), iv.length);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}
export async function restoreChoices(
  original: Bundle,
  scope: string,
  choices: string,
) {
  if (!choices) return original;
  try {
    const bytes = Uint8Array.from(atob(choices), (c) => c.charCodeAt(0));
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12) },
      await inputKey(original, scope),
      bytes.slice(12),
    );
    const { omitted, links } = selection.parse(
      JSON.parse(new TextDecoder().decode(data)),
    );
    const result = checked(subset(original, new Set(omitted)), original);
    for (const [i, j, id] of links) {
      const row = result.companies[i];
      if (j === null) {
        if (id === null) delete row.companyId;
        else row.companyId = id;
      } else if (id === null) delete row.contacts[j].contactId;
      else row.contacts[j].contactId = id;
    }
    return checked(result, original);
  } catch {
    // An exported review package already contains the choices. A different
    // file will fail the controller's original digest without a network call.
    return original;
  }
}
