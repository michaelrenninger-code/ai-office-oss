// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { OfficeModelSetupResult } from '../../server/providers/crm/office-model-setup.js';
import {
  type officeProfileField,
  profileModelForReader,
} from '../../server/providers/crm/office-profile.js';
import { officeModelLifecycleFixture } from './office-model-lifecycle-fixture.js';

type Fixture = Awaited<ReturnType<typeof officeModelLifecycleFixture>>;
const fixtures: Fixture[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
async function fixture(
  ...args: Parameters<typeof officeModelLifecycleFixture>
) {
  const f = await officeModelLifecycleFixture(...args);
  fixtures.push(f);
  return f;
}

async function data<T = unknown>(response: Response): Promise<T> {
  const body = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  return JSON.parse(body).data as T;
}

async function preview(f: Fixture, plan: unknown) {
  const cli = await f.cli(plan);
  expect(cli.json()).toMatchObject({
    ok: true,
    status: 'success-noop',
    result: { status: 'preview' },
  });
  return (cli.result as OfficeModelSetupResult).approval;
}
async function apply(f: Fixture, plan: unknown, approval?: string) {
  const cli = await f.cli(plan, approval ?? (await preview(f, plan)));
  expect(cli.json()).toMatchObject({ ok: true, result: { status: 'applied' } });
}
type Review = { reviewId: string; tariff: string; ceiling: string };
const v1 = { version: 'v1', input: '2', output: '5' };
const v2 = { version: 'v2', input: '3', output: '8' };

type Field = z.infer<typeof officeProfileField>;
type FormulaProfile = NonNullable<Parameters<Fixture['operator']>[1]>;
type FormulaCase = 'valid' | 'missing' | 'text' | 'divisionByZero' | 'finance';

function formulaProfile(kind: FormulaCase = 'valid') {
  const left = randomUUID();
  const right = randomUUID();
  const fieldId = randomUUID();
  const other = randomUUID();
  const text = randomUUID();
  const tableId = randomUUID();
  const hidden = randomUUID();
  const reference = {
    tableId,
    fieldId:
      kind === 'missing' ? randomUUID() : kind === 'text' ? text : fieldId,
  };
  const options = {
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue: '',
    visible: ['Vertrieb', 'Leitung'],
    legacy: false,
  } satisfies NonNullable<Field['options']>;
  const formula = {
    version: 1,
    operator: kind === 'divisionByZero' ? 'divide' : 'multiply',
    left,
    right,
    result: 'decimal',
    unit: 't',
    precision: 0,
    rounding: 'halfAwayFromZero',
  } satisfies NonNullable<NonNullable<Field['options']>['formula']>;
  const profile: FormulaProfile = {
    fields: [reference],
    tables: [
      {
        id: tableId,
        name: 'Synthetic quantity table',
        kind: 'Tabelle',
        fields: [
          {
            id: left,
            name: 'SYNTHETIC_MULTIPLICAND',
            type: 'Dezimalzahl',
            read: true,
            write: true,
            options: {
              ...options,
              fieldEN: kind === 'finance' ? 'case.minor' : '',
              recordValue: '499.95',
              measure: {
                version: 1,
                original: 'kg',
                display: 'kg',
                precision: 2,
              },
            },
          },
          {
            id: right,
            name: 'SYNTHETIC_MULTIPLIER',
            type: 'Ganzzahl',
            read: true,
            write: true,
            options: {
              ...options,
              recordValue: kind === 'divisionByZero' ? '0' : '2',
            },
          },
          {
            id: fieldId,
            name: 'Exact synthetic mass',
            type: 'Formel',
            read: true,
            write: false,
            options: { ...options, formula },
          },
          {
            id: other,
            name: 'SYNTHETIC_UNSELECTED_FORMULA',
            type: 'Formel',
            read: true,
            write: false,
            options: { ...options, formula: { ...formula, precision: 4 } },
          },
          {
            id: text,
            name: 'SYNTHETIC_TEXT_FIELD',
            type: 'Text',
            read: true,
            write: true,
            options: { ...options, recordValue: 'SYNTHETIC_TEXT_VALUE' },
          },
          {
            id: hidden,
            name: 'SYNTHETIC_HIDDEN_FINANCE',
            type: 'Betrag',
            read: true,
            write: true,
            options: {
              ...options,
              fieldEN: 'case.minor',
              recordValue: '44556677',
            },
          },
        ],
      },
    ],
  };
  return {
    profile,
    reference,
    operands: { left, right, text },
    excluded: [
      left,
      right,
      other,
      text,
      hidden,
      '499.95',
      '44556677',
      'SYNTHETIC_MULTIPLICAND',
      'SYNTHETIC_MULTIPLIER',
      'SYNTHETIC_UNSELECTED_FORMULA',
      'SYNTHETIC_TEXT_FIELD',
      'SYNTHETIC_TEXT_VALUE',
      'SYNTHETIC_HIDDEN_FINANCE',
    ],
  };
}

function recordFormulaProfile() {
  const { profile, reference, operands, excluded } = formulaProfile('finance');
  const recordId = randomUUID();
  const name = 'SYNTHETIC_PRIVATE_BUSINESS_ROW';
  const values = {
    [operands.left]: '166.55',
    [operands.right]: '6',
    [operands.text]: 'SYNTHETIC_PRIVATE_BUSINESS_CELL',
  };
  return {
    profile: {
      ...profile,
      fields: [{ ...reference, recordId }],
      tables: profile.tables.map((table) => ({
        ...table,
        kind: 'Eigene Tabelle',
      })),
      tableActions: 'Tabelle lesen, Anhänge, Preis',
    },
    reference,
    record: { id: recordId, name, tableId: reference.tableId, values },
    operands,
    excluded: [
      ...excluded,
      recordId,
      name,
      values[operands.left],
      values[operands.text],
      reference.tableId,
      reference.fieldId,
    ],
  };
}

type Operator = Awaited<ReturnType<Fixture['operator']>>;
type ExactResult = { unit: string; numerator: string; denominator: string };
type Report = {
  rows: {
    recordId: string;
    recordRevision: number;
    fieldId: string;
    result: ExactResult & { ok: boolean; value: string; rounded: boolean };
  }[];
};
type FormulaReview = Review & {
  formulaInputs: (ExactResult & { reference: string; name: string })[];
};

async function reportedRecordFormula(
  operator: Operator,
  { reference, record }: ReturnType<typeof recordFormulaProfile>,
) {
  const report = await data<Report>(
    await operator.formulaReport(record.tableId, record.id),
  );
  const row = report.rows.find(({ fieldId }) => fieldId === reference.fieldId);
  expect(row?.recordId).toBe(record.id);
  if (!row) throw new Error('Missing selected record formula in report');
  return row;
}

it.each([
  { startView: 9, dialog: false },
  { startView: 16, dialog: false },
  { startView: 16, dialog: true },
] as const)(
  'reviews and sends the exact report result in view $startView (dialog=$dialog)',
  async (placement) => {
    const f = await fixture();
    const formula = recordFormulaProfile();
    const operator = await f.operator('first', {
      ...formula.profile,
      ...placement,
    });
    await operator.seedRecord(
      formula.record,
      {},
      placement.dialog ? 'selected' : undefined,
    );
    // A second row in the same scope and table must never become model context.
    const otherRow = {
      ...formula.record,
      id: randomUUID(),
      name: 'SYNTHETIC_OTHER_BUSINESS_ROW',
      values: { ...formula.record.values, [formula.operands.left]: '500.01' },
    };
    await operator.seedRecord(otherRow);
    const { result } = await reportedRecordFormula(operator, formula);
    expect(result).toEqual({
      ok: true,
      value: '1',
      rounded: true,
      unit: 't',
      numerator: '9993',
      denominator: '10000',
    });
    await apply(f, operator.plan('first', v1));
    const request = 'Synthetic record formula request';
    const run = await operator.open(request);
    const review = await data<FormulaReview>(await operator.review(run));
    const { unit, numerator, denominator } = result;
    expect(review.formulaInputs).toEqual([
      {
        reference: expect.stringMatching(/^[a-f0-9]{24}$/u),
        name: 'Synthetic quantity table · Exact synthetic mass',
        unit,
        numerator,
        denominator,
      },
    ]);
    expect(await data(await operator.charge(run))).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(await data(await operator.submit(run, review.reviewId))).toEqual({
      status: 'ready',
      text: 'Synthetic manual proposal',
    });
    expect(f.calls).toHaveLength(1);
    const { prompt, system } = f.calls[0].call;
    const company = {
      name: 'SYNTHETIC_LIFECYCLE_COMPANY_first',
      city: 'Synthetic city',
    };
    expect(JSON.parse(JSON.parse(prompt).input)).toEqual({
      request,
      entity: 'companies',
      context: company,
      targets: [company],
      formulaInputs: review.formulaInputs,
    });
    const privateValues = [
      ...formula.excluded,
      otherRow.id,
      otherRow.name,
      otherRow.values[formula.operands.left],
    ];
    for (const token of privateValues)
      expect(JSON.stringify(review)).not.toContain(token);
    const modelInput = JSON.stringify({ prompt, system });
    for (const token of [
      ...privateValues,
      run.request.context.id,
      run.request.profileId,
    ])
      expect(modelInput).not.toContain(token);
    expect(await data(await operator.charge(run))).toMatchObject({
      status: 'settled',
      charged: '7',
    });
  },
);

it('blocks a formula linked to another readable company in the same mandate', async () => {
  const f = await fixture();
  const formula = recordFormulaProfile();
  const operator = await f.operator('first', formula.profile);
  await operator.seedRecord(formula.record, {}, 'other');
  expect((await reportedRecordFormula(operator, formula)).result.ok).toBe(true);
  await apply(f, operator.plan('first', v1));
  const baseline = await f.ledger();
  const { response } = await operator.start('Synthetic mismatched company');
  expect(response.status).toBe(403);
  expect(await f.ledger()).toEqual(baseline);
  expect(f.calls).toHaveLength(0);
});

it.each(['ownerId', 'profileId', 'scopeId', 'tableId', 'missing'] as const)(
  'blocks an exact binding outside the current record scope (%s)',
  async (mismatch) => {
    const f = await fixture();
    const formula = recordFormulaProfile();
    const operator = await f.operator('first', formula.profile);
    if (mismatch === 'tableId')
      await operator.seedRecord({ ...formula.record, tableId: randomUUID() });
    else if (mismatch !== 'missing')
      await operator.seedRecord(formula.record, { [mismatch]: randomUUID() });
    await apply(f, operator.plan('first', v1));
    expect(
      (await operator.formulaReport(formula.record.tableId, formula.record.id))
        .status,
    ).toBe(403);
    const baseline = await f.ledger();
    const { response } = await operator.start('Synthetic inaccessible record');
    expect(response.status).toBe(403);
    const body = await response.text();
    for (const token of formula.excluded) expect(body).not.toContain(token);
    expect(await f.ledger()).toEqual(baseline);
    expect(f.calls).toHaveLength(0);
  },
);

it('requires an explicit record binding when a business table already has records', async () => {
  const f = await fixture();
  const formula = recordFormulaProfile();
  const operator = await f.operator('first', {
    ...formula.profile,
    fields: [formula.reference],
  });
  await operator.seedRecord(formula.record);
  expect((await reportedRecordFormula(operator, formula)).result.ok).toBe(true);
  await apply(f, operator.plan('first', v1));
  const baseline = await f.ledger();
  const { response } = await operator.start('Synthetic unbound business table');
  expect(response.status).toBe(403);
  expect(await f.ledger()).toEqual(baseline);
  expect(f.calls).toHaveLength(0);
});

it('invalidates reviewed record input when both operands change but the exact result stays the same', async () => {
  const f = await fixture();
  const formula = recordFormulaProfile();
  const operator = await f.operator('first', formula.profile);
  await operator.seedRecord(formula.record);
  await apply(f, operator.plan('first', v1));
  const run = await operator.open('Synthetic reviewed record');
  const review = await data<FormulaReview>(await operator.review(run));
  expect(review.formulaInputs).toHaveLength(1);
  const before = await reportedRecordFormula(operator, formula);
  const baseline = await f.ledger();
  await operator.reviseRecord({
    ...formula.record,
    values: {
      ...formula.record.values,
      [formula.operands.left]: '333.10',
      [formula.operands.right]: '3',
    },
  });
  const after = await reportedRecordFormula(operator, formula);
  expect(after.recordRevision).toBe(before.recordRevision + 1);
  expect(after.result).toEqual(before.result);
  expect(await data(await operator.review(run))).toBeNull();
  expect(await data(await operator.submit(run, review.reviewId))).toEqual({
    status: 'blocked',
  });
  expect(await data(await operator.charge(run))).toBeNull();
  expect(await f.ledger()).toEqual(baseline);
  expect(f.calls).toHaveLength(0);
});

it.each([
  ['price', 'Tabelle lesen, Anhänge'],
  ['table-read', 'Anhänge, Preis'],
])(
  'blocks a reviewed record after %s access is withdrawn before the SDK call',
  async (_, rights) => {
    const f = await fixture();
    const formula = recordFormulaProfile();
    const operator = await f.operator('first', formula.profile);
    await operator.seedRecord(formula.record);
    await apply(f, operator.plan('first', v1));
    const run = await operator.open('Synthetic record with withdrawn access');
    const review = await data<FormulaReview>(await operator.review(run));
    expect(review.formulaInputs).toHaveLength(1);
    await operator.setProfileActions(rights);
    const baseline = await f.ledger();
    expect(await data(await operator.review(run))).toBeNull();
    expect(await data(await operator.submit(run, review.reviewId))).toEqual({
      status: 'blocked',
    });
    expect(await data(await operator.charge(run))).toBeNull();
    expect(await f.ledger()).toEqual(baseline);
    expect(f.calls).toHaveLength(0);
  },
);

it.each([
  ['price', 'Tabelle lesen, Anhänge'],
  ['table-read', 'Anhänge, Preis'],
  ['native-price', 'Tabelle lesen, Anhänge'],
])(
  'withholds output after %s access is withdrawn during the SDK call',
  async (kind, rights) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const answer = 'SYNTHETIC_WITHDRAWN_RECORD_FORMULA_OUTPUT';
    const f = await fixture(async () => {
      entered.resolve();
      await release.promise;
      return answer;
    });
    const formula =
      kind === 'native-price' ? nativeRevenueProfile() : recordFormulaProfile();
    const operator = await f.operator('first', {
      ...formula.profile,
      startView: 16,
      dialog: true,
    });
    await operator.seedRecord(
      formula.record,
      {},
      kind === 'native-price' ? 'selected' : undefined,
    );
    await apply(f, operator.plan('first', v1));
    const run = await operator.open('Synthetic in-flight record');
    const review = await data<FormulaReview>(await operator.review(run));
    expect(review.formulaInputs).toHaveLength(1);
    const response = operator.submit(run, review.reviewId);
    try {
      expect(
        await Promise.race([
          entered.promise.then(() => 'entered'),
          response.then(() => 'returned'),
        ]),
      ).toBe('entered');
      expect(await data(await operator.charge(run))).toMatchObject({
        status: 'reserved',
      });
      await operator.setProfileActions(rights);
    } finally {
      release.resolve();
      await response;
    }
    expect(await data(await response)).toEqual({ status: 'blocked' });
    expect(await data(await operator.review(run))).toBeNull();
    expect(f.calls).toHaveLength(1);
    const entries = (await f.ledger()).filter(
      ({ kind }) => kind === 'cost-receipt',
    );
    expect(entries).toHaveLength(2);
    expect(JSON.stringify(entries)).not.toContain(answer);
  },
);

