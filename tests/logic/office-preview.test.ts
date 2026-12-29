// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  previewCases,
  previewDraft,
} from '../../server/providers/crm/office-preview.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import type { DatabaseManager } from '@nocobase/db';
const d = flowDefinition.parse({
  kind: 'chat',
  start: 'dialog',
  event: '',
  goals: ['O1'],
  mapping: [],
  profileId: randomUUID(),
  profileName: 'A',
  name: 'Probe',
  instructions: 'Antwort anzeigen',
});
it('keeps negative controls separate from a positive draft preview', () => {
  expect(previewCases(d, [])).toMatchObject({
    ok: true,
    channels: ['Fachchat'],
    foreign: true,
    duplicate: true,
    ambiguous: true,
  });
  expect(previewCases({ ...d, goals: ['O6'] }, [])).toMatchObject({
    ok: false,
    channels: [],
  });
  expect(
    previewCases(
      {
        ...d,
        goals: ['O2'],
        mapping: [{ source: 'x.y', table: 'z', field: 'a' }],
      },
      [],
    ),
  ).toMatchObject({
    ok: false,
    channels: [],
    reason: 'Feldrechte und Zuordnungen prüfen.',
  });
});
it('refuses preview without settings access before database use', async () => {
  await expect(
    previewDraft(
      {} as DatabaseManager,
      { capabilities: {}, decisions: {} } as unknown as Actor,
      d,
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it('T70 checks current reader role, mail, attachment and destination access separately', async () => {
  const { permittedPreview } =
    await import('../../server/providers/crm/office-grants.js');
  const request = flowDefinition.parse({
    ...d,
    kind: 'automation',
    start: 'event',
    event: 'E-Mail eingegangen',
    instructions: 'PDF ablegen',
    goals: ['O3'],
  });
  const access = ['Mailtext', 'Anhänge', 'Datei ablegen'];
  const rights = (role: string, actions: string[]) => ({
    'Rolle der Testperson': role,
    'Aktionen je Profil': actions.join(', '),
  });
  expect(permittedPreview(request, rights('Eigentümer', access))).toBe(true);
  expect(permittedPreview(request, rights('Leser', access))).toBe(false);
  for (const absent of access)
    expect(
      permittedPreview(
        request,
        rights(
          'Eigentümer',
          access.filter((a) => a !== absent),
        ),
      ),
    ).toBe(false);
  expect(permittedPreview(request, undefined)).toBe(false);
});
