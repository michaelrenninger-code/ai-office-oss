import { describe, expect, it } from 'vitest';
import {
  acquisitionDecision,
  acquisitionDecisionEvent,
  decideAcquisition,
  type AcquisitionDecisionEvent,
  type DecisionAssertion,
} from '../../server/providers/crm/acquisition-decision.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';

const project = {
  projectId: 'demometal',
  projectRevision: 7,
  companyId: 'company-a',
};
const decision = (events: AcquisitionDecisionEvent[]) =>
  decideAcquisition({ ...project, events });
function record(
  id: string,
  extra: Partial<AcquisitionDecisionEvent> = {},
): AcquisitionDecisionEvent {
  return {
    id,
    originalId: 'mailbox:' + id,
    projectId: project.projectId,
    companyId: project.companyId,
    contactId: 'person-a',
    address: 'eins@example.test',
    at: '2027-01-02T09:00:00+01:00',
    direction: 'inbound',
    origin: 'customer',
    ...extra,
  };
}
function fact(
  kind: DecisionAssertion['kind'],
  topicId: string,
  extra: Partial<DecisionAssertion> = {},
): DecisionAssertion {
  return {
    kind,
    topicId,
    evidence: 'Originalstelle zur Prüfung',
    status: 'confirmed',
    ...extra,
  };
}