it('reviews and dispatches only the selected exact formula value alongside separately selected company data', async () => {
  const f = await fixture();
  const { profile, reference, excluded } = formulaProfile();
  const reader = profileModelForReader(
    { tables: profile.tables, receipts: [] },
    false,
    { canReadTables: true, role: 'Leser' },
  );
  expect(reader.formulaResults?.[reference.fieldId]).toEqual({
    ok: true,
    value: '1',
    rounded: true,
    unit: 't',
    numerator: '9999',
    denominator: '10000',
  });
  const operator = await f.operator('first', profile);
  await apply(f, operator.plan('first', v1));
  const run = await operator.open('Synthetic formula request');
  const baseline = await f.ledger();
  const review = await data<
    Review & { formulaInputs: { reference: string }[] }
  >(await operator.review(run));
  const expected = [
    {
      reference: review.formulaInputs?.[0]?.reference,
      name: 'Synthetic quantity table · Exact synthetic mass',
      unit: 't',
      numerator: '9999',
      denominator: '10000',
    },
  ];
  expect(expected[0].reference).toMatch(/^[a-f0-9]{24}$/u);
  expect(review.formulaInputs).toEqual(expected);
  expect(review).toMatchObject({
    tariff: 'v1',
    ceiling: '8500',
    name: 'SYNTHETIC_LIFECYCLE_COMPANY_first',
    city: 'Synthetic city',
  });
  const privateValues = [...excluded, reference.tableId, reference.fieldId];
  for (const token of privateValues)
    expect(JSON.stringify(review)).not.toContain(token);

  expect(await operator.proposalWithoutReview(run)).toEqual({
    status: 'blocked',
  });
  const injected = await operator.rawProposal({
    ...run,
    reviewId: review.reviewId,
    confirm: true,
    formulaInputs: [{ ...expected[0], numerator: '12345' }],
  });
  expect(injected.status).toBe(400);
  expect(await data(await operator.charge(run))).toBeNull();
  expect(await f.ledger()).toEqual(baseline);
  expect(f.calls).toHaveLength(0);

  expect(await data(await operator.submit(run, review.reviewId))).toEqual({
    status: 'ready',
    text: 'Synthetic manual proposal',
  });
  expect(f.calls).toHaveLength(1);
  const prompt = f.calls[0].call.prompt;
  const company = {
    name: 'SYNTHETIC_LIFECYCLE_COMPANY_first',
    city: 'Synthetic city',
  };
  expect(JSON.parse(JSON.parse(prompt).input)).toEqual({
    request: 'Synthetic formula request',
    entity: 'companies',
    context: company,
    targets: [company],
    formulaInputs: expected,
  });
  for (const token of privateValues) expect(prompt).not.toContain(token);
  expect(await data(await operator.charge(run))).toMatchObject({
    status: 'settled',
    charged: '7',
  });
});

