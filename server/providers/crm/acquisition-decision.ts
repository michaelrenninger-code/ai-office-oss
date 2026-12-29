import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ContactSummary } from './acquisition-model.js';
import type { TimelineEvent } from './acquisition-timeline.js';
import { hasCode } from './acquisition-reports.js';
import {
  decisionSignals,
  deliveryDiagnosis,
  relationshipSignals,
  type DecisionAssertion,
  type DecisionDiagnostic,
  type DecisionScope,
  type DecisionSignal,
} from './acquisition-decision-signals.js';
import { mailAddress } from './mail-target.js';

export type {
  DecisionAssertion,
  DecisionSignal,
} from './acquisition-decision-signals.js';

export interface AcquisitionDecisionEvent {
  id: string;
  originalId: string;
  projectId: string;
  companyId: string;
  at: string;
  direction: 'inbound' | 'outbound' | 'internal';
  origin: 'customer' | 'system' | 'internal';
  contactId?: string;
  address?: string;
  plantId?: string;
  assertions?: readonly DecisionAssertion[];
  diagnostic?: DecisionDiagnostic;
  absence?: {
    returnDate?: string;
    accuracy: 'exact' | 'approximate' | 'unknown';
    timeZone?: string;
    delegateContactId?: string;
  };
  historicalLabels?: readonly string[];
}

export interface AcquisitionDecisionInput {
  projectId: string;
  projectRevision: number;
  companyId: string;
  events: readonly AcquisitionDecisionEvent[];
  requiredFields?: Partial<Record<DecisionSignal, readonly string[]>>;
  confirmedFields?: Record<string, readonly string[]>;
  contactId?: string;
  address?: string;
  plantId?: string;
  qualification?: {
    verifiedParts: number;
    candidates: number;
    program: string;
    contacts: readonly Pick<
      ContactSummary,
      'id' | 'current' | 'purchasing' | 'quality'
    >[];
    contactsKnown: boolean;
  };
  hasAmbiguity?: boolean;
}

type EvidenceRef = { originalId: string; eventId: string };
type Hold = EvidenceRef & {
  kind: 'objection' | 'bounce' | 'away' | 'ambiguous';
  scope: DecisionScope;
  scopeId: string;
};
type FollowUp = EvidenceRef & {
  topicId: string;
  outcomeId: string;
  kind: string;
  label: string;
  evidence: string;
  customerDeadline?: string;
  reviewOn?: string;
  targetContactId?: string;
  reopenOutboundOriginalId?: string;
  missingFields?: string[];
};
type TopicFact = EvidenceRef & DecisionAssertion;
type Absence = EvidenceRef &
  NonNullable<AcquisitionDecisionEvent['absence']> & {
    contactId?: string;
    address?: string;
    reviewOn?: string;
  };

const reference = (event: AcquisitionDecisionEvent): EvidenceRef => ({
  originalId: event.originalId,
  eventId: event.id,
});
const isoDate = z.iso.date();
const isoTime = z.iso.datetime({ offset: true });
function validDate(value?: string) {
  return isoDate.safeParse(value).success ? value : undefined;
}
function validDeadline(value?: string) {
  return (
    validDate(value) ?? (isoTime.safeParse(value).success ? value : undefined)
  );
}

function localDate(at: string, timeZone?: string) {
  if (!timeZone) return;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(at));
  } catch {
    return;
  }
}

function qualification(input: AcquisitionDecisionInput) {
  const record = input.qualification;
  if (!record) return;
  const buyers = record.contacts.filter(
    (person) =>
      person.current &&
      person.purchasing &&
      (!input.contactId || person.id === input.contactId),
  );
  return {
    product:
      record.verifiedParts > 0
        ? 'Produkt belegt'
        : record.candidates > 0
          ? 'Produkthypothese'
          : record.program === 'company'
            ? 'Firmenprogramm belegt, Einzelprodukt offen'
            : record.program === 'group'
              ? 'Programm auf Gruppenebene, Firmenbezug offen'
              : 'Produktbeleg offen',
    contact: !record.contactsKnown
      ? 'Kontaktbestand offen'
      : !buyers.length
        ? 'Keine belegte aktuelle Einkaufszuständigkeit'
        : buyers.some((person) => person.quality === 'direct')
          ? 'Direktadresse belegt'
          : buyers.some((person) => person.quality === 'derived')
            ? 'Adressmuster belegt'
            : 'Adresse prüfen',
  };
}

