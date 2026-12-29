// @vitest-environment node
import { expect, it } from 'vitest';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
import { projectCases } from '../../server/providers/crm/office-fall-profile.js';

const today = '2026-03-20';
const now = Date.parse(today + 'T12:00:00Z');
const due = '2026-03-25';
const grant = {
  role: 'Eigentümer' as const,
  prices: true,
  actions: 'Tabelle lesen, Anhänge, Preis',
};
const baseDeadline = {
  deadlineId: 'Rückmeldung',
  deadlineDay: due,
  deadlineState: 'open',
};

function table(id: string, patch: Record<string, string>) {
  const values = {
    subject: 'Synthetische Akte',
    account: 'profile:p',
    source: 'source-' + id,
    version: 'v1',
    section: 'Seite 4',
    day: '2026-03-11',
    type: 'Schreiben',
    purpose: 'Abgleich',
    expires: '2035-01-01',
    revoked: '0',
    views: '9',
    catalog: 'K',
    destination: 'Privat',
    ...patch,
  };
  return {
    id,
    name: id,
    kind: 'Eigene Tabelle',
    restricted: 'Eigentümer' as const,
    fields: Object.entries(values).map(([name, value]) => ({
      name,
      id: id + '-' + name,
      type: 'Text',
      read: true,
      write: false,
      protected: false,
      options: {
        fieldEN: 'case.' + name,
        recordValue: value,
        visible: ['Leitung'] as ('Leitung' | 'Vertrieb')[],
        choices: '',
        mandatory: false,
        initial: '',
        relation: '',
        legacy: false,
        currency: '',
      },
    })),
  };
}

function project(tables: ReturnType<typeof table>[]) {
  return projectCases(
    {
      profileId: 'p',
      canReadTables: true,
      role: grant.role,
      revision: 1,
      model: { tables, receipts: [] },
    },
    'owner',
    grant,
    now,
  );
}

function view(...tables: ReturnType<typeof table>[]) {
  return caseDay(project(tables), today, true);
}

it.each(['court', 'authority', 'agreement', 'lawyer'] as const)(
  'V03.04 keeps a %s deadline in review, including when a second source repeats its date',
  (origin) => {
    const restricted = table('protected', {
      ...baseDeadline,
      deadlineOrigin: origin,
      deadlineState: 'done',
    });
    const copiedDate = table('date', {
      ...baseDeadline,
      deadlineState: 'done',
    });
    expect(project([restricted])[0]?.deadline).toStrictEqual({
      id: baseDeadline.deadlineId,
      day: due,
      state: 'done',
      origin,
    });
    for (const sources of [
      [restricted],
      [copiedDate, restricted],
      [restricted, copiedDate],
    ]) {
      const { items } = view(...sources);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: baseDeadline.deadlineId,
        status: 'review',
        due: undefined,
        rows: sources.map(({ id }) => ({ id })),
      });
    }
  },
);

it.each(['delivery', 'uncertain', 'attachment'] as const)(
  'V03.04 withholds the actionable deadline and completion while %s evidence is missing',
  (gap) => {
    const incomplete = table('incomplete', {
      ...baseDeadline,
      deadlineOrigin: 'other',
      deadlineGap: gap,
      deadlineState: 'done',
    });
    expect(project([incomplete])[0]?.deadline).toMatchObject({ gap });
    const repeated = table('normal', {
      ...baseDeadline,
      deadlineState: 'done',
    });
    expect(view(repeated, incomplete).items).toMatchObject([
      { id: baseDeadline.deadlineId, status: 'review', due: undefined },
    ]);
  },
);

it('V03.04 preserves legacy dates and exposes only explicitly recorded deadline metadata', () => {
  const legacy = table('legacy', baseDeadline);
  const known = table('known', {
    ...baseDeadline,
    deadlineId: 'Termin Z',
    deadlineOrigin: 'other',
    deadlineBasis: '  Datumsangabe aus dem Schreiben, ohne Rechtsbewertung.  ',
    deadlineZone: 'Europe/Berlin',
  });
  const [old, recorded] = project([legacy, known]);
  expect(old.deadline).toStrictEqual({
    id: baseDeadline.deadlineId,
    day: due,
    state: 'open',
  });
  expect(recorded.deadline).toStrictEqual({
    id: 'Termin Z',
    day: due,
    state: 'open',
    origin: 'other',
    basis: 'Datumsangabe aus dem Schreiben, ohne Rechtsbewertung.',
    zone: 'Europe/Berlin',
  });
  expect(view(legacy, known).items).toMatchObject([
    { id: baseDeadline.deadlineId, status: 'upcoming', due },
    { id: 'Termin Z', status: 'upcoming', due },
  ]);

  const done = table('legacy-done', { ...baseDeadline, deadlineState: 'done' });
  expect(view(done).items).toMatchObject([{ status: 'done', due: undefined }]);
});