it.each([
  ['missing reference', 'missing', false],
  ['non-formula text field', 'text', false],
  ['division by zero', 'divisionByZero', false],
  ['hidden finance operand', 'finance', false],
  ['same formula under a different mandate', 'valid', true],
] as const)(
  'blocks opening a formula run with %s before billing or SDK access',
  async (_, kind, otherMandate) => {
    const f = await fixture();
    const { profile, reference, excluded } = formulaProfile(kind);
    const operator = await f.operator('first', { ...profile, otherMandate });
    await apply(f, operator.plan('first', v1));
    const baseline = await f.ledger();
    const { response } = await operator.start(
      'Synthetic inaccessible formula request',
    );
    expect(response.status).toBe(403);
    const body = await response.text();
    for (const token of [
      'Exact synthetic mass',
      reference.fieldId,
      ...excluded,
    ])
      expect(body).not.toContain(token);
    expect(await f.ledger()).toEqual(baseline);
    expect(f.calls).toHaveLength(0);
  },
);

it('stops a reviewed formula proposal before dispatch when just the operand permission is withdrawn', async () => {
  const f = await fixture();
  const operator = await f.operator('first', {
    ...formulaProfile('finance').profile,
    tableActions: 'Tabelle lesen, Anhänge, Preis',
  });
  await apply(f, operator.plan('first', v1));
  const run = await operator.open('Synthetic withdrawn formula request');
  const review = await data<Review>(await operator.review(run));
  expect(review.reviewId).toBeTruthy();
  await operator.setProfileActions('Tabelle lesen, Anhänge');
  const baseline = await f.ledger();
  expect(await data(await operator.review(run))).toBeNull();
  expect(await data(await operator.submit(run, review.reviewId))).toEqual({
    status: 'blocked',
  });
  expect(await data(await operator.charge(run))).toBeNull();
  expect(await f.ledger()).toEqual(baseline);
  expect(f.calls).toHaveLength(0);
});

