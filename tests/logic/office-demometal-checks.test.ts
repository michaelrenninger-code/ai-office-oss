import { describe, expect, it } from 'vitest';

import { demometalCheck } from '../../server/providers/crm/office-demometal-checks.js';

const person = { contactId: 'K17', companyId: 'Nord' };
const objection = {
  ...person,
  kind: 'objection',
  date: '2025-06-05',
  ref: 'W4',
};
const foreignReply = {
  ...person,
  contactId: 'K71',
  kind: 'reply',
  date: '2025-06-07',
  ref: 'W5',
};
const oldRole = {
  ...person,
  role: 'Technik',
  from: '2024-01-03',
  until: '2025-04-30',
  ref: 'R1',
};
const nextRole = {
  ...person,
  companyId: 'Süd',
  role: 'Einkauf',
  from: '2025-05-01',
  ref: 'R2',
};
const reply = { ...person, kind: 'reply', date: '2025-06-03', ref: 'W2' };
const responsibility = { ...person, userId: 'U10', ref: 'U10-Zuordnung' };
const task = { ...person, id: 'T8', open: true, ref: 'T8-Beleg' };
const request = {
  companyId: 'Nord',
  drawingNumber: 'Z42',
  revision: 'C',
  ref: 'Anfrage-6',
};
const project = {
  ...request,
  status: 'open',
  number: 'P12',
  date: '2025-06-04',
  ref: 'V1',
};
const companyEvidence = {
  companyId: 'Nord',
  drawingNumber: 'Z42',
  ref: 'Nord-Z42',
};
const claim = { companyId: 'Nord', grade: 'A', scope: 'company' };
const industry = {
  ...claim,
  field: 'industry',
  value: 'Maschinenbau',
  ref: 'B1',
};
const fasteners = {
  ...claim,
  field: 'part-class',
  value: 'Verbindungselemente',
  grade: 'B',
  ref: 'B2',
};

