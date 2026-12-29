import { z } from 'zod';
import { internalOfferSource } from './office-original-offers.js';
import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
import type {
  OfficeReviewField,
  OfficeReviewGuidance,
} from '../../locales/office-review-outcome.js';

type FieldValue = string | number | undefined;
export type OutcomeEvidenceReference = {
  id: string;
  version: string;
  row?: {
    documentReference: string;
    rowReference: string;
    location: string;
    position: number;
    article: string;
    batch: string;
  };
};
export type OutcomeFields = [
  label: OfficeReviewField,
  value: FieldValue,
  evidence?: OutcomeEvidenceReference,
][];
export type OutcomeGroup = {
  title: OfficeReviewField;
  rows: OutcomeFields[];
};
type Outcome = {
  totals?: OutcomeFields;
  outstanding?: {
    id: string;
    open: string;
    unbilled: string;
    due?: string;
    status?: string;
  }[];
  guidance: OfficeReviewGuidance;
  additionalGuidance?: OfficeReviewGuidance;
  decision?: OfficeReviewField;
  fields: OutcomeFields;
  groups?: OutcomeGroup[];
};

const id = z.string().min(1);
const day = z.iso.date();
const count = z.number().nonnegative();
const stop = z.object({ blocked: z.literal(true), date: day, ref: id });
const role = z.object({
  companyId: id,
  role: id,
  ref: id,
  from: day,
  until: day.optional(),
});
const employer = z.object({
  contactId: id,
  contactStop: stop.optional(),
  currentRole: role.optional(),
  history: z.array(role).optional(),
});
const project = z.object({
  companyId: id,
  drawingNumber: id,
  requestedRevision: id,
  projectNumber: id.optional(),
  projectDate: day.optional(),
  projectRevision: id.optional(),
  approvalDate: day.optional(),
  openQuantity: count.optional(),
  candidates: z
    .array(z.object({ number: id, date: day, revision: id, ref: id }))
    .optional(),
});
const followUp = z.object({
  contactId: id,
  companyId: id,
  contactStop: stop.optional(),
  lastReply: z.object({ date: day, ref: id }).optional(),
  ownerId: id.optional(),
  taskIds: z.array(id).optional(),
});
const potentialClaim = z.object({
  field: z.enum(['industry', 'part-class', 'purchasing', 'contact', 'mail']),
  value: id,
  ref: id,
  grade: z.enum(['A', 'B', 'C']),
  scope: z.enum(['company', 'group']),
  status: z.enum(['accepted', 'group', 'grade-c', 'title-only', 'conflict']),
});
const claimGroups = {
  industry: 'industryEvidence',
  'part-class': 'partEvidence',
  purchasing: 'purchasingEvidence',
  contact: 'contactEvidence',
  mail: 'mailEvidence',
} as const satisfies Record<
  z.infer<typeof potentialClaim>['field'],
  OfficeReviewField
>;
const claimStatuses = {
  accepted: 'claimAccepted',
  group: 'claimGroupOnly',
  'grade-c': 'claimGradeC',
  'title-only': 'claimTitleOnly',
  conflict: 'claimConflict',
} as const satisfies Record<
  z.infer<typeof potentialClaim>['status'],
  OfficeReviewField
>;
const claimValues = new Map<string, OfficeReviewField>([
  ['Verbindungselemente', 'fasteners'],
  ['Andere Teileklasse', 'otherParts'],
  ['responsibility', 'claimResponsibility'],
  ['title', 'claimTitle'],
  ['verified', 'verified'],
  ['bounced', 'bounced'],
  ['confirmed', 'confirmed'],
  ['uncertain', 'uncertain'],
]);