it('withholds model output when the formula profile is withdrawn during the SDK call', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const answer = 'SYNTHETIC_WITHDRAWN_FORMULA_OUTPUT';
  const f = await fixture(async () => {
    entered.resolve();
    await release.promise;
    return answer;
  });
  const operator = await f.operator('first', formulaProfile().profile);
  await apply(f, operator.plan('first', v1));
  const run = await operator.open('Synthetic in-flight formula request');
  const review = await data<Review>(await operator.review(run));
  const response = operator.submit(run, review.reviewId);
  try {
    expect(
      await Promise.race([
        entered.promise.then(() => 'entered'),
        response.then(() => 'returned'),
      ]),
    ).toBe('entered');
    expect(await data(await operator.charge(run))).toMatchObject({
      status: 'reserved',
    });
    await operator.withdrawProfile();
  } finally {
    release.resolve();
    await response;
  }
  expect(await data(await response)).toEqual({ status: 'blocked' });
  expect(await data(await operator.review(run))).toBeNull();
  expect(f.calls).toHaveLength(1);
  const entries = (await f.ledger()).filter(
    ({ kind }) => kind === 'cost-receipt',
  );
  expect(entries).toHaveLength(2);
  expect(JSON.stringify(entries)).not.toContain(answer);
});

it('uses CLI setup in native readiness, consent, dispatch and billing across repricing, provider switch and revocation', async () => {
  const f = await fixture();
  const operator = await f.operator('first');
  const firstRun = await operator.open('Synthetic first request');
  expect(await data(await operator.readiness(firstRun))).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  expect(await data(await operator.charge(firstRun))).toBeNull();

  const firstPlan = operator.plan('first', v1);
  const oldSettings = await f.settings();
  const oldLedger = await f.ledger();
  const approval = await preview(f, firstPlan);
  expect(await f.settings()).toEqual(oldSettings);
  expect(await f.ledger()).toEqual(oldLedger);
  expect(f.calls).toHaveLength(0);
  await apply(f, firstPlan, approval);

  const configuredLedger = await f.ledger();
  expect(await data(await operator.readiness(firstRun))).toMatchObject({
    status: 'configured',
    priceVersion: 'v1',
    providerProof: 'unverified',
    declaredRegion: 'local-test',
    budget: 'withinLimitsAtCheck',
  });
  const firstReview = await data<Review>(await operator.review(firstRun));
  expect(firstReview).toMatchObject({ tariff: 'v1', ceiling: '8500' });
  expect(await f.ledger()).toEqual(configuredLedger);
  expect(f.calls).toHaveLength(0);
  expect(
    await data(await operator.submit(firstRun, firstReview.reviewId)),
  ).toEqual({
    status: 'ready',
    text: 'Synthetic manual proposal',
  });
  expect(await f.ledger()).not.toEqual(configuredLedger);
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0].endpoint).toBe('first');
  expect(f.calls[0].call.prompt).toContain('Synthetic first request');

  const charge = {
    status: 'settled',
    maximum: '8500',
    charged: '7',
    priceVersion: 'v1',
  };
  expect(await data(await operator.charge(firstRun))).toEqual(charge);
  const firstBilled = await f.ledger();
  expect(
    await data(await operator.submit(firstRun, firstReview.reviewId)),
  ).toEqual({ status: 'replay' });
  expect(await f.ledger()).toEqual(firstBilled);
  expect(f.calls).toHaveLength(1);

  const secondRun = await operator.open('Synthetic revised request');
  const stalePrice = await data<Review>(await operator.review(secondRun));
  const priceConflict = await f.cli(
    operator.plan('first', { ...v1, input: '3' }),
  );
  expect(priceConflict.json()).toMatchObject({
    ok: false,
    error: { code: 'PRICE_CONFLICT' },
  });
  await apply(f, operator.plan('first', v2));
  expect(
    await data(await operator.submit(secondRun, stalePrice.reviewId)),
  ).toEqual({ status: 'blocked' });
  expect(await data(await operator.charge(secondRun))).toBeNull();
  const beforeSwitch = await data<Review>(await operator.review(secondRun));
  expect(beforeSwitch).toMatchObject({ tariff: 'v2', ceiling: '12800' });
  expect(f.calls).toHaveLength(1);

  await apply(f, operator.plan('second', v2));
  expect(await data(await operator.readiness(secondRun))).toMatchObject({
    status: 'configured',
    priceVersion: 'v2',
    providerProof: 'unverified',
  });
  expect(
    await data(await operator.submit(secondRun, beforeSwitch.reviewId)),
  ).toEqual({ status: 'blocked' });
  const newReview = await data<Review>(await operator.review(secondRun));
  expect(newReview.reviewId).not.toBe(beforeSwitch.reviewId);
  expect(
    await data(await operator.submit(secondRun, newReview.reviewId)),
  ).toEqual({
    status: 'ready',
    text: 'Synthetic manual proposal',
  });
  expect(f.calls.map(({ endpoint }) => endpoint)).toEqual(['first', 'second']);
  expect(await data(await operator.charge(secondRun))).toEqual({
    status: 'settled',
    maximum: '12800',
    charged: '11',
    priceVersion: 'v2',
  });
  expect(await data(await operator.charge(firstRun))).toEqual(charge);

  const unused = await operator.open('Synthetic unsubmitted request');
  const revokedReview = await data<Review>(await operator.review(unused));
  await apply(f, operator.revoke);
  expect(await data(await operator.readiness(unused))).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  const revokedLedger = await f.ledger();
  expect(
    await data(await operator.submit(unused, revokedReview.reviewId)),
  ).toEqual({ status: 'blocked' });
  expect(
    await data(await operator.submit(secondRun, newReview.reviewId)),
  ).toEqual({ status: 'blocked' });
  expect(await data(await operator.charge(unused))).toBeNull();
  expect(await data(await operator.charge(firstRun))).toEqual(charge);
  expect(await f.ledger()).toEqual(revokedLedger);
  expect(f.calls).toHaveLength(2);
  expect((await f.cli(firstPlan, approval)).json()).toMatchObject({
    ok: false,
    error: { code: 'SETUP_CONFLICT' },
  });
});