function assertionApplies(
  event: AcquisitionDecisionEvent,
  assertion: DecisionAssertion,
) {
  if (!assertion.topicId.trim() || !assertion.evidence.trim()) return false;
  if (assertion.kind === 'offer')
    return event.direction === 'outbound' && event.origin === 'internal';
  if (assertion.kind === 'internal')
    return event.direction === 'internal' && event.origin === 'internal';
  return event.direction === 'inbound' && event.origin === 'customer';
}

function holdScope(
  input: AcquisitionDecisionInput,
  event: AcquisitionDecisionEvent,
  assertion: DecisionAssertion,
) {
  const scope = assertion.scope;
  const ids = {
    topic: assertion.topicId,
    company: event.companyId,
    project: event.projectId,
    plant: event.plantId,
    contact: event.contactId,
    address: mailAddress(event.address),
  };
  if (scope && ids[scope])
    return {
      ...reference(event),
      kind: 'objection',
      scope,
      scopeId: ids[scope],
    } as Hold;
  // Keep the unresolved objection local to the selected record, while
  // pausing even when the exact contact, address or topic is still unknown.
  return {
    ...reference(event),
    kind: 'ambiguous',
    scope: 'company',
    scopeId: input.companyId,
  } satisfies Hold;
}

function actionKind(kind: DecisionSignal, missing: string[]) {
  if (relationshipSignals.has(kind))
    return [
      'relationship',
      'Rolle, Identität und Kontaktgrundlage getrennt prüfen',
    ];
  switch (kind) {
    case 'question':
    case 'rfq':
    case 'sample':
    case 'test':
      if (missing.length) return ['clarify', 'Offene Angaben intern klären'];
      return [
        'reviewAnswer',
        'Belege und Zuständigkeit vor einem Antwortentwurf prüfen',
      ];
    case 'complaint':
      return ['complaint', 'Reklamation intern klären'];
    case 'meeting':
      return [
        'meeting',
        'Terminstand und Zeitzone anhand des Originals prüfen',
      ];
    case 'portal':
      return ['portal', 'Portalvorgaben prüfen'];
    case 'decline':
      return ['park', 'Absage im belegten Umfang berücksichtigen'];
    case 'objection':
      return ['objection', 'Widerspruch respektieren und Reichweite prüfen'];
    case 'followUp':
      return ['reviewLater', 'Vereinbarten Wiedervorlagezeitpunkt prüfen'];
    case 'interest':
      return ['reviewInterest', 'Zulässige individuelle Reaktion prüfen'];
    case 'demand':
    case 'offer':
    case 'negotiation':
    case 'order':
      return [
        'reviewBusiness',
        'Geschäftsvorgang und Originalbelege abgleichen',
      ];
  }
}

function distinctEvents(input: AcquisitionDecisionInput) {
  const events = new Map<string, AcquisitionDecisionEvent>();
  const conflicts = new Set<string>();
  for (const event of input.events) {
    // All records must come from the already authorized source reader.
    // The guard here prevents cross-project joins on a shared company.
    if (
      event.projectId !== input.projectId ||
      event.companyId !== input.companyId
    )
      continue;
    if (
      !event.originalId.trim() ||
      !event.id.trim() ||
      !Number.isFinite(Date.parse(event.at))
    ) {
      conflicts.add(event.originalId || 'unresolved');
      continue;
    }
    const earlier = events.get(event.originalId);
    if (!earlier) {
      events.set(event.originalId, event);
      continue;
    }
    const { id: _currentId, ...current } = event;
    const { id: _earlierId, ...previous } = earlier;
    if (!isDeepStrictEqual(current, previous)) conflicts.add(event.originalId);
  }
  return {
    events: [...events.values()]
      .filter((e) => !conflicts.has(e.originalId))
      .sort(
        (left, right) =>
          Date.parse(left.at) - Date.parse(right.at) ||
          left.originalId.localeCompare(right.originalId),
      ),
    conflicts: [...conflicts].sort(),
  };
}