const potential = z.object({
  companyId: id,
  drawingNumber: id.optional(),
  contactId: id.optional(),
  industry: id.nullable(),
  partClass: z.enum(['Verbindungselemente', 'Andere Teileklasse']).nullable(),
  purchasingResponsibility: z.enum(['confirmed', 'open']),
  contactQuality: z.enum(['confirmed', 'uncertain', 'open']),
  mailQuality: z.enum(['verified', 'bounced', 'uncertain', 'open']),
  claims: z.array(potentialClaim).optional().catch(undefined),
});
const campaign = z.object({
  suppression: z.enum(['optOut', 'permanentFailure']).optional(),
  steps: z
    .array(
      z.object({
        state: z.enum(['blocked', 'paused', 'review']),
        count,
        messageId: id.optional(),
        confirmed: z.boolean().optional(),
      }),
    )
    .min(1),
});
const calloffDocument = z.object({
  id,
  version: id,
  kind: z.enum(['Lieferung', 'Rechnung', 'Avis']),
  received: z.iso.datetime({ offset: true }),
  status: z.enum(['considered', 'notice', 'after-cutoff']),
});
const documentKinds = {
  Lieferung: 'documentDelivery',
  Rechnung: 'documentInvoice',
  Avis: 'documentNotice',
} as const;
const documentStatuses = {
  considered: 'documentConsidered',
  notice: 'documentNoticeOnly',
  'after-cutoff': 'documentLate',
} as const;

const calloff = z.object({
  documents: z.array(calloffDocument).optional().catch(undefined),
  positions: z
    .array(
      z.object({
        lineId: id,
        unit: id,
        ordered: count.optional(),
        cancellationRef: id.optional(),
        documentIds: z.array(id).optional(),
        received: count.nullable(),
        open: count.nullable(),
        excess: count.nullable(),
        unbilled: count.nullable(),
        orderRemainder: count.nullable().optional(),
        overbilled: count.nullable(),
        cancelled: count.nullable(),
        invoiceStatus: z
          .enum([
            'unverified',
            'excess',
            'complete',
            'no-delivery',
            'missing-confirmation',
            'overdue',
            'due',
            'open',
          ])
          .optional(),
        invoiceDueDay: day.nullable().optional(),
        invoiceDueSoon: z.boolean().optional(),
      }),
    )
    .min(1),
});
const instant = z.iso.datetime();
const timeZone = id.refine((value) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
});
const visit = z.object({
  start: instant,
  zone: timeZone,
  location: id,
  durationMinutes: count,
  bufferMinutes: count,
});
const leg = z.object({ from: id, to: id });
const visits = z.object({
  confirmed: visit,
  requested: visit,
  following: z
    .array(visit.extend({ id, reference: id }))
    .optional()
    .catch(undefined),
  tourEnd: z
    .object({ at: instant, zone: timeZone, location: id, reference: id })
    .optional()
    .catch(undefined),
  missingMinutes: count,
  nextMissingMinutes: count,
  earliestStart: instant.optional(),
  latestStart: instant.optional(),
  missingTravel: z.array(leg),
  laterConflicts: z.array(leg.extend({ missingMinutes: count })),
  alternatives: z.array(
    z.object({ earliestStart: instant, latestStart: instant, reference: id }),
  ),
});
const batch = z
  .object({
    position: count,
    article: id,
    batch: id,
    missing: z.literal(true).optional(),
    matches: z.array(
      z.object({
        documentId: id,
        version: id,
        location: id,
        documentReference: id,
        rowReference: id,
      }),
    ),
  })
  .refine((value) =>
    value.missing ? value.matches.length === 0 : value.matches.length > 0,
  );
const price = z.object({
  internalSelection: id.nullable(),
  perUnit: z
    .string()
    .regex(/^\d{1,9}(?:\.\d{1,6})?$/u)
    .nullable(),
  basis: z
    .object({
      price: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/u),
      quantity: count,
      currency: z.string().regex(/^[A-Z]{3}$/u),
      unit: id,
      priceBasis: z.enum(['net', 'gross']),
    })
    .nullable(),
  customerDraft: z.null(),
});