it('admits only one of two separately authorized users when a shared daily ceiling covers one turn', async () => {
  let release!: () => void;
  const providerGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const providerEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const f = await fixture(async () => {
    entered();
    await providerGate;
    return 'Synthetic shared budget proposal';
  });
  const first = await f.operator('first');
  const second = await f.operator('second');
  await apply(f, first.plan('first', v1, '8500'));
  await apply(f, second.plan('first', v1, '8500'));
  const firstRun = await first.open('Synthetic first budget request');
  const secondRun = await second.open('Synthetic second budget request');
  const firstReview = await data<Review>(await first.review(firstRun));
  const secondReview = await data<Review>(await second.review(secondRun));
  expect(firstReview.ceiling).toBe('8500');
  expect(secondReview.ceiling).toBe('8500');

  const winningResponse = first.submit(firstRun, firstReview.reviewId);
  try {
    expect(
      await Promise.race([
        providerEntered.then(() => 'entered'),
        winningResponse.then(() => 'returned'),
      ]),
    ).toBe('entered');
    expect(f.calls).toHaveLength(1);
    expect(await data(await first.charge(firstRun))).toMatchObject({
      status: 'reserved',
    });
    expect(await data(await second.readiness(secondRun))).toMatchObject({
      status: 'blocked',
      reason: 'budgetCheck',
    });
    expect(
      await data(await second.submit(secondRun, secondReview.reviewId)),
    ).toEqual({ status: 'blocked' });
    expect(await data(await second.charge(secondRun))).toBeNull();
    expect(f.calls).toHaveLength(1);
  } finally {
    release();
    await winningResponse;
  }
  expect(await data(await winningResponse)).toEqual({
    status: 'ready',
    text: 'Synthetic shared budget proposal',
  });
  expect(await data(await first.charge(firstRun))).toMatchObject({
    status: 'settled',
    charged: '7',
  });
  const receipts = (await f.ledger()).filter(
    ({ kind }) => kind === 'cost-receipt',
  );
  expect(receipts).toHaveLength(2);
  expect(new Set(receipts.map(({ stream }) => stream)).size).toBe(1);
  expect(f.calls).toHaveLength(1);
});