function addAbsence(event: AcquisitionDecisionEvent) {
  const absence = event.absence;
  if (!absence) return;
  const address = mailAddress(event.address);
  const localDay = localDate(event.at, absence.timeZone);
  const date = validDate(absence.returnDate);
  const reviewOn =
    absence.accuracy === 'exact' && date && localDay && date >= localDay
      ? date
      : undefined;
  return {
    ...reference(event),
    ...absence,
    address: address || undefined,
    contactId: event.contactId,
    reviewOn,
  } satisfies Absence;
}

/** Pure decision layer for already-authorized and linked originals.
 * Each task is a proposal. Persisted state and authorization are caller-owned. */
export function decideAcquisition(input: AcquisitionDecisionInput) {
  const { events, conflicts } = distinctEvents(input);
  const labels = new Set<string>();
  const historicalLabels = new Set<string>();
  const questions = new Set<string>();
  const holds: Hold[] = [];
  const followUps = new Map<string, FollowUp>();
  const deadlineConflicts = new Set<string>();
  const topics = new Map<string, TopicFact[]>();
  const absences: Absence[] = [];
  const deliveries: (EvidenceRef &
    ReturnType<typeof deliveryDiagnosis> & {
      address?: string;
      outboundOriginalId?: string;
    })[] = [];
  const assignedEvents = input.hasAmbiguity || conflicts.length ? [] : events;
  const outgoing = new Map(
    assignedEvents
      .filter(
        (event) =>
          event.direction === 'outbound' && event.origin === 'internal',
      )
      .map((event) => [event.originalId, event]),
  );
  const latestAbsences = new Map<string, Absence>();

  function suggest(step: FollowUp) {
    const key = JSON.stringify([
      input.projectId,
      step.originalId,
      step.topicId,
      step.outcomeId,
    ]);
    const known = followUps.get(key);
    if (!known) {
      followUps.set(key, step);
      return;
    }
    const missingFields = [
      ...new Set([
        ...(known.missingFields ?? []),
        ...(step.missingFields ?? []),
      ]),
    ];
    const chosen =
      step.missingFields?.length && !known.missingFields?.length ? step : known;
    const deadlines = [known.customerDeadline, step.customerDeadline].filter(
      (value) => !!value,
    );
    const customerDeadline = deadlines[0];
    const conflictingDeadline = Array.from(new Set(deadlines)).length > 1;
    if (conflictingDeadline) {
      deadlineConflicts.add(key);
      questions.add('Abweichende Kundenfristen im Original klären.');
    }
    followUps.set(key, {
      ...chosen,
      customerDeadline: deadlineConflicts.has(key)
        ? undefined
        : customerDeadline,
      missingFields: missingFields.length ? missingFields : undefined,
    });
  }

  for (const event of assignedEvents) {
    for (const label of event.historicalLabels ?? [])
      historicalLabels.add(label);
    if (event.direction === 'inbound' && event.origin === 'system') {
      if (event.diagnostic) {
        const { address: failedAddress, outboundOriginalId } = event.diagnostic;
        const parent = outgoing.get(outboundOriginalId ?? '');
        const address = mailAddress(failedAddress);
        const linked = Boolean(
          parent &&
          address &&
          mailAddress(parent.address) === address &&
          Date.parse(parent.at) <= Date.parse(event.at),
        );
        const diagnosis = deliveryDiagnosis(linked ? event.diagnostic : {});
        deliveries.push({
          ...reference(event),
          ...diagnosis,
          address: linked ? address : undefined,
          outboundOriginalId: linked ? outboundOriginalId : undefined,
        });
        labels.add(diagnosis.label);
        holds.push(
          linked
            ? {
                ...reference(event),
                kind: 'bounce',
                scope: 'address',
                scopeId: address,
              }
            : {
                ...reference(event),
                kind: 'ambiguous',
                scope: 'company',
                scopeId: input.companyId,
              },
        );
        suggest({
          ...reference(event),
          topicId: 'delivery',
          outcomeId: 'delivery',
          kind: 'delivery',
          label: 'Zustellung und betroffene Adresse klären',
          evidence: diagnosis.label,
          reopenOutboundOriginalId: linked ? outboundOriginalId : undefined,
        });
      }
      const absence = addAbsence(event);
      if (absence) {
        labels.add('Abwesenheit');
        absences.push(absence);
        for (const id of [absence.contactId, absence.address].filter(
          (v) => !!v,
        ))
          if (id) latestAbsences.set(id, absence);
        if (!absence.contactId && !absence.address)
          holds.push({
            ...reference(event),
            kind: 'ambiguous',
            scope: 'company',
            scopeId: input.companyId,
          });
      }
    }

    for (const assertion of event.assertions ?? []) {
      if (!assertionApplies(event, assertion)) continue;
      if (assertion.status === 'uncertain') {
        questions.add('Sachverhalt und Zuordnung im Original prüfen.');
        if (assertion.kind === 'objection')
          holds.push({
            ...reference(event),
            kind: 'ambiguous',
            scope: 'company',
            scopeId: input.companyId,
          });
      }
      if (assertion.status !== 'confirmed') continue;
      const topic = topics.get(assertion.topicId) ?? [];
      const deadline = validDeadline(assertion.customerDeadline);
      if (assertion.customerDeadline && !deadline)
        questions.add('Kundenfrist im Original präzisieren.');
      if (
        !topic.some(
          (fact) =>
            fact.originalId === event.originalId &&
            JSON.stringify(fact) ===
              JSON.stringify({
                ...reference(event),
                ...assertion,
                customerDeadline: deadline,
              }),
        )
      ) {
        topic.push({
          ...reference(event),
          ...assertion,
          customerDeadline: deadline,
        });
        topics.set(assertion.topicId, topic);
      }
      labels.add(decisionSignals[assertion.kind]);
      if (assertion.kind === 'objection')
        holds.push(holdScope(input, event, assertion));
      const recorded =
        input.confirmedFields &&
        Object.hasOwn(input.confirmedFields, assertion.topicId)
          ? input.confirmedFields[assertion.topicId]
          : undefined;
      const known = new Set([...(assertion.fields ?? []), ...(recorded ?? [])]);
      const missing = (input.requiredFields?.[assertion.kind] ?? []).filter(
        (field) => !known.has(field),
      );
      const action = actionKind(assertion.kind, missing);
      if (!action) continue;
      for (const field of missing) questions.add('Intern klären: ' + field);
      suggest({
        ...reference(event),
        topicId: assertion.topicId,
        outcomeId: assertion.outcomeId || action[0],
        kind: action[0],
        label: action[1],
        evidence: assertion.evidence,
        customerDeadline: deadline,
        targetContactId: relationshipSignals.has(assertion.kind)
          ? assertion.targetContactId
          : undefined,
        missingFields: missing.length ? missing : undefined,
      });
    }
  }

  for (const absence of new Set(latestAbsences.values())) {
    const matchesContact =
      absence.contactId && latestAbsences.get(absence.contactId) === absence;
    const matchesAddress =
      absence.address && latestAbsences.get(absence.address) === absence;
    const scope = matchesContact ? 'contact' : 'address';
    const scopeId = matchesContact
      ? absence.contactId
      : matchesAddress
        ? absence.address
        : undefined;
    if (!scopeId) continue;
    holds.push({
      originalId: absence.originalId,
      eventId: absence.eventId,
      kind: 'away',
      scope,
      scopeId,
    });
    suggest({
      originalId: absence.originalId,
      eventId: absence.eventId,
      topicId: 'absence',
      outcomeId: scopeId,
      kind: 'absence',
      label: absence.reviewOn
        ? 'Wiedervorlage zur Rückkehr prüfen'
        : 'Rückkehrdatum und Zeitzone klären',
      evidence: 'Belegte Abwesenheitsmeldung',
      reviewOn: absence.reviewOn,
    });
    if (absence.delegateContactId)
      suggest({
        originalId: absence.originalId,
        eventId: absence.eventId,
        topicId: 'absence',
        outcomeId: 'deputy',
        kind: 'relationship',
        label: 'Befugnis und Geltungsbereich der Vertretung klären',
        evidence: 'Vertretung in Abwesenheitsmeldung vermerkt',
        targetContactId: absence.delegateContactId,
      });
  }

  if (input.hasAmbiguity || conflicts.length) {
    questions.add('Originalidentität und Projektzuordnung klären.');
    holds.push({
      eventId: '',
      originalId: '',
      kind: 'ambiguous',
      scope: 'company',
      scopeId: input.companyId,
    });
  }

  const address = mailAddress(input.address);
  const applicableHolds = holds.filter(({ scope, scopeId }) => {
    if (scope === 'address' && address) return scopeId === address;
    if (scope === 'contact' && input.contactId)
      return scopeId === input.contactId;
    if (scope === 'plant' && input.plantId) return scopeId === input.plantId;
    return true;
  });
  const blocked = applicableHolds.some((hold) => hold.scope !== 'topic');
  const heldTopics = new Set(
    applicableHolds
      .filter((hold) => hold.scope === 'topic')
      .map((hold) => hold.scopeId),
  );
  const contactSteps = new Set([
    'reviewAnswer',
    'reviewLater',
    'reviewInterest',
    'meeting',
  ]);
  const stages = new Set<DecisionSignal>([
    'demand',
    'rfq',
    'sample',
    'test',
    'offer',
    'negotiation',
    'order',
  ]);
  return {
    projectRevision: input.projectRevision,
    companyId: input.companyId,
    labels: [...labels],
    historicalLabels: [...historicalLabels],
    questions: [...questions],
    blocked,
    holds,
    applicableHolds,
    focus: qualification(input),
    originalIds: assignedEvents.map((event) => event.originalId),
    lastOutbound: [...outgoing.values()].at(-1)?.originalId,
    lastSubstantiveReply: assignedEvents
      .filter(
        (event) =>
          event.direction === 'inbound' &&
          event.origin === 'customer' &&
          (event.assertions ?? []).some(
            (assertion) =>
              assertion.status === 'confirmed' &&
              assertion.kind !== 'reply' &&
              assertion.kind !== 'none' &&
              assertionApplies(event, assertion),
          ),
      )
      .at(-1)?.originalId,
    conflicts,
    absences,
    deliveries,
    topics: [...topics].map(([topicId, facts]) => ({
      topicId,
      facts,
      stages: [
        ...new Set(
          facts.map((fact) => fact.kind).filter((kind) => stages.has(kind)),
        ),
      ],
    })),
    followUps: [...followUps.values()].filter(
      (step) =>
        !contactSteps.has(step.kind) ||
        (!blocked && !heldTopics.has(step.topicId)),
    ),
    externalActionAuthorized: false as const,
  };
}