const projectGuidance = new Map<string, OfficeReviewGuidance>([
  ['project-question', 'projectMissing'],
  ['project-selection', 'projectSelection'],
  ['project-revision-question', 'projectRevision'],
  ['project-approval-date-missing', 'projectApproval'],
  ['project-quantity-question', 'projectQuantity'],
  ['project-matched', 'projectMatched'],
]);
const followUpGuidance = new Map<string, OfficeReviewGuidance>([
  ['follow-up-stopped', 'followUpStopped'],
  ['follow-up-reply-question', 'followUpReply'],
  ['follow-up-owner-question', 'followUpOwner'],
  ['follow-up-tasks-question', 'followUpTasks'],
  ['follow-up-existing-task', 'followUpExisting'],
  ['follow-up-review', 'followUpReview'],
]);
const campaignGuidance = new Map<string, OfficeReviewGuidance>([
  ['blocked', 'campaignBlocked'],
  ['paused', 'campaignPaused'],
  ['review', 'campaignReview'],
]);
const calloffGuidance = new Map<string, OfficeReviewGuidance>([
  ['clarification', 'calloffClarify'],
  ['excess', 'calloffExcess'],
  ['open', 'calloffOpen'],
  ['complete', 'calloffComplete'],
]);
const offerGuidance = new Map<string, OfficeReviewGuidance>([
  ['no-offer', 'offerMissing'],
  ['conditions-unconfirmed', 'offerTerms'],
  ['incomparable', 'offerIncomparable'],
  ['tie', 'offerTie'],
  ['compared', 'offerCompared'],
]);
const invoiceStatusFields = {
  unverified: 'notVerified',
  excess: 'overbilled',
  complete: 'invoiceComplete',
  'no-delivery': 'invoiceNoDelivery',
  'missing-confirmation': 'invoiceMissingConfirmation',
  overdue: 'invoiceOverdue',
  due: 'invoiceDue',
  open: 'invoiceOpen',
} satisfies Record<string, OfficeReviewField>;

// Sum only verified lines in one order unit, preserving the review's nine
// decimal places. Fall back to the lines when an exact total cannot be shown.
function quantityTotal(items: (number | null)[]) {
  let sum = 0n;
  for (const item of items) {
    if (item === null || !Number.isSafeInteger(Math.trunc(item))) return;
    const fixed = item.toFixed(9);
    if (Number(fixed) !== item) return;
    sum += BigInt(fixed.replace('.', ''));
  }
  const digits = sum.toString().padStart(10, '0');
  const decimal = digits.slice(0, -9) + '.' + digits.slice(-9);
  const result = Number(decimal);
  return result.toFixed(9) === decimal ? result : undefined;
}