it('requires native enable and refuses setup and reviewed dispatch when a disable is pending', async () => {
  const f = await fixture(undefined, { deferNativeInstall: true });
  const operator = await f.operator('first');
  const native = f.native.first;
  const services = f.native.services;
  const plan = operator.plan('first', v1);
  const run = await operator.open('Synthetic enabled service request');
  const unavailable = { ok: false, error: { code: 'MODEL_UNAVAILABLE' } };
  const cleanSettings = await f.settings();
  const cleanLedger = await f.ledger();

  expect(await services.list()).toEqual([]);
  expect((await f.cli(plan)).json()).toMatchObject(unavailable);
  await native.install(false);
  expect((await f.cli(plan)).json()).toMatchObject(unavailable);
  expect(await data(await operator.readiness(run))).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  await services.update(native.name, { enabled: true });
  expect(await data(await operator.readiness(run))).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  const staleApproval = await preview(f, plan);
  await services.update(native.name, { enabled: false });
  expect((await f.cli(plan, staleApproval)).json()).toMatchObject(unavailable);
  expect(await f.settings()).toEqual(cleanSettings);
  expect(await f.ledger()).toEqual(cleanLedger);
  expect(f.calls).toHaveLength(0);

  await services.update(native.name, { enabled: true });
  await apply(f, plan);
  expect(await data(await operator.readiness(run))).toMatchObject({
    status: 'configured',
    providerProof: 'unverified',
  });
  const review = await data<Review>(await operator.review(run));
  expect(await data(await operator.submit(run, review.reviewId))).toMatchObject(
    {
      status: 'ready',
    },
  );
  expect(f.calls).toHaveLength(1);

  const unsubmitted = await operator.open('Synthetic revoked service request');
  const revokedReview = await data<Review>(await operator.review(unsubmitted));
  const secondPlan = (await f.operator('second')).plan('first', v1);
  const setupBeforeRevocation = await preview(f, secondPlan);
  const rejectedDisable = vi
    .spyOn(services, 'update')
    .mockRejectedValueOnce(new Error('Synthetic native disable failure'));
  try {
    await f.provisionNative({ [native.title]: { enabled: false } });
  } finally {
    rejectedDisable.mockRestore();
  }
  expect(await services.list()).toMatchObject([
    { name: native.name, enabled: true },
  ]);
  const pendingSettings = await f.settings();
  const pendingLedger = await f.ledger();
  expect((await f.cli(plan)).json()).toMatchObject(unavailable);
  expect((await f.cli(secondPlan, setupBeforeRevocation)).json()).toMatchObject(
    unavailable,
  );
  expect(await data(await operator.readiness(unsubmitted))).toMatchObject({
    status: 'blocked',
  });
  expect(
    await data(await operator.submit(unsubmitted, revokedReview.reviewId)),
  ).toEqual({ status: 'blocked' });
  expect(await data(await operator.charge(unsubmitted))).toBeNull();
  expect(await f.settings()).toEqual(pendingSettings);
  expect(await f.ledger()).toEqual(pendingLedger);
  expect(f.calls).toHaveLength(1);

  await f.provisionNative();
  expect(await services.list()).toMatchObject([
    { name: native.name, enabled: false },
  ]);
  expect((await f.cli(plan)).json()).toMatchObject(unavailable);
  expect(
    await data(await operator.submit(unsubmitted, revokedReview.reviewId)),
  ).toEqual({ status: 'blocked' });
  await apply(f, operator.revoke);
  expect(await data(await operator.readiness(unsubmitted))).toMatchObject({
    status: 'blocked',
    reason: 'modelGrant',
  });
  expect(f.calls).toHaveLength(1);
});