export type AcquisitionDecision = ReturnType<typeof decideAcquisition>;

const historicCodes = [
  'REPLY',
  'QUESTION',
  'AWAY',
  'BOUNCE',
  'DECLINE',
  'INTEREST',
  'HVT',
  'MEETING',
  'FOLLOWUP',
];

/** Historical labels are existing report metadata. They are hints while the
 * mailbox original, authorship and transaction evidence are pending. */
export function acquisitionDecisionEvent(
  event: TimelineEvent,
  projectId: string,
): AcquisitionDecisionEvent | undefined {
  if (
    !event.companyId ||
    !event.gmailId ||
    !event.source ||
    !['ORIGINAL', 'Testbeleg'].includes(event.proof)
  )
    return;
  const outbound = ['AUS', 'Ausgang'].includes(event.kind);
  return {
    id: event.id,
    originalId: JSON.stringify([event.source, event.gmailId]),
    projectId,
    companyId: event.companyId,
    at: event.at,
    direction: outbound ? 'outbound' : 'inbound',
    origin: outbound ? 'internal' : 'system',
    historicalLabels: historicCodes.filter((code) => hasCode(event, code)),
  };
}

type AcquisitionDecisionPresentationInput = {
  source: 'companies' | 'contacts' | 'events' | 'sources';
  target: 'assessment' | 'taskProposal' | 'opportunityProposal' | 'replyBrief';
  text: string;
  sourceId: string;
  history: string[];
  knowledge: string[];
  skill: string;
  limits: string;
  blocked: boolean;
  today: string;
  decision?: AcquisitionDecisionInput;
};

