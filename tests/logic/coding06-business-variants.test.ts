import { describe, expect, it } from 'vitest';

import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import {
  checkBinding,
  checkBindings,
  checkId,
  editableCheckSettings,
  type CheckBinding,
} from '../../server/providers/crm/office-check-contract.js';
import { sourceDefaults } from '../../server/providers/crm/office-flow-defaults.js';
import {
  applyFlowChanges,
  flowChanges,
} from '../../server/providers/crm/office-flow-proposal.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  calloffInput,
  changedInputs,
  newAccount,
  alternateIds,
  requiredEvidence,
  practiceCases,
  priceInput,
} from './helpers/coding06-cases.js';

async function check(
  id: CheckBinding['id'],
  source: object,
  settings: Omit<CheckBinding, 'id' | 'version'> = {},
) {
  return reviewEvidence(
    { id, version: 1, ...settings },
    JSON.stringify(source),
  );
}

function values(report: Awaited<ReturnType<typeof reviewEvidence>>): unknown {
  return report && (JSON.parse(report.review.result) as unknown);
}

const ids = checkId.options;

describe('Coding 06 business evidence', () => {
  it.each(ids)('reviews the supplied source for %s', async (id) => {
    const example = practiceCases[id];
    const report = await check(id, example.source);
    expect(report?.review).toMatchObject({
      binding: { id, version: 1 },
      branch: example.branch,
      references: expect.arrayContaining([expect.any(String)]),
      digest: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(values(report)).toMatchObject(example.expected);
  });
});

const alternativeIdCases = ids.map((id) => ({ id, ...alternateIds[id] }));
describe('Coding 06 editable check settings', () => {
  it.each(ids)(
    'preserves the stored identity and limits patches for %s',
    (id) => {
      const [kind, akView, origin] = checkBindings[id];
      const binding = { id, version: 1 } as const;
      const base = flowDefinition.parse({
        businessCheck: binding,
        name: practiceCases[id].branch,
        profileName: 'Synthetisches Prüfmandat',
        profileId: '00000000-0000-4000-8000-000000000001',
        kind,
        start: kind === 'chat' ? 'dialog' : 'manual',
        event: '',
        instructions: 'Belege zur gemeinsamen Prüfung vorlegen.',
        goals: ['O1'],
        mapping: [],
        sourceSettings: { ...sourceDefaults, akView, origin },
      });
      const original = structuredClone(base);
      const project = id === 'demometal-project';
      const otherId = id === 'demometal-project' ? 'np-antwort' : 'demometal-project';
      expect(checkBinding.parse(binding)).toEqual(binding);
      expect(editableCheckSettings(binding)).toEqual(
        project ? { requireReleaseDate: false } : undefined,
      );
      for (const invalid of [
        { ...binding, id: 'foreign-case' },
        { ...binding, version: 2 },
        { ...binding, version: '1' },
        { ...binding, requireReleaseDate: 'true' },
        { ...binding, requireReleaseDate: null },
        { ...binding, owner: 'foreign-role' },
      ]) {
        expect(checkBinding.safeParse(invalid).success).toBe(false);
      }

      const nameChange = flowChanges.parse({
        name: 'Synthetische Änderung ' + id,
      });
      expect(applyFlowChanges(base, nameChange)).toEqual({
        ...original,
        ...nameChange,
      });
      for (const value of [true, false]) {
        const settings = { requireReleaseDate: value };
        expect(
          checkBinding.safeParse({ ...binding, ...settings }).success,
        ).toBe(project);
        const patch = flowChanges.parse({ checkSettings: settings });
        if (project) {
          const changedBinding = { ...binding, ...settings };
          expect(applyFlowChanges(base, patch)).toEqual({
            ...original,
            businessCheck: changedBinding,
          });
          expect(editableCheckSettings(changedBinding)).toEqual(settings);
        } else {
          expect(() => applyFlowChanges(base, patch)).toThrow('invalidInput');
        }
      }

      for (const invalid of [
        { ...nameChange, businessCheck: { id: otherId, version: 1 } },
        { checkSettings: { id: otherId, requireReleaseDate: true } },
        { checkSettings: { version: 2, requireReleaseDate: true } },
        { checkSettings: { requireReleaseDate: 'true' } },
        { checkSettings: { requireReleaseDate: 1 } },
        { checkSettings: { requireReleaseDate: null } },
        { checkSettings: null },
        { checkSettings: {} },
      ]) {
        expect(flowChanges.safeParse(invalid).success).toBe(false);
        expect(() => applyFlowChanges(base, invalid)).toThrow('invalidInput');
      }
      const incompatibleView = flowChanges.parse({
        sourceSettings: { akView: '4' },
      });
      expect(() => applyFlowChanges(base, incompatibleView)).toThrow(
        'invalidInput',
      );
      const unbound = flowDefinition.parse({
        ...base,
        businessCheck: undefined,
      });
      const unboundBefore = structuredClone(unbound);
      expect(editableCheckSettings(unbound.businessCheck)).toBeUndefined();
      expect(() =>
        applyFlowChanges(unbound, {
          ...nameChange,
          checkSettings: { requireReleaseDate: true },
        }),
      ).toThrow('invalidInput');
      expect(unbound).toEqual(unboundBefore);
      expect(base).toEqual(original);
    },
  );
});

describe('Coding 06 source variants', () => {
  it.each(alternativeIdCases)(
    'recognizes independent synthetic identifiers for $id',
    async ({ id, rename, ...assertion }) => {
      const example = practiceCases[id];
      const replacements = new Map(Object.entries(rename));
      const source = JSON.stringify(example.source, (_key, value: unknown) =>
        typeof value === 'string' ? (replacements.get(value) ?? value) : value,
      );
      const report = await reviewEvidence({ id, version: 1 }, source);
      expect(report?.review.branch).toBe(example.branch);
      if ('expected' in assertion)
        expect(values(report)).toMatchObject(assertion.expected);
      if ('reference' in assertion)
        expect(report?.review.references).toContain(assertion.reference);
    },
  );

  it.each(ids)('withholds %s when required evidence is removed', async (id) => {
    const source = JSON.stringify(
      practiceCases[id].source,
      (key, value: unknown) =>
        key === requiredEvidence[id] ? undefined : value,
    );
    await expect(
      reviewEvidence({ id, version: 1 }, source),
    ).resolves.toBeUndefined();
  });

  it.each(ids)('recomputes %s from changed source evidence', async (id) => {
    const example = practiceCases[id];
    const changed = changedInputs[id];
    const initial = await check(id, example.source);
    const amended = await check(id, { ...example.source, ...changed.patch });
    expect(amended?.review.branch).toBe(changed.branch);
    expect(amended?.review.digest).not.toBe(initial?.review.digest);
    expect(values(amended)).toMatchObject(changed.expected);
    expect(values(amended)).not.toEqual(values(initial));
  });

  it('lets the stored setting control whether a missing project release date blocks the check', async () => {
    const id = 'demometal-project';
    const example = practiceCases[id].source;
    const mandatory = await check(
      id,
      { ...example, requireApprovalDate: false },
      { requireReleaseDate: true },
    );
    expect(mandatory?.review.branch).toBe('project-approval-date-missing');
    expect(values(mandatory)).not.toHaveProperty('openQuantity');
    const voluntary = await check(
      id,
      { ...example, requireApprovalDate: true },
      { requireReleaseDate: false },
    );
    expect(voluntary?.review.branch).toBe('project-quantity-question');

    const approval = { date: '2025-06-03', ref: 'Zeichnung-Freigabe-11' };
    const withApproval = await check(
      id,
      {
        ...example,
        projects: [
          {
            companyId: 'Nord',
            drawingNumber: 'Z42',
            revision: 'C',
            number: 'P1',
            date: '2025-06-04',
            status: 'open',
            ref: 'V1',
            approval,
            openQuantity: 0,
          },
        ],
      },
      { requireReleaseDate: true },
    );
    expect(withApproval?.review.branch).toBe('project-matched');
    expect(withApproval?.review.references).toContain(approval.ref);
    expect(values(withApproval)).toMatchObject({
      approvalDate: approval.date,
      openQuantity: 0,
    });
  });
});

describe('Coding 06 campaign and commercial counterexamples', () => {
  it.each([
    ['inquiry', 'paused'],
    ['interest', 'paused'],
    ['personalReply', 'paused'],
    ['optOut', 'blocked'],
    ['permanentFailure', 'blocked'],
  ])(
    'moves an unconfirmed %s from review to %s only on confirmation',
    async (kind, branch) => {
      const reply = { ...newAccount, messageId: 'M422', kind };
      const report = await check('akquise-ruecklauf', {
        ...newAccount,
        replies: [
          { ...reply, confirmed: false },
          { ...reply, confirmed: true },
          { ...reply, confirmed: true },
        ],
      });
      expect(report?.review.branch).toBe(branch);
      expect(report?.review.references).toEqual(['M422']);
      expect(values(report)).toEqual({
        steps: [
          { state: 'review', count: 0 },
          { state: branch, count: 1 },
          { state: branch, count: 1 },
        ],
      });
    },
  );

  it.each([
    ['before', '2026-04-22T13:00:00Z', 10, 6],
    ['after', '2026-05-07T13:00:00Z', 0, 16],
  ] as const)(
    'uses only cancellations effective %s the cutoff',
    async (_date, at, cancelled, open) => {
      const report = await check('np-calloff', {
        ...calloffInput,
        lines: calloffInput.lines.map((line) =>
          line.lineId === '03'
            ? { ...line, cancellation: { quantity: 10, at, ref: 'cancel-3' } }
            : line,
        ),
      });
      expect(report?.review.branch).toBe('open');
      expect(values(report)).toMatchObject({
        positions: [
          expect.objectContaining({ lineId: '01' }),
          expect.objectContaining({ lineId: '02' }),
          { lineId: '03', received: 6, cancelled, open, unbilled: 6 },
        ],
      });
      expect(report?.review.references?.includes('cancel-3')).toBe(
        cancelled > 0,
      );
    },
  );

  it('withholds quantities on a unit conflict without affecting other positions', async () => {
    const report = await check('np-calloff', {
      ...calloffInput,
      documents: calloffInput.documents.map((doc) =>
        doc.id.startsWith('slip-2')
          ? { ...doc, original: '02 12000 kg 2026-05-03' }
          : doc,
      ),
    });
    expect(report?.review.branch).toBe('clarification');
    expect(values(report)).toMatchObject({
      positions: [
        { lineId: '01', received: 22, open: 0, unbilled: 0 },
        { lineId: '02', received: null, open: null, unbilled: null },
        { lineId: '03', received: 6, open: 0, cancelled: 16 },
      ],
    });
  });

  it.each([
    {
      description: 'arrival after the cutoff',
      patch: { received: '2026-05-07T10:00:00Z' },
    },
    {
      description: 'invoice date after the cutoff',
      patch: { original: '01 22 t 2026-05-07' },
    },
  ])(
    'excludes the notice and invoice quantity with $description',
    async ({ patch }) => {
      const report = await check('np-calloff', {
        ...calloffInput,
        documents: calloffInput.documents.map((doc) =>
          doc.id === 'invoice-1'
            ? { ...doc, ...patch }
            : doc.id === 'avis'
              ? { ...doc, original: '02 500 t 2026-05-05' }
              : doc,
        ),
      });
      expect(report?.review.branch).toBe('open');
      expect(report?.review.references).not.toContain('avis');
      expect(report?.review.references).not.toContain('invoice-1');
      expect(values(report)).toMatchObject({
        positions: [
          { lineId: '01', received: 22, open: 0, unbilled: 22 },
          { lineId: '02', received: 12, open: 10, unbilled: 12 },
          { lineId: '03', received: 6, cancelled: 16 },
        ],
      });
    },
  );

  it.each([
    {
      at: priceInput.at,
      conditions: [],
      branch: 'compared',
      selection: 'a1',
      perUnit: '438.50',
    },
    {
      at: priceInput.at,
      conditions: ['three-trucks'],
      branch: 'compared',
      selection: 'b1',
      perUnit: '432.25',
    },
    {
      at: '2026-04-30T12:00:00Z',
      conditions: [],
      branch: 'conditions-unconfirmed',
      selection: null,
      perUnit: null,
    },
  ])(
    'only returns the internally evidenced price for $at and $conditions',
    async ({ at, conditions, branch, selection, perUnit }) => {
      const report = await check('np-antwort', {
        ...priceInput,
        at,
        conditions,
      });
      expect(report?.review.branch).toBe(branch);
      expect(report?.text).toMatch(/^Interne Prüfung/u);
      expect(values(report)).toMatchObject({
        internalSelection: selection,
        perUnit,
        customerDraft: null,
      });
      if (selection === null)
        expect(report?.review.references).toEqual([priceInput.orderId, 'b1']);
    },
  );
});

describe('Coding 06 conflicting and ambiguous evidence', () => {
  it.each(['demometal-employer', 'demometal-follow-up'] as const)(
    'uses only the confirmed objection for %s',
    async (id) => {
      const report = await check(id, practiceCases[id].source);
      expect(report?.review.references).toEqual(['W4']);
      expect(values(report)).toMatchObject({
        contactStop: { blocked: true, ref: 'W4' },
      });
    },
  );

  it('keeps an unresolved reply open after resolving a different one', async () => {
    const unresolved = {
      ...newAccount,
      messageId: 'M6',
      confirmed: false,
      kind: 'ambiguous',
    };
    const confirmed = {
      ...newAccount,
      messageId: 'M7',
      confirmed: true,
      kind: 'interest',
    };
    const report = await check('akquise-ruecklauf', {
      ...newAccount,
      replies: [unresolved, confirmed],
    });
    expect(report?.review.branch).toBe('review');
    expect(values(report)).toEqual({
      steps: [
        { state: 'review', count: 0 },
        { state: 'review', count: 1 },
      ],
    });
  });

  it('withholds conflicting classifications of the same campaign reply', async () => {
    const reply = { ...newAccount, messageId: 'M7', confirmed: true };
    await expect(
      check('akquise-ruecklauf', {
        ...newAccount,
        replies: [
          { ...reply, kind: 'interest' },
          { ...reply, kind: 'permanentFailure' },
        ],
      }),
    ).resolves.toBeUndefined();
  });

  it('asks for travel evidence when a confirmed local travel time is unavailable', async () => {
    const report = await check('np-visit-change', {
      ...practiceCases['np-visit-change'].source,
      travel: [],
    });
    expect(report?.review.branch).toBe('clarification');
    expect(values(report)).toMatchObject({
      missingTravel: [{ from: 'A', to: 'B' }],
      alternatives: [],
    });
    expect(values(report)).not.toHaveProperty('earliestStart');
  });

  it('withholds a batch match when the confirmed document version is missing', async () => {
    await expect(
      check('np-batch', {
        ...practiceCases['np-batch'].source,
        confirmedVersion: {
          documentId: 'Z4',
          version: 'v2',
          reference: 'version-Z4-2',
        },
      }),
    ).resolves.toBeUndefined();
  });

  it('withholds the calloff result when the same original document ID and version disagree', async () => {
    await expect(
      check('np-calloff', {
        ...calloffInput,
        documents: [
          ...calloffInput.documents,
          { ...calloffInput.documents[0], original: '01 21 t 2026-04-24' },
        ],
      }),
    ).resolves.toBeUndefined();
  });
});

it('checks price evidence identity before the date filter, retaining one identical copy', async () => {
  const original = priceInput.offers[0];
  const baseline = await check('np-antwort', priceInput);
  const same = await check('np-antwort', {
    ...priceInput,
    offers: [...priceInput.offers, original],
  });
  expect(values(same)).toEqual(values(baseline));
  const conflicting = {
    ...original,
    from: '2026-03-01T00:00:00Z',
    until: '2026-03-02T00:00:00Z',
  };
  await expect(
    check('np-antwort', {
      ...priceInput,
      offers: [...priceInput.offers, conflicting],
    }),
  ).resolves.toBeUndefined();
});