it.each(['source', 'price', 'unchanged'])(
  'revalidates native revenue against the reviewed CRM original (%s)',
  async (mode) => {
    const f = await fixture();
    const sample = nativeRevenueProfile();
    const operator = await f.operator('first', sample.profile);
    await operator.seedRecord(sample.record, {}, 'selected');
    const { result } = await reportedRecordFormula(operator, sample);
    expect(result).toMatchObject({
      ok: true,
      unit: 'EUR',
      value: '740.70',
      numerator: '7407',
      denominator: '10',
    });
    await apply(f, operator.plan('first', v1));
    const run = await operator.open('Synthetic native test');
    const review = await data<FormulaReview>(await operator.review(run));
    expect(review.formulaInputs).toMatchObject([
      {
        unit: 'EUR',
        numerator: result.numerator,
        denominator: result.denominator,
      },
    ]);
    if (mode === 'source') await operator.reviseRevenue();
    if (mode === 'price')
      await operator.setProfileActions('Tabelle lesen, Anhänge');
    const baseline = await f.ledger();
    const response = await data(await operator.submit(run, review.reviewId));
    if (mode === 'unchanged') {
      expect(response).toMatchObject({ status: 'ready' });
      expect(f.calls).toHaveLength(1);
      const prompt = JSON.stringify(f.calls[0].call.prompt);
      for (const hidden of [
        '123.45',
        'annualRevenue',
        run.request.context.id,
        sample.record.id,
      ])
        expect(prompt).not.toContain(hidden);
    } else {
      expect(response).toEqual({ status: 'blocked' });
      expect(f.calls).toHaveLength(0);
      expect(await f.ledger()).toEqual(baseline);
    }
  },
);

function nativeRevenueProfile() {
  const sample = recordFormulaProfile();
  const target = sample.profile.tables[0].fields.find(
    (field) => field.id === sample.reference.fieldId,
  )!;
  Object.assign(target.options!.formula!, {
    left: 'crm:companies.annualRevenue',
    unit: 'EUR',
    precision: 2,
  });
  return sample;
}