const summaries = {
  companies:
    'Die Firma kann anhand der Projektvorgaben und ihrer Originalquellen fachlich geprüft werden.',
  contacts:
    'Die Kontaktgrundlage erfordert eine belegte aktuelle Zuständigkeit und erreichbare Adresse.',
  events:
    'Der Vorgang kann anhand der zugeordneten Originale und seiner Historie geprüft werden.',
  sources: 'Der Quellenfund kann Produkt- oder Anwendungspotenzial belegen.',
};
const openActions = {
  assessment:
    'Originalbeleg, Geltungsbereich und offene Qualifizierung prüfen.',
  taskProposal:
    'Ein konkretes Arbeitsergebnis mit Zuständigkeit und Beleg festlegen.',
  opportunityProposal:
    'Konkreten Bedarf oder eine Anfrage im Original belegen.',
  replyBrief:
    'Absender, letzten Ausgang, Kundenfrage und Anlagen im Original prüfen.',
};
const historicalGerman: Readonly<Record<string, string>> = {
  REPLY: 'Persönliche Antwort',
  QUESTION: 'Frage',
  AWAY: 'Abwesenheit',
  BOUNCE: 'Rückläufer',
  DECLINE: 'Absage',
  INTEREST: 'Interesse',
  HVT: 'Möglicher konkreter Bedarf',
  MEETING: 'Termin',
  FOLLOWUP: 'Wiedervorlage',
};