export function readOutcome(
  check: CheckId,
  branch: string,
  serialized: string,
  language: string,
  t: (key: OfficeReviewField) => string,
  source?: string,
): Outcome | undefined {
  let payload: unknown;
  try {
    payload = JSON.parse(serialized);
  } catch {
    return;
  }
  const formatDay = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const calendarDay = (value?: string | null) =>
    value ? formatDay.format(Date.parse(value)) : undefined;
  const formatNumber = new Intl.NumberFormat(language, {
    maximumFractionDigits: 9,
  });
  const amount = (quantity: number | null, unit: string) =>
    quantity === null
      ? t('notVerified')
      : `${formatNumber.format(quantity)} ${unit}`;
  const formatStop = (value: z.infer<typeof stop>): OutcomeFields => [
    ['contactStop', calendarDay(value.date)],
    ['reference', value.ref],
  ];
  switch (check) {
    case 'demometal-employer': {
      const row = employer.safeParse(payload).data;
      if (
        !row ||
        !['employer-change-supported', 'employer-change-unconfirmed'].includes(
          branch,
        )
      )
        return;
      const roleFields = (item: z.infer<typeof role>): OutcomeFields => [
        ['employer', item.companyId],
        ['from', calendarDay(item.from)],
        ['until', calendarDay(item.until)],
        ['reference', item.ref],
      ];
      return {
        guidance:
          branch === 'employer-change-supported'
            ? 'employerSupported'
            : 'employerUnconfirmed',
        additionalGuidance: row.contactStop ? 'employerStopped' : undefined,
        fields: [
          ['contact', row.contactId],
          ...(row.contactStop ? formatStop(row.contactStop) : []),
        ],
        groups: [
          {
            title: 'currentRole',
            rows: row.currentRole
              ? [
                  [
                    ['currentRole', row.currentRole.role],
                    ...roleFields(row.currentRole),
                  ],
                ]
              : [],
          },
          {
            title: 'formerRoles',
            rows: (row.history ?? []).map((item) => [
              ['formerRole', item.role],
              ...roleFields(item),
            ]),
          },
        ],
      };
    }
    case 'demometal-project': {
      const row = project.safeParse(payload).data;
      const guidance = projectGuidance.get(branch);
      if (!row || !guidance) return;
      return {
        guidance,
        fields: [
          ['company', row.companyId],
          ['drawing', row.drawingNumber],
          ['requestedRevision', row.requestedRevision],
          ['project', row.projectNumber],
          ['projectDate', calendarDay(row.projectDate)],
          ['projectRevision', row.projectRevision],
          ['approvalDate', calendarDay(row.approvalDate)],
          ['openQuantity', row.openQuantity],
        ],
        groups: [
          {
            title: 'projectCandidates',
            rows: (row.candidates ?? []).map((item) => [
              ['project', item.number],
              ['projectDate', calendarDay(item.date)],
              ['projectRevision', item.revision],
              ['reference', item.ref],
            ]),
          },
        ],
      };
    }
    case 'demometal-follow-up': {
      const row = followUp.safeParse(payload).data;
      const guidance = followUpGuidance.get(branch);
      if (!row || !guidance) return;
      return {
        guidance,
        fields: [
          ['contact', row.contactId],
          ['company', row.companyId],
          ...(row.contactStop ? formatStop(row.contactStop) : []),
          ['lastReply', calendarDay(row.lastReply?.date)],
          ['reference', row.lastReply?.ref],
          ['owner', row.ownerId],
        ],
        groups: [
          {
            title: 'tasks',
            rows: (row.taskIds ?? []).map((task) => [['task', task]]),
          },
        ],
      };
    }
    case 'demometal-potenzial': {
      const row = potential.safeParse(payload).data;
      if (!row || !['potential-supported', 'potential-open'].includes(branch))
        return;
      const quality = (
        value: 'confirmed' | 'open' | 'uncertain' | 'verified' | 'bounced',
      ) => t(value === 'open' ? 'unknown' : value);
      const groups = Object.entries(claimGroups).map(([field, title]) => ({
        title,
        rows: (row.claims ?? [])
          .filter((claim) => claim.field === field)
          .map((claim): OutcomeFields => [
            [
              'claimValue',
              claim.field === 'industry'
                ? claim.value
                : t(claimValues.get(claim.value) ?? 'unknown'),
            ],
            ['claimGrade', claim.grade],
            [
              'claimScope',
              t(claim.scope === 'company' ? 'claimCompany' : 'claimGroup'),
            ],
            ['claimStatus', t(claimStatuses[claim.status])],
            ['reference', claim.ref],
          ]),
      }));
      return {
        guidance:
          branch === 'potential-supported'
            ? 'potentialSupported'
            : row.partClass === 'Andere Teileklasse'
              ? 'potentialDifferent'
              : row.partClass
                ? 'potentialIndustry'
                : row.industry
                  ? 'potentialParts'
                  : 'potentialOpen',
        fields: [
          ['company', row.companyId],
          ['contact', row.contactId],
          ['drawing', row.drawingNumber],
          ['industry', row.industry ?? t('unknown')],
          [
            'partClass',
            t(
              row.partClass === 'Verbindungselemente'
                ? 'fasteners'
                : row.partClass === 'Andere Teileklasse'
                  ? 'otherParts'
                  : 'unknown',
            ),
          ],
          ['purchasing', quality(row.purchasingResponsibility)],
          ['contactQuality', quality(row.contactQuality)],
          ['mailQuality', quality(row.mailQuality)],
        ],
        groups,
      };
    }
    case 'akquise-ruecklauf': {
      const row = campaign.safeParse(payload).data;
      const guidance = campaignGuidance.get(branch);
      if (!row || !guidance) return;
      const last = row.steps.at(-1);
      const confirmation = (value: boolean | undefined) =>
        value === undefined
          ? undefined
          : t(value ? 'confirmed' : 'replyUnconfirmed');
      return {
        guidance,
        fields: [
          ['replyCount', last?.count],
          ['replyConfirmation', confirmation(last?.confirmed)],
          [
            'outreachRestriction',
            row.suppression === undefined
              ? undefined
              : t(
                  row.suppression === 'optOut'
                    ? 'outreachOptOut'
                    : 'outreachPermanentFailure',
                ),
          ],
        ],
        groups: [
          {
            title: 'replySteps',
            rows: row.steps.map((item) => [
              ['replyMessage', item.messageId],
              ['replyConfirmation', confirmation(item.confirmed)],
              ['replyState', t(item.state)],
              ['replyCount', item.count],
            ]),
          },
        ],
      };
    }
    case 'np-calloff': {
      const row = calloff.safeParse(payload).data;
      const guidance = calloffGuidance.get(branch);
      if (!row || !guidance) return;
      const invoiceLabel = (item: (typeof row.positions)[number]) =>
        item.invoiceStatus
          ? t(
              item.invoiceDueSoon && item.invoiceStatus === 'open'
                ? 'invoiceSoon'
                : invoiceStatusFields[item.invoiceStatus],
            )
          : undefined;
      // Earlier saved reviews used complete when only the invoice quantity was open.
      const invoiceOnly =
        ['open', 'complete'].includes(branch) &&
        row.positions.every(({ open }) => open === 0) &&
        row.positions.some(({ unbilled }) => (unbilled ?? 0) > 0);
      const totals: OutcomeFields = [];
      const unit = row.positions[0].unit;
      if (
        ['open', 'complete'].includes(branch) &&
        row.positions.every((p) => p.unit === unit)
      ) {
        const open = quantityTotal(row.positions.map((p) => p.open));
        const unbilled = quantityTotal(row.positions.map((p) => p.unbilled));
        if (open !== undefined && unbilled !== undefined)
          totals.push(
            ['openQuantity', amount(open, unit)],
            ['unbilled', amount(unbilled, unit)],
          );
      }
      const documents = row.documents ?? [];
      const received = new Intl.DateTimeFormat(language, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      });
      const documentFields = (
        item: z.infer<typeof calloffDocument>,
      ): OutcomeFields => [
        ['reference', item.id, { id: item.id, version: item.version }],
        ['version', item.version],
        ['documentKind', t(documentKinds[item.kind])],
        ['documentStatus', t(documentStatuses[item.status])],
      ];
      return {
        totals,
        outstanding: ['open', 'complete'].includes(branch)
          ? row.positions
              .filter(
                (item) => (item.open ?? 0) > 0 || (item.unbilled ?? 0) > 0,
              )
              .sort(
                (a, b) =>
                  (a.invoiceDueDay ?? '~').localeCompare(
                    b.invoiceDueDay ?? '~',
                  ) ||
                  a.lineId.localeCompare(b.lineId, language, { numeric: true }),
              )
              .map((item) => ({
                id: item.lineId,
                open: amount(item.open, item.unit),
                unbilled: amount(item.unbilled, item.unit),
                due: item.unbilled
                  ? calendarDay(item.invoiceDueDay)
                  : undefined,
                status: item.unbilled ? invoiceLabel(item) : undefined,
              }))
          : undefined,
        guidance: invoiceOnly ? 'calloffUnbilled' : guidance,
        decision: invoiceOnly ? 'unbilledDecision' : undefined,
        fields: [],
        groups: [
          {
            title: 'positions',
            rows: row.positions.map((item) => [
              ['position', item.lineId],
              [
                'ordered',
                item.ordered === undefined
                  ? undefined
                  : amount(item.ordered, item.unit),
              ],
              ['received', amount(item.received, item.unit)],
              ['openQuantity', amount(item.open, item.unit)],
              ['unbilled', amount(item.unbilled, item.unit)],
              ...(item.orderRemainder !== undefined &&
              item.orderRemainder !== null &&
              item.orderRemainder !== item.unbilled
                ? [
                    [
                      'orderRemainder',
                      amount(item.orderRemainder, item.unit),
                    ] as OutcomeFields[number],
                  ]
                : []),
              ['invoiceStatus', invoiceLabel(item)],
              ['invoiceDueDate', calendarDay(item.invoiceDueDay)],
              [
                'cancelled',
                item.cancelled ? amount(item.cancelled, item.unit) : undefined,
              ],
              [
                'excess',
                item.excess ? amount(item.excess, item.unit) : undefined,
              ],
              [
                'overbilled',
                item.overbilled
                  ? amount(item.overbilled, item.unit)
                  : undefined,
              ],
              ['cancellationReference', item.cancellationRef],
            ]),
          },
          {
            title: 'positionDocuments',
            rows: row.positions.flatMap((position) =>
              documents
                .filter((document) =>
                  position.documentIds?.includes(document.id),
                )
                .map((document): OutcomeFields => [
                  ['position', position.lineId],
                  ...documentFields(document),
                ]),
            ),
          },
          {
            title: 'calloffDocuments',
            rows: documents.map((document) => [
              ...documentFields(document),
              [
                'documentReceived',
                received.format(Date.parse(document.received)) + ' UTC',
              ],
            ]),
          },
        ],
      };
    }
    case 'np-visit-change': {
      const row = visits.safeParse(payload).data;
      if (!row || !['available', 'conflict', 'clarification'].includes(branch))
        return;
      const localTime = (value: string | undefined, timeZone: string) =>
        value
          ? `${new Intl.DateTimeFormat(language, {
              timeZone,
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(Date.parse(value))} (${timeZone})`
          : undefined;
      const visitFields = (
        label: 'confirmedVisit' | 'requestedVisit' | 'appointmentStart',
        item: z.infer<typeof visit>,
      ): OutcomeFields => [
        [label, localTime(item.start, item.zone)],
        ['location', item.location],
        ['duration', item.durationMinutes],
        ['buffer', item.bufferMinutes],
      ];
      const inRequestZone = (value?: string) =>
        localTime(value, row.requested.zone);
      return {
        guidance:
          branch === 'available'
            ? 'visitAvailable'
            : branch === 'conflict'
              ? 'visitConflict'
              : row.missingTravel.length
                ? 'visitTravel'
                : 'visitWindow',
        fields: [
          ['earliest', inRequestZone(row.earliestStart)],
          ['latest', inRequestZone(row.latestStart)],
          ['previousGap', row.missingMinutes || undefined],
          ['nextGap', row.nextMissingMinutes || undefined],
          [
            'tourEndsAt',
            localTime(row.tourEnd?.at, row.tourEnd?.zone ?? row.requested.zone),
          ],
          ['tourEndLocation', row.tourEnd?.location],
        ],
        groups: [
          {
            title: 'visitTimes',
            rows: [
              visitFields('confirmedVisit', row.confirmed),
              visitFields('requestedVisit', row.requested),
            ],
          },
          {
            title: 'laterAppointments',
            rows: (row.following ?? []).map((appointment) => [
              ...visitFields('appointmentStart', appointment),
              ['reference', appointment.reference],
            ]),
          },
          {
            title: 'alternatives',
            rows: row.alternatives.map((item) => [
              ['earliest', inRequestZone(item.earliestStart)],
              ['latest', inRequestZone(item.latestStart)],
              ['reference', item.reference],
            ]),
          },
          {
            title: 'missingTravel',
            rows: row.missingTravel.map((item) => [
              ['segmentStart', item.from],
              ['segmentEnd', item.to],
            ]),
          },
          {
            title: 'laterConflicts',
            rows: row.laterConflicts.map((item) => [
              [
                'segmentStart',
                row.following?.find(({ id }) => id === item.from)?.location ??
                  item.from,
              ],
              [
                'segmentEnd',
                item.to === 'tour-end'
                  ? t('tourEnd')
                  : (row.following?.find(({ id }) => id === item.to)
                      ?.location ?? item.to),
              ],
              ['missingMinutes', item.missingMinutes],
            ]),
          },
        ],
      };
    }
    case 'np-batch': {
      const row = batch.safeParse(payload).data;
      if (
        !row ||
        !['match', 'clarification'].includes(branch) ||
        (row.missing && branch !== 'clarification')
      )
        return;
      return {
        guidance: row.missing
          ? 'batchMissing'
          : branch === 'match'
            ? 'batchMatch'
            : 'batchSelection',
        decision: row.missing ? 'batchMissingDecision' : undefined,
        fields: [
          ['position', row.position],
          ['article', row.article],
          ['batch', row.batch],
        ],
        groups: [
          {
            title: 'matches',
            rows: row.matches.map((item) => [
              ['document', item.documentId],
              ['version', item.version],
              ['location', item.location],
              ['documentReference', item.documentReference],
              [
                'rowReference',
                item.rowReference,
                {
                  id: item.documentId,
                  version: item.version,
                  row: {
                    documentReference: item.documentReference,
                    rowReference: item.rowReference,
                    location: item.location,
                    position: row.position,
                    article: row.article,
                    batch: row.batch,
                  },
                },
              ],
            ]),
          },
        ],
      };
    }
    case 'np-antwort': {
      const row = price.safeParse(payload).data;
      const guidance = offerGuidance.get(branch);
      if (!row || !guidance) return;
      const exactPrice = (value: string, currency: string) =>
        new Intl.NumberFormat(language, {
          style: 'currency',
          currency,
          minimumFractionDigits: value.split('.')[1]?.length ?? 0,
          maximumFractionDigits: 6,
        }).format(Number(value));
      const basis = row.basis;
      const offers = source ? internalOfferSource(source) : undefined;
      const comparisonAt = offers ? Date.parse(offers.at) : 0;
      const confirmedTerms = new Set(offers?.conditions);
      const time = new Intl.DateTimeFormat(language, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      });
      const formatTime = (date: string) =>
        time.format(Date.parse(date)) + ' UTC';
      const offerRows = (offers ? offers.offers : []).map(
        (item): OutcomeFields => {
          const { offer } = item;
          const valid =
            Date.parse(item.from) <= comparisonAt &&
            (item.until === undefined || comparisonAt < Date.parse(item.until));
          const confirmed = offer.conditions.every(({ id }) =>
            confirmedTerms.has(id),
          );
          const selected =
            branch === 'compared' &&
            valid &&
            confirmed &&
            item.id === row.internalSelection &&
            basis?.price === offer.price &&
            basis.quantity === offer.basis &&
            basis.currency === offer.currency &&
            basis.unit === offer.unit &&
            basis.priceBasis === offer.priceBasis;
          return [
            ['offerId', item.id],
            ['version', item.version],
            ['price', exactPrice(offer.price, offer.currency)],
            ['priceQuantity', amount(offer.basis, offer.unit)],
            ['priceBasis', t(offer.priceBasis)],
            ['offerValidFrom', formatTime(item.from)],
            [
              'offerValidUntil',
              item.until ? formatTime(item.until) : t('offerNoEnd'),
            ],
            [
              'offerState',
              t(
                selected
                  ? 'offerChosen'
                  : !valid
                    ? 'offerNotCurrent'
                    : !confirmed
                      ? 'offerUnconfirmed'
                      : 'offerCurrent',
              ),
            ],
          ];
        },
      );
      const fields: OutcomeFields = [
        ['offerCutoff', offers ? formatTime(offers.at) : undefined],
      ];
      if (branch === 'compared' && basis && row.internalSelection)
        fields.push(
          ['selectedOffer', row.internalSelection],
          ['price', exactPrice(basis.price, basis.currency)],
          ['priceQuantity', amount(basis.quantity, basis.unit)],
          ['priceBasis', t(basis.priceBasis)],
          [
            'unitPrice',
            row.perUnit === null
              ? t('unitPriceUnavailable')
              : `${exactPrice(row.perUnit, basis.currency)} / ${basis.unit}`,
          ],
        );
      return {
        guidance,
        fields,
        groups: [{ title: 'offerComparison', rows: offerRows }],
      };
    }
  }
}