describe('DEMOMETAL contact, project and potential checks', () => {
  it.each([
    [
      'demometal-employer',
      {
        ...person,
        roles: [oldRole, { ...nextRole, contactId: 'K71', ref: 'W5' }],
      },
      'employer-change-unconfirmed',
    ],
    ['demometal-follow-up', person, 'follow-up-stopped'],
  ] as const)('uses only the scoped objection in %s', (kind, input, branch) => {
    const result = demometalCheck(kind, {
      ...input,
      messages: [foreignReply, objection, reply],
    });
    expect(result).toMatchObject({
      branch,
      references: ['W4'],
      values: {
        contactId: 'K17',
        contactStop: { blocked: true, date: '2025-06-05', ref: 'W4' },
      },
    });
    expect(result?.text).toContain('sperrt die Ansprache');
  });

  it('keeps the dated employment history of another contact and excludes a namesake record', () => {
    const first = { ...oldRole, ...{ contactId: 'K90', companyId: 'Werk 17' } };
    const later = {
      ...nextRole,
      ...{ contactId: 'K90', companyId: 'Werk 19' },
    };
    const unrelated = { ...nextRole, ref: 'R3' };
    expect(
      demometalCheck('demometal-employer', {
        contactId: 'K90',
        roles: [later, unrelated, first],
      }),
    ).toMatchObject({
      branch: 'employer-change-supported',
      references: ['R1', 'R2'],
      values: { history: [first], currentRole: later },
    });
  });

  it.each([
    [undefined, '2025-05-01', 'Süd'],
    ['2025-05-01', '2025-05-01', 'Süd'],
    ['2025-05-15', '2025-05-01', 'Süd'],
    ['2025-04-30', '2025-05-01', 'Nord'],
  ])(
    'does not infer an employer change with %s, %s and %s',
    (until, from, companyId) => {
      const result = demometalCheck('demometal-employer', {
        ...person,
        roles: [
          { ...oldRole, until },
          { ...nextRole, from, companyId },
        ],
      });
      expect(result?.branch).toBe('employer-change-unconfirmed');
      expect(result?.values).not.toHaveProperty('currentRole');
    },
  );

  it.each([
    { ...objection, companyId: 'Süd' },
    { ...objection, contactId: 'K71' },
  ])('ignores a foreign objection in either relationship scope', (foreign) => {
    expect(
      demometalCheck('demometal-employer', {
        ...person,
        roles: [oldRole, nextRole],
        messages: [foreign],
      }),
    ).toMatchObject({
      branch: 'employer-change-supported',
      references: ['R1', 'R2'],
    });
    expect(
      demometalCheck('demometal-follow-up', { ...person, messages: [foreign] }),
    ).toBeUndefined();
  });

  it.each([
    { notes: {}, branch: 'follow-up-owner-question', references: ['I1', 'W2'] },
    {
      notes: { responsibility: { ...responsibility, companyId: 'Süd' } },
      branch: 'follow-up-owner-question',
      references: ['I1', 'W2'],
    },
    {
      notes: { responsibility },
      branch: 'follow-up-tasks-question',
      references: ['I1', 'W2', 'U10-Zuordnung'],
    },
    {
      notes: {
        responsibility,
        tasks: {
          ref: 'Liste',
          items: [
            { ...task, id: 'T71', contactId: 'K71', ref: 'T71-Beleg' },
            { ...task, open: false },
          ],
        },
      },
      branch: 'follow-up-review',
      references: ['I1', 'W2', 'U10-Zuordnung', 'Liste'],
    },
    {
      notes: { responsibility, tasks: { ref: 'Liste', items: [task] } },
      branch: 'follow-up-existing-task',
      references: ['I1', 'W2', 'U10-Zuordnung', 'Liste', 'T8-Beleg'],
    },
  ])(
    'uses the last real scoped reply and gates $branch',
    ({ notes, branch, references }) => {
      const result = demometalCheck('demometal-follow-up', {
        ...person,
        ...notes,
        identityRef: 'I1',
        messages: [
          reply,
          foreignReply,
          { ...reply, kind: 'automatic', date: '2025-06-09', ref: 'W6' },
        ],
      });
      expect(result).toMatchObject({
        branch,
        references,
        values: { lastReply: { date: reply.date, ref: 'W2' } },
      });
      if (branch === 'follow-up-existing-task')
        expect(result?.values.taskIds).toEqual(['T8']);
    },
  );

  it.each([
    { messages: [{ ...reply, kind: 'automatic' }], references: ['I1'] },
    {
      messages: [reply, { ...reply, ref: 'W3' }],
      references: ['I1', 'W2', 'W3'],
    },
  ])(
    'asks when no single latest human reply is available',
    ({ messages, references }) => {
      expect(
        demometalCheck('demometal-follow-up', { ...person, identityRef: 'I1', messages }),
      ).toMatchObject({
        branch: 'follow-up-reply-question',
        references,
      });
    },
  );

  it.each([
    {
      row: { ...project, revision: 'D', openQuantity: 25 },
      requireApprovalDate: false,
      branch: 'project-revision-question',
      comparison: 'different',
    },
    {
      row: { ...project, openQuantity: 25 },
      requireApprovalDate: true,
      branch: 'project-approval-date-missing',
      comparison: 'equal',
    },
    {
      row: project,
      requireApprovalDate: false,
      branch: 'project-quantity-question',
      comparison: 'equal',
    },
  ])(
    'reports $branch without stating an unsupported quantity',
    ({ row, requireApprovalDate, branch, comparison }) => {
      const result = demometalCheck('demometal-project', {
        request,
        projects: [row],
        requireApprovalDate,
      });
      expect(result).toMatchObject({
        branch,
        values: { indexComparison: comparison },
        references: [request.ref, project.ref],
      });
      expect(result?.values).not.toHaveProperty('openQuantity');
    },
  );

  it.each([0, 27.5])(
    'reports the evidenced quantity %s including an actual zero',
    (openQuantity) => {
      const approval = { date: '2025-06-06', ref: 'F1' };
      const found = demometalCheck('demometal-project', {
        request,
        projects: [
          { ...project, ref: 'V-Süd', companyId: 'Süd' },
          { ...project, ref: 'V-Geschlossen', status: 'closed' },
          { ...project, openQuantity, approval },
        ],
        requireApprovalDate: true,
      });
      expect(found).toMatchObject({
        branch: 'project-matched',
        references: [request.ref, project.ref, 'F1'],
        values: {
          openQuantity,
          approvalDate: approval.date,
          indexComparison: 'equal',
        },
      });
    },
  );

  it('asks for a project or lists matching open candidates in number and date order', () => {
    const otherCompany = { ...project, companyId: 'Süd', ref: 'Fremd' };
    const otherDrawing = { ...project, drawingNumber: 'Z420', ref: 'Falsch' };
    expect(
      demometalCheck('demometal-project', {
        request,
        projects: [otherCompany, otherDrawing],
      }),
    ).toMatchObject({
      branch: 'project-question',
      references: [request.ref],
    });
    expect(
      demometalCheck('demometal-project', {
        request,
        projects: [
          project,
          { ...project, number: 'P7', ref: 'V3', date: '2025-06-10' },
          { ...project, number: 'P7', ref: 'V2' },
          otherCompany,
        ],
      }),
    ).toMatchObject({
      branch: 'project-selection',
      references: [request.ref, 'V2', 'V3', 'V1'],
      values: {
        candidates: [
          { number: 'P7', date: project.date },
          { number: 'P7', date: '2025-06-10' },
          { number: 'P12', date: project.date },
        ],
      },
    });
  });

  it('keeps potential open for a company-linked drawing, C or group evidence and a purchasing title', () => {
    expect(
      demometalCheck('demometal-potenzial', {
        ...person,
        companyEvidence,
        claims: [
          { ...industry, grade: 'C' },
          { ...fasteners, scope: 'group' },
          {
            ...claim,
            contactId: person.contactId,
            field: 'purchasing',
            value: 'title',
            ref: 'Titel',
          },
          { ...industry, companyId: 'Süd' },
        ],
      }),
    ).toMatchObject({
      branch: 'potential-open',
      references: ['Nord-Z42'],
      values: {
        drawingNumber: 'Z42',
        industry: null,
        partClass: null,
        purchasingResponsibility: 'open',
      },
    });
  });

  it.each([
    ['confirmed', 'bounced'],
    ['uncertain', 'verified'],
  ])(
    'keeps contact quality %s independent of mail quality %s',
    (contactQuality, mailQuality) => {
      const claims = [
        industry,
        fasteners,
        {
          ...claim,
          contactId: person.contactId,
          field: 'contact',
          value: contactQuality,
          ref: 'Kontakt',
        },
        {
          ...claim,
          contactId: person.contactId,
          field: 'mail',
          value: mailQuality,
          ref: 'Mail',
        },
        {
          ...claim,
          contactId: person.contactId,
          field: 'purchasing',
          value: 'responsibility',
          ref: 'Aufgabe',
        },
        {
          ...claim,
          contactId: 'K71',
          field: 'mail',
          value: 'uncertain',
          ref: 'Fremd-Mail',
        },
      ];
      expect(demometalCheck('demometal-potenzial', { ...person, claims })).toMatchObject({
        branch: 'potential-supported',
        references: ['B1', 'B2', 'Kontakt', 'Mail', 'Aufgabe'],
        values: {
          contactQuality,
          mailQuality,
          industry: 'Maschinenbau',
          partClass: 'Verbindungselemente',
          purchasingResponsibility: 'confirmed',
        },
      });
    },
  );

  it('leaves conflicting parts claims unresolved while keeping relevant references', () => {
    expect(
      demometalCheck('demometal-potenzial', {
        ...person,
        claims: [
          industry,
          fasteners,
          { ...fasteners, grade: 'A', value: 'Andere Teileklasse', ref: 'B3' },
        ],
      }),
    ).toMatchObject({
      branch: 'potential-open',
      references: ['B1', 'B2', 'B3'],
      values: { industry: 'Maschinenbau', partClass: null },
    });
  });

  it.each([
    [
      'demometal-employer',
      {
        ...person,
        roles: [{ ...oldRole, businessEmail: 'contact@example.test' }],
      },
    ],
    [
      'demometal-employer',
      { ...person, roles: [{ ...oldRole, from: '2025-02-29' }] },
    ],
    ['demometal-employer', { ...person, roles: [] }],
    ['demometal-follow-up', { ...person, messages: [{ ...objection, ref: ' ' }] }],
    [
      'demometal-follow-up',
      { ...person, messages: [objection, { ...reply, ref: 'W4' }] },
    ],
    [
      'demometal-project',
      { request: { ...request, ref: undefined }, projects: [project] },
    ],
    [
      'demometal-project',
      { request, projects: [{ ...project, approval: { date: '2025-06-06' } }] },
    ],
    ['demometal-potenzial', { ...person, claims: [{ ...fasteners, grade: '1' }] }],
    [
      'demometal-potenzial',
      {
        ...person,
        companyEvidence: { ...companyEvidence, companyId: 'Other' },
        claims: [],
      },
    ],
    ['demometal-potenzial', { ...person, claims: [], send: true }],
    ['toString', {}],
  ])('rejects invalid or unsupported evidence for %s', (kind, input) => {
    expect(demometalCheck(kind, input)).toBeUndefined();
  });
});