it('V03.04 keeps an otherwise completed deadline in review until each required document is readable and verified', () => {
  const row = table('request', {
    ...baseDeadline,
    deadlineState: 'done',
    deadlineOrigin: 'other',
    required: 'Zustellbeleg|Anlage',
  });
  const delivered = table('delivery', { type: 'Zustellbeleg' });
  const badAttachment = table('unverified', {
    type: 'Anlage',
    evidenceIssue: 'encrypted',
  });
  const futureAttachment = table('future', {
    type: 'Anlage',
    day: '2026-03-21',
  });
  const attachment = table('verified', { type: 'Anlage' });
  const unrelated = table('independent', {
    ...baseDeadline,
    deadlineId: 'Andere Frist',
  });
  const slot = (
    result: ReturnType<typeof view>,
    id = baseDeadline.deadlineId,
  ) => result.items.find((item) => item.id === id);
  const incomplete = view(
    row,
    delivered,
    badAttachment,
    futureAttachment,
    unrelated,
  );
  expect(incomplete.missing).toContain('Anlage');
  expect(slot(incomplete)).toMatchObject({ status: 'review', due: undefined });
  expect(slot(incomplete, 'Andere Frist')).toMatchObject({
    status: 'upcoming',
    due,
  });
  const complete = view(row, delivered, attachment, unrelated);
  expect(complete.missing).toEqual([]);
  expect(slot(complete)).toMatchObject({ status: 'done', due: undefined });
});

it.each([
  ['deadlineOrigin', 'courtroom'],
  ['deadlineOrigin', 'COURT'],
  ['deadlineGap', 'lost'],
  ['deadlineZone', 'Europe/Does_Not_Exist'],
  ['deadlineZone', '+01:00'],
] as const)(
  'V03.04 rejects the whole deadline row for invalid %s = %s',
  (field, value) => {
    const bad = table('invalid', { ...baseDeadline, [field]: value });
    const control = table('known', baseDeadline);
    expect(project([bad, control]).map(({ id }) => id)).toEqual(['known']);
  },
);

it.each([
  ['deadlineOrigin', 'court', 'hidden'],
  ['deadlineGap', 'delivery', 'unreadable'],
  ['deadlineBasis', 'Gerichtliches Schreiben', 'protected'],
  ['deadlineZone', 'Europe/Berlin', 'hidden'],
] as const)(
  'V03.04 cannot obtain a harmless legacy deadline by omitting %s',
  (name, value, restriction) => {
    const dev = table('restricted', { ...baseDeadline, [name]: value });
    const field = dev.fields.find((item) => item.name === name);
    if (!field) throw Error('Missing fixture field');
    if (restriction === 'hidden') field.options.visible = ['Vertrieb'];
    if (restriction === 'unreadable') field.read = false;
    if (restriction === 'protected') field.protected = true;
    expect(project([dev])).toEqual([]);
  },
);

it('V03.04 preserves optional protection in an owner-mapped native date and denies an invisible protection field', () => {
  const nativeDateId = 'c2557396-7bcb-4e75-9183-ee4066c1989f';
  const binding = table('mapped', {
    deadlineField: nativeDateId,
    deadlineState: 'open',
    deadlineOrigin: 'authority',
    deadlineGap: 'delivery',
    deadlineBasis: 'Schreiben und Zustellung abgleichen',
    deadlineZone: 'Etc/UTC',
  });
  for (const field of binding.fields) {
    field.options.fieldEN = 'case.' + nativeDateId + '.' + field.name;
  }
  binding.fields.push({
    ...binding.fields[0],
    id: nativeDateId,
    name: 'Antworttermin',
    type: 'Datum',
    options: {
      ...binding.fields[0].options,
      fieldEN: 'replyDeadline',
      recordValue: due,
    },
  });
  expect(project([binding])[0]?.deadline).toStrictEqual({
    id: 'Antworttermin',
    day: due,
    state: 'open',
    origin: 'authority',
    gap: 'delivery',
    basis: 'Schreiben und Zustellung abgleichen',
    zone: 'Etc/UTC',
  });
  expect(view(binding).items).toMatchObject([
    { id: 'Antworttermin', status: 'review', due: undefined },
  ]);
  const protection = binding.fields.find(
    (item) => item.name === 'deadlineOrigin',
  );
  if (!protection) throw Error('Missing protection fixture');
  protection.options.visible = ['Vertrieb'];
  expect(project([binding])).toEqual([]);
});