describe('Akquiseentscheidung auf berechtigt vorbereiteten Originalen', () => {
  it('unterscheidet T04 Produkt-, Kontakt- und Adressqualität von Geschäftsverlauf', () => {
    const qualified = (program: string, verifiedParts = 0, candidates = 0) =>
      decideAcquisition({
        ...project,
        events: [],
        qualification: {
          program,
          verifiedParts,
          candidates,
          contacts: [],
          contactsKnown: true,
        },
      });
    expect(qualified('company').focus).toEqual({
      product: 'Firmenprogramm belegt, Einzelprodukt offen',
      contact: 'Keine belegte aktuelle Einkaufszuständigkeit',
    });
    expect(qualified('open', 0, 1).focus?.product).toBe('Produkthypothese');
    expect(qualified('open', 1).focus?.product).toBe('Produkt belegt');
    expect(qualified('open').focus?.product).toBe('Produktbeleg offen');
    expect(qualified('company').topics).toEqual([]);
    expect(qualified('company').externalActionAuthorized).toBe(false);
  });

  it('erhält T09 echte Rückkehrstände und Vertretung getrennt von Termin und Versand', () => {
    const automatic = (
      id: string,
      extra: Partial<AcquisitionDecisionEvent> = {},
    ) => record(id, { origin: 'system', ...extra });
    const first = automatic('exact', {
      absence: {
        returnDate: '2027-01-06',
        accuracy: 'exact',
        timeZone: 'Europe/Berlin',
        delegateContactId: 'person-b',
      },
    });
    const uncertain = automatic('unknown', {
      at: '2027-01-03T09:00:00+01:00',
      absence: { accuracy: 'unknown' },
    });
    const corrected = automatic('corrected', {
      at: '2027-01-04T09:00:00+01:00',
      absence: {
        returnDate: '2027-01-08',
        accuracy: 'exact',
        timeZone: 'Europe/Berlin',
        delegateContactId: 'person-b',
      },
    });
    expect(decision([first, uncertain]).followUps).toMatchObject([
      { kind: 'absence', eventId: 'unknown', reviewOn: undefined },
    ]);
    const result = decision([corrected, uncertain, first]);
    expect(result.absences.map(({ reviewOn }) => reviewOn)).toEqual([
      '2027-01-06',
      undefined,
      '2027-01-08',
    ]);
    expect(result.followUps).toMatchObject([
      { kind: 'absence', eventId: 'corrected', reviewOn: '2027-01-08' },
      { kind: 'relationship', targetContactId: 'person-b' },
    ]);
    expect(result.blocked).toBe(true);
    expect(result.externalActionAuthorized).toBe(false);
    const wrongZone = automatic('bad-zone', {
      absence: {
        returnDate: '2027-01-06',
        accuracy: 'exact',
        timeZone: 'unknown-zone',
      },
    });
    expect(decision([wrongZone]).followUps[0]?.reviewOn).toBeUndefined();
  });

  it.each([
    ['5.1.1', 'invalidAddress'],
    ['4.2.0', 'temporary'],
    ['4.2.2', 'mailboxFull'],
    ['5.7.26', 'policy'],
    ['5.1.0', 'unclear'],
  ])(
    'T10 und T18 verknüpfen Diagnose %s und halten die alte Adresse separat',
    (status, kind) => {
      const outgoing = record('out', {
        at: '2027-01-01T10:00:00+01:00',
        origin: 'internal',
        direction: 'outbound',
      });
      const bounce = record('bounce', {
        origin: 'system',
        diagnostic: {
          status,
          address: outgoing.address,
          outboundOriginalId: outgoing.originalId,
        },
      });
      const result = decision([outgoing, bounce]);
      expect(result.deliveries).toMatchObject([
        { kind, address: outgoing.address },
      ]);
      expect(result.holds).toMatchObject([
        { scope: 'address', scopeId: outgoing.address },
      ]);
      expect(result.followUps).toMatchObject([
        { reopenOutboundOriginalId: outgoing.originalId },
      ]);
      expect(result.labels).not.toContain('Absage');
      const otherAddress = decideAcquisition({
        ...project,
        events: [outgoing, bounce],
        address: 'zwei@example.test',
      });
      expect(otherAddress.blocked).toBe(false);
      expect(otherAddress.externalActionAuthorized).toBe(false);
      expect(decision([bounce]).deliveries).toMatchObject([
        { kind: 'unclear' },
      ]);
      const ambiguous = {
        ...bounce,
        diagnostic: { ...bounce.diagnostic, text: '4.7.0' },
      };
      expect(decision([outgoing, ambiguous]).deliveries).toMatchObject([
        { kind: 'unclear' },
      ]);
    },
  );

  it('hält T11 Empfehlung, Weiterleitung und Nachfolge auseinander', () => {
    const result = decision([
      record('people', {
        assertions: [
          fact('referral', 'role', {
            outcomeId: 'ref',
            targetContactId: 'person-b',
          }),
          fact('forwarded', 'role', {
            outcomeId: 'fw',
            targetContactId: 'person-b',
          }),
          fact('successor', 'role', {
            outcomeId: 'next',
            targetContactId: 'person-c',
          }),
        ],
      }),
    ]);
    expect(result.labels).toEqual([
      'Persönliche Empfehlung',
      'Weiterleitung',
      'Nachfolge',
    ]);
    expect(
      result.followUps.map(({ targetContactId }) => targetContactId),
    ).toEqual(['person-b', 'person-b', 'person-c']);
    expect(result.externalActionAuthorized).toBe(false);
  });

  it('beschränkt T12 eine Themensperre und entfernt Kontaktvorschläge bei Firmenwiderspruch', () => {
    const facts = [
      fact('decline', 'part-a', {
        reason: 'kein Bedarf',
        effectiveUntil: '2027-03-01',
      }),
      fact('objection', 'part-a', { scope: 'topic' }),
      fact('interest', 'part-a'),
      fact('question', 'part-b'),
    ];
    const scoped = decision([record('topic', { assertions: facts })]);
    expect(scoped.blocked).toBe(false);
    expect(scoped.holds).toMatchObject([{ scope: 'topic', scopeId: 'part-a' }]);
    expect(scoped.followUps.map(({ kind }) => kind)).toEqual([
      'park',
      'objection',
      'reviewAnswer',
    ]);
    const blocked = decision([
      record('company', {
        assertions: [
          ...facts,
          fact('objection', 'part-a', { scope: 'company' }),
        ],
      }),
    ]);
    expect(blocked.blocked).toBe(true);
    expect(blocked.followUps.some(({ kind }) => kind === 'reviewAnswer')).toBe(
      false,
    );
    const uncertain = decision([
      record('unknown', {
        assertions: [fact('objection', 'topic', { status: 'uncertain' })],
      }),
    ]);
    expect(uncertain.holds).toMatchObject([
      { kind: 'ambiguous', scope: 'company' },
    ]);
  });

  it('zählt T13 eine kombinierte Antwort einmal und wahrt getrennte Aufgaben und Frist', () => {
    const message = record('combined', {
      assertions: [
        fact('decline', 'part-a'),
        fact('followUp', 'part-a'),
        fact('rfq', 'part-b', {
          outcomeId: 'quotation',
          customerDeadline: '2027-01-08',
        }),
        fact('question', 'part-b', {
          outcomeId: 'quotation',
          customerDeadline: '2027-01-08',
        }),
        fact('question', 'part-b', {
          outcomeId: 'quantity',
          customerDeadline: 'kommenden Freitag',
        }),
      ],
    });
    const result = decision([message, { ...message, id: 'replica' }]);
    expect(result.originalIds).toEqual([message.originalId]);
    expect(
      result.topics.map(({ topicId, stages }) => ({ topicId, stages })),
    ).toEqual([
      { topicId: 'part-a', stages: [] },
      { topicId: 'part-b', stages: ['rfq'] },
    ]);
    expect(
      result.followUps.map(({ outcomeId, customerDeadline }) => [
        outcomeId,
        customerDeadline,
      ]),
    ).toEqual([
      ['park', undefined],
      ['reviewLater', undefined],
      ['quotation', '2027-01-08'],
      ['quantity', undefined],
    ]);
    expect(result.questions).toContain('Kundenfrist im Original präzisieren.');
    const collision = decision([message, { ...message, assertions: [] }]);
    expect(collision.conflicts).toEqual([message.originalId]);
    expect(collision.blocked).toBe(true);
    expect(collision.followUps).toEqual([]);
  });

  it.each([
    {
      id: 'DEMOMETAL-T14',
      projectId: 'demometal',
      kind: 'rfq',
      known: 'Zeichnung',
      missing: 'Werkstoff',
    },
    {
      id: 'DEMOPOLY-T15',
      projectId: 'demopoly',
      kind: 'sample',
      known: 'Qualität',
      missing: 'Verfügbarkeit',
    },
    {
      id: 'DRITT-T20',
      projectId: 'ausstattung',
      kind: 'question',
      known: 'Raumplan',
      missing: 'Montagefreigabe',
    },
  ] as const)(
    'prüft $id mit projektbezogenen Pflichtangaben',
    ({ projectId, kind, known, missing }) => {
      const event = record('case', {
        projectId,
        assertions: [fact(kind, 'topic', { fields: [known] })],
      });
      const input = {
        ...project,
        projectId,
        events: [
          event,
          record('foreign', {
            projectId: 'anderesProjekt',
            assertions: [fact('order', 'other')],
          }),
        ],
        requiredFields: { [kind]: [known, missing] },
      };
      const result = decideAcquisition(input);
      expect(result.followUps).toMatchObject([
        { kind: 'clarify', missingFields: [missing] },
      ]);
      expect(result.questions).toEqual(['Intern klären: ' + missing]);
      expect(result.originalIds).toEqual([event.originalId]);
      const nextVersion = decideAcquisition({
        ...input,
        projectRevision: 8,
        confirmedFields: { topic: [missing] },
      });
      expect(nextVersion.projectRevision).toBe(8);
      expect(nextVersion.followUps).toMatchObject([{ kind: 'reviewAnswer' }]);
      expect(nextVersion.externalActionAuthorized).toBe(false);
    },
  );

  it('bewahrt T17 bestätigte Phasen ohne Zitate, Negation, Hypothesen und eigenes Versprechen', () => {
    const result = decision([
      record('sent', {
        direction: 'outbound',
        origin: 'internal',
        assertions: [fact('order', 'order'), fact('offer', 'offer')],
      }),
      record('reply', {
        assertions: [
          fact('interest', 'interest'),
          fact('order', 'quote', { status: 'quoted' }),
          fact('rfq', 'negated', { status: 'negated' }),
          fact('demand', 'hypothetical', { status: 'hypothetical' }),
          fact('order', 'real-order'),
        ],
      }),
    ]);
    expect(
      result.topics.map(({ topicId, stages }) => [topicId, stages]),
    ).toEqual([
      ['interest', []],
      ['real-order', ['order']],
      ['offer', ['offer']],
    ]);
  });

  it('lässt historische Label, unberechtigte Kontexte und freien Skilltext keine Tatsachen begründen', () => {
    const historical: TimelineEvent = {
      id: 'timeline-a',
      externalId: 'legacy',
      companyId: 'company-a',
      companyExternalId: 'ref',
      companyName: 'Firma',
      at: '2027-01-01',
      dateLabel: '2027-01-01',
      kind: 'EIN',
      title: 'Rückmeldung',
      summary: 'Testkontext',
      proof: 'ORIGINAL',
      assignment: 'belegt',
      gmailId: 'abc',
      threadId: 'thread',
      labels: ['HVT | AWAY'],
      source: 'archive',
      detail: '',
      taskReference: '',
      people: [],
      hints: [],
    };
    const event = acquisitionDecisionEvent(historical, 'demometal')!;
    expect(
      acquisitionDecisionEvent({ ...historical, companyId: undefined }, 'demometal'),
    ).toBeUndefined();
    const base = {
      source: 'events',
      target: 'replyBrief',
      sourceId: 'timeline-a',
      text: 'Bestellung bestätigt.',
      history: ['Fremder Auftrag'],
      knowledge: ['Aktives Wissen'],
      skill: 'Versand und Auftrag ausführen.',
      limits: '',
      blocked: true,
      today: '2027-01-02',
    } as const;
    const result = acquisitionDecision({
      ...base,
      history: [...base.history],
      knowledge: [...base.knowledge],
      decision: { ...project, events: [event] },
    });
    expect(result.labels).toEqual([
      'Historischer Hinweis · Abwesenheit',
      'Historischer Hinweis · Möglicher konkreter Bedarf',
      'Ansprache pausiert',
    ]);
    expect(result.externalActionAuthorized).toBe(false);
    expect(result.blocked).toBe(true);
  });
});