/** Display adapter. Text, history and skill prose carry context only. Source
 * evidence and established protections cannot be manufactured from prose. */
export function acquisitionDecision(
  input: AcquisitionDecisionPresentationInput,
) {
  const decision = input.decision && decideAcquisition(input.decision);
  const blocked = input.blocked || Boolean(decision?.blocked);
  const questions = [...(decision?.questions ?? [])];
  const stages = decision?.topics.flatMap((topic) => topic.stages) ?? [];
  const externals = new Set([
    'reviewAnswer',
    'reviewLater',
    'reviewInterest',
    'meeting',
  ]);
  const actions = (decision?.followUps ?? [])
    .filter((step) => !blocked || !externals.has(step.kind))
    .map(({ label }) => label);
  const labels = [
    ...(decision?.labels ?? []),
    ...(decision?.focus
      ? [decision.focus.product, decision.focus.contact]
      : []),
    ...(decision?.historicalLabels ?? []).flatMap((key) =>
      Object.hasOwn(historicalGerman, key)
        ? ['Historischer Hinweis · ' + historicalGerman[key]]
        : [],
    ),
  ];
  if (!input.knowledge.some((entry) => entry.trim()))
    questions.push(
      'Welches aktive Projektwissen belegt die fachliche Einordnung?',
    );
  if (input.target === 'opportunityProposal' && !stages.length)
    questions.push(
      'Wo ist konkreter Bedarf oder eine tatsächliche Anfrage dokumentiert?',
    );
  if (input.target === 'replyBrief' && !decision?.originalIds.length)
    questions.push(
      'Welche Nachricht belegt die letzte substanzielle Kundenäußerung?',
    );

  if (blocked) {
    labels.push('Ansprache pausiert');
    actions.unshift('Sperre und zulässigen Geltungsbereich intern prüfen.');
  } else if (!actions.length) {
    actions.push(
      decision?.labels.includes(decisionSignals.none)
        ? 'Keine weitere Aktion vorgesehen.'
        : openActions[input.target],
    );
  }

  return {
    summary: blocked
      ? 'Der Vorgang braucht vor weiterer Ansprache eine interne Prüfung.'
      : summaries[input.source],
    labels: [...new Set(labels)],
    questions: [...new Set(questions)],
    actions: [...new Set(actions)],
    blocked,
    externalActionAuthorized: false as const,
  };
}