it('resolves one project original once and withholds a contradictory open copy', () => {
  const known = { ...project, openQuantity: 4 };
  expect(
    demometalCheck('demometal-project', { request, projects: [known, { ...known }] }),
  ).toMatchObject({ branch: 'project-matched', values: { openQuantity: 4 } });
  for (const conflicting of [
    { ...known, revision: 'D' },
    { ...known, openQuantity: 7 },
    { ...known, status: 'closed' },
    { ...known, companyId: 'Süd' },
    { ...known, drawingNumber: 'Z420' },
  ]) {
    for (const projects of [
      [conflicting, known],
      [known, conflicting],
    ])
      expect(demometalCheck('demometal-project', { request, projects })).toBeUndefined();
  }
});
it('does not turn a single conflicting role or task into a confirmed transition', () => {
  expect(
    demometalCheck('demometal-employer', {
      ...person,
      roles: [oldRole, { ...nextRole, ref: oldRole.ref }],
    }),
  ).toBeUndefined();
  const input = {
    ...person,
    messages: [reply],
    responsibility,
    tasks: { ref: 'List', items: [task, { ...task, open: false }] },
  };
  expect(demometalCheck('demometal-follow-up', input)).toBeUndefined();
  expect(
    demometalCheck('demometal-follow-up', { ...input, messages: [reply, objection] }),
  ).toMatchObject({ branch: 'follow-up-stopped' });
});

it('dates the employer change to the original transition before an internal promotion', () => {
  const prior = { ...nextRole, until: '2025-09-30' };
  const promotion = {
    ...nextRole,
    from: '2025-10-01',
    role: 'Leitung',
    ref: 'R3',
  };
  const result = demometalCheck('demometal-employer', {
    contactId: person.contactId,
    roles: [promotion, oldRole, prior],
  });
  expect(result).toMatchObject({
    branch: 'employer-change-supported',
    references: ['R1', 'R2', 'R3'],
    values: { history: [oldRole, prior], currentRole: promotion },
  });
  expect(result?.text).toContain(prior.from);
  expect(result?.text).not.toContain(promotion.from);
});

it.each([
  { ...task, companyId: 'Süd' },
  { ...task, contactId: 'K71', ref: 'Anderer Beleg' },
  { ...task, id: 'T9', open: false },
])(
  'withholds tasks with contradictions at the original or task identity: %#',
  (other) => {
    const result = demometalCheck('demometal-follow-up', {
      ...person,
      messages: [reply],
      responsibility,
      tasks: { ref: 'List', items: [task, other] },
    });
    expect(result).toBeUndefined();
  },
);

it('states a confirmed nonmatching parts class without asking for it again', () => {
  const result = demometalCheck('demometal-potenzial', {
    ...person,
    claims: [industry, { ...fasteners, value: 'Andere Teileklasse' }],
  });
  expect(result).toMatchObject({
    branch: 'potential-open',
    references: ['B1', 'B2'],
    values: { partClass: 'Andere Teileklasse', industry: 'Maschinenbau' },
  });
  expect(result?.text).toBe(
    'Die Firmenbelege weisen eine andere Teileklasse aus.',
  );
});
