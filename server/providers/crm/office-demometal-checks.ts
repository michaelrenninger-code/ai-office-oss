import { originalWindow } from './office-original-limits.js';
import { distinctEvidence } from './office-evidence-identity.js';
import { z } from 'zod';

const label = z.string().trim().min(1).max(255);
const date = z.iso.date();
const reference = z.strictObject({ ref: label });
const contactCompany = z.strictObject({ contactId: label, companyId: label });
const message = contactCompany.extend({
  ref: label,
  date,
  kind: z.enum(['objection', 'reply', 'automatic', 'outbound']),
});
const messageList = (limit: number) =>
  z
    .array(message)
    .max(limit)
    .refine((rows) => new Set(rows.map(({ ref }) => ref)).size === rows.length);
const messages = messageList(100);
const role = contactCompany
  .extend({ ref: label, role: label, from: date, until: date.optional() })
  .refine(({ from, until }) => !until || from <= until);
const employerInput = z.strictObject({
  identityRef: label.optional(),
  contactId: label,
  companyId: label.optional(),
  roles: z.array(role).max(100),
  messages: messages.optional(),
});
const followUpInput = contactCompany.extend({
  identityRef: label.optional(),
  messages,
  responsibility: contactCompany
    .extend({ userId: label, ref: label })
    .optional(),
  tasks: reference
    .extend({
      items: z
        .array(
          contactCompany.extend({ id: label, open: z.boolean(), ref: label }),
        )
        .max(100),
    })
    .optional(),
});
const drawing = z.strictObject({
  companyId: label,
  drawingNumber: label,
  revision: label,
  ref: label,
});
const project = drawing.extend({
  number: label,
  date,
  status: z.enum(['open', 'closed']),
  openQuantity: z.number().nonnegative().optional(),
  approval: reference.extend({ date }).optional(),
});
const projectInput = z.strictObject({
  request: drawing,
  projects: z.array(project).max(100),
  requireApprovalDate: z.boolean().optional(),
});
const companyClaim = z.strictObject({
  companyId: label,
  ref: label,
  grade: z.enum(['A', 'B', 'C']),
  scope: z.enum(['company', 'group']),
});
const contactClaim = companyClaim.extend({ contactId: label });
const potentialClaim = z.discriminatedUnion('field', [
  companyClaim.extend({ field: z.literal('industry'), value: label }),
  companyClaim.extend({
    field: z.literal('part-class'),
    value: z.enum(['Verbindungselemente', 'Andere Teileklasse']),
  }),
  contactClaim.extend({
    field: z.literal('purchasing'),
    value: z.enum(['responsibility', 'title']),
  }),
  contactClaim.extend({
    field: z.literal('contact'),
    value: z.enum(['confirmed', 'uncertain']),
  }),
  contactClaim.extend({
    field: z.literal('mail'),
    value: z.enum(['verified', 'bounced', 'uncertain']),
  }),
]);
const potentialInput = z.strictObject({
  companyId: label,
  contactId: label.optional(),
  companyEvidence: reference
    .extend({ companyId: label, drawingNumber: label })
    .optional(),
  claims: z.array(potentialClaim).max(100),
});

type CheckResult = {
  branch: string;
  references: string[];
  values: Record<string, unknown>;
  text: string;
};

function finding(
  branch: string,
  references: string[],
  values: Record<string, unknown>,
  text: string,
): CheckResult {
  return { branch, references: [...new Set(references)], values, text };
}

function sameContactCompany(
  target: { contactId: string; companyId?: string },
  evidence: z.infer<typeof contactCompany>,
): boolean {
  return (
    target.contactId === evidence.contactId &&
    target.companyId === evidence.companyId
  );
}

function newestFirst(
  left: z.infer<typeof message>,
  right: z.infer<typeof message>,
): number {
  return (
    right.date.localeCompare(left.date) || left.ref.localeCompare(right.ref)
  );
}

function contactStop(objection: z.infer<typeof message>) {
  return { blocked: true, date: objection.date, ref: objection.ref };
}

function employer(
  input: z.infer<typeof employerInput>,
): CheckResult | undefined {
  const uniqueRoles = distinctEvidence(input.roles, (row) => row.ref);
  if (!uniqueRoles) return;
  const roles = uniqueRoles
    .filter(({ contactId }) => contactId === input.contactId)
    .sort((left, right) => left.from.localeCompare(right.from));
  const objection = input.messages
    ?.filter(
      (row) => row.kind === 'objection' && sameContactCompany(input, row),
    )
    .sort(newestFirst)[0];
  const currentRole = roles.at(-1);
  if (!currentRole && !objection && !input.identityRef) return undefined;
  const identity = input.identityRef ? [input.identityRef] : [];
  const previousRoles = roles.slice(0, -1);
  const previousEmployerIndex = previousRoles
    .map(({ companyId }) => companyId !== currentRole?.companyId)
    .lastIndexOf(true);
  const orderedChange =
    currentRole &&
    !currentRole.until &&
    previousEmployerIndex >= 0 &&
    previousRoles.every((row, index) => {
      const next = roles[index + 1];
      return row.until && row.until < next.from;
    });
  const values = {
    contactId: input.contactId,
    ...(objection && { contactStop: contactStop(objection) }),
  };
  if (orderedChange) {
    const firstRole = roles[previousEmployerIndex + 1];
    const change = `Der Arbeitgeberwechsel zu ${firstRole.companyId} ist mit Rollenbeginn am ${firstRole.from} belegt.`;
    return finding(
      'employer-change-supported',
      [
        ...identity,
        ...roles.map(({ ref }) => ref),
        ...(objection ? [objection.ref] : []),
      ],
      { ...values, history: previousRoles, currentRole },
      objection
        ? `${change} Die bisherigen Rollen bleiben im Verlauf. Der belegte Widerspruch sperrt die Ansprache.`
        : `${change} Die bisherigen Rollen bleiben im Verlauf. Geschäftliche Adressen bleiben dem jeweiligen Arbeitgeber zugeordnet.`,
    );
  }
  return finding(
    'employer-change-unconfirmed',
    objection ? [objection.ref] : [...identity, ...roles.map(({ ref }) => ref)],
    values,
    objection
      ? 'Ein Arbeitgeberwechsel bleibt unbelegt. Der belegte Widerspruch sperrt die Ansprache.'
      : 'Für den Arbeitgeberwechsel fehlen eindeutig aufeinanderfolgende Rollenbelege. Gibt es einen Beleg für das Ende der bisherigen und den Beginn der neuen Rolle?',
  );
}

function followUp(
  input: z.infer<typeof followUpInput>,
): CheckResult | undefined {
  const target = { contactId: input.contactId, companyId: input.companyId };
  const related = input.messages
    .filter((row) => sameContactCompany(target, row))
    .sort(newestFirst);
  const objection = related.find(({ kind }) => kind === 'objection');
  if (objection) {
    return finding(
      'follow-up-stopped',
      [objection.ref],
      { ...target, contactStop: contactStop(objection) },
      'Der belegte Widerspruch sperrt die Ansprache und eine Wiedervorlage zur Kontaktaufnahme.',
    );
  }
  const replies = related.filter(({ kind }) => kind === 'reply');
  const latest = replies[0];
  const identity = input.identityRef ?? latest?.ref;
  if (!identity) return undefined;
  if (!latest || latest.date === replies[1]?.date) {
    return finding(
      'follow-up-reply-question',
      [
        identity,
        ...replies
          .filter(({ date }) => date === latest?.date)
          .map(({ ref }) => ref),
      ],
      target,
      'Welcher Beleg enthält die letzte persönliche Antwort dieses Kontakts für diese Firma?',
    );
  }
  const replyValues = {
    ...target,
    lastReply: { date: latest.date, ref: latest.ref },
  };
  const responsibility = input.responsibility;
  if (!responsibility || !sameContactCompany(target, responsibility)) {
    return finding(
      'follow-up-owner-question',
      [identity, latest.ref],
      replyValues,
      'Wer ist für die Wiedervorlage zu diesem Kontakt und dieser Firma zuständig?',
    );
  }
  const references = [identity, latest.ref, responsibility.ref];
  const values = { ...replyValues, ownerId: responsibility.userId };
  if (!input.tasks) {
    return finding(
      'follow-up-tasks-question',
      references,
      values,
      'Gibt es bereits eine offene Wiedervorlage zu diesem Kontakt und dieser Firma?',
    );
  }
  references.push(input.tasks.ref);
  const tasks = distinctEvidence(input.tasks.items, (row) => row.ref);
  if (!tasks || !distinctEvidence(tasks, (row) => row.id)) return;
  const openTasks = tasks.filter(
    (row) => row.open && sameContactCompany(target, row),
  );
  if (openTasks.length) {
    return finding(
      'follow-up-existing-task',
      [...references, ...openTasks.map(({ ref }) => ref)],
      { ...values, taskIds: [...new Set(openTasks.map(({ id }) => id))] },
      'Für diesen Kontakt und diese Firma gibt es bereits eine offene Wiedervorlage. Die vorhandene Aufgabe bleibt maßgeblich.',
    );
  }
  return finding(
    'follow-up-review',
    references,
    values,
    'Die letzte persönliche Antwort, die Zuständigkeit und der Aufgabenbestand liegen zur fachlichen Prüfung vor.',
  );
}

function matchProject(
  input: z.infer<typeof projectInput>,
): CheckResult | undefined {
  const { request } = input;
  const projects = distinctEvidence(input.projects, (row) => row.ref);
  if (!projects) return;
  const matches = projects
    .filter(
      (row) =>
        row.status === 'open' &&
        row.companyId === request.companyId &&
        row.drawingNumber === request.drawingNumber,
    )
    .sort(
      (left, right) =>
        left.number.localeCompare(right.number, 'de', { numeric: true }) ||
        left.date.localeCompare(right.date) ||
        left.ref.localeCompare(right.ref),
    );
  const values = {
    companyId: request.companyId,
    drawingNumber: request.drawingNumber,
    requestedRevision: request.revision,
  };
  const matched = matches[0];
  if (!matched) {
    return finding(
      'project-question',
      [request.ref],
      values,
      'Zu welcher Vorgangsnummer gehört die Anfrage zu dieser Zeichnung?',
    );
  }
  if (matches.length > 1) {
    return finding(
      'project-selection',
      [request.ref, ...matches.map(({ ref }) => ref)],
      {
        ...values,
        candidates: matches.map(({ number, date, revision, ref }) => ({
          number,
          date,
          revision,
          ref,
        })),
      },
      'Welcher offene Vorgang ist gemeint? Die Kandidaten sind nach Vorgangsnummer und Datum geordnet.',
    );
  }
  const references = [request.ref, matched.ref];
  const projectValues = {
    ...values,
    projectNumber: matched.number,
    projectDate: matched.date,
    projectRevision: matched.revision,
    indexComparison:
      matched.revision === request.revision ? 'equal' : 'different',
  };
  if (matched.revision !== request.revision) {
    return finding(
      'project-revision-question',
      references,
      projectValues,
      'Welcher Zeichnungsindex gilt für die Anfrage? Anfrage und offener Vorgang führen verschiedene Indizes.',
    );
  }
  if (input.requireApprovalDate && !matched.approval) {
    return finding(
      'project-approval-date-missing',
      references,
      projectValues,
      'Für die weitere Bearbeitung ist ein belegtes Freigabedatum erforderlich. Aus welchem Beleg geht es hervor?',
    );
  }
  if (matched.approval) references.push(matched.approval.ref);
  const approvedValues = {
    ...projectValues,
    ...(matched.approval && { approvalDate: matched.approval.date }),
  };
  if (matched.openQuantity === undefined) {
    return finding(
      'project-quantity-question',
      references,
      approvedValues,
      'Der Zeichnungsindex ist gleich. Welche offene Menge ist im Vorgang belegt?',
    );
  }
  return finding(
    'project-matched',
    references,
    { ...approvedValues, openQuantity: matched.openQuantity },
    'Der Zeichnungsindex ist gleich. Die offene Menge stammt aus diesem Vorgang.',
  );
}

function agreedValue<T>(claims: { value: T }[]): T | undefined {
  const values = [...new Set(claims.map(({ value }) => value))];
  return values.length === 1 ? values[0] : undefined;
}

function potential(
  input: z.infer<typeof potentialInput>,
): CheckResult | undefined {
  const companyEvidence =
    input.companyEvidence?.companyId === input.companyId
      ? input.companyEvidence
      : undefined;
  const scoped = input.claims.filter(
    (row) =>
      row.companyId === input.companyId &&
      (!('contactId' in row) || row.contactId === input.contactId),
  );
  const exclusion = (row: (typeof scoped)[number]) =>
    row.scope !== 'company'
      ? 'group'
      : row.grade === 'C'
        ? 'grade-c'
        : row.field === 'purchasing' && row.value !== 'responsibility'
          ? 'title-only'
          : undefined;
  const relevant = scoped.filter((row) => !exclusion(row));
  // Compare each dimension once across all eligible pages. A later
  // contradictory observation invalidates earlier entries symmetrically.
  const valuesByField = new Map<string, Set<string>>();
  for (const { field, value } of relevant) {
    const values = valuesByField.get(field) ?? new Set<string>();
    values.add(value);
    valuesByField.set(field, values);
  }
  const claims = scoped.map((row) => ({
    ...row,
    status:
      exclusion(row) ??
      ((valuesByField.get(row.field)?.size ?? 0) > 1 ? 'conflict' : 'accepted'),
  }));
  if (!companyEvidence && !relevant.length) return undefined;
  const industry = agreedValue(
    relevant.filter((row) => row.field === 'industry'),
  );
  const partClass = agreedValue(
    relevant.filter((row) => row.field === 'part-class'),
  );
  const purchasing = relevant.some((row) => row.field === 'purchasing');
  const contactQuality = agreedValue(
    relevant.filter((row) => row.field === 'contact'),
  );
  const mailQuality = agreedValue(
    relevant.filter((row) => row.field === 'mail'),
  );
  const supported =
    industry !== undefined && partClass === 'Verbindungselemente';
  const references = [
    ...(companyEvidence ? [companyEvidence.ref] : []),
    ...relevant.map(({ ref }) => ref),
  ];
  const nextSteps = [
    ...(industry === undefined
      ? ['Welche Branche ist für diese Firma belegt?']
      : []),
    ...(partClass === undefined
      ? ['Welche Teileklasse ist für diese Firma belegt?']
      : []),
  ];
  const openSummary =
    partClass === 'Andere Teileklasse'
      ? 'Die Firmenbelege weisen eine andere Teileklasse aus.'
      : 'Das Potenzial für Verbindungselemente bleibt offen.';
  return finding(
    supported ? 'potential-supported' : 'potential-open',
    references,
    {
      companyId: input.companyId,
      ...(companyEvidence && { drawingNumber: companyEvidence.drawingNumber }),
      ...(input.contactId && { contactId: input.contactId }),
      claims,
      industry: industry ?? null,
      partClass: partClass ?? null,
      purchasingResponsibility: purchasing ? 'confirmed' : 'open',
      contactQuality: contactQuality ?? 'open',
      mailQuality: mailQuality ?? 'open',
    },
    supported
      ? 'Branche und Bezug zu Verbindungselementen sind für diese Firma belegt. Zuständigkeit, Kontakt und Mailqualität werden einzeln bewertet.'
      : [openSummary, ...nextSteps].join(' '),
  );
}

function checked<T>(
  schema: z.ZodType<T>,
  input: unknown,
  run: (value: T) => CheckResult | undefined,
): CheckResult | undefined {
  const parsed = schema.safeParse(input);
  return parsed.success ? run(parsed.data) : undefined;
}

const nativeMessages = messageList(originalWindow);
const nativeEmployer = employerInput.extend({
  messages: nativeMessages.optional(),
});
const nativeFollowUp = followUpInput.extend({ messages: nativeMessages });
// Each mail may contribute both an industry and a part-class claim in
// addition to the authorized company register.
const nativePotential = potentialInput.extend({
  claims: z.array(potentialClaim).max(100 + 2 * originalWindow),
});

export function demometalCheck(
  kind: string,
  input: unknown,
  fromOriginal = false,
): CheckResult | undefined {
  switch (kind) {
    case 'demometal-employer':
      return checked(
        fromOriginal ? nativeEmployer : employerInput,
        input,
        employer,
      );
    case 'demometal-follow-up':
      return checked(
        fromOriginal ? nativeFollowUp : followUpInput,
        input,
        followUp,
      );
    case 'demometal-project':
      return checked(projectInput, input, matchProject);
    case 'demometal-potenzial':
      return checked(
        fromOriginal ? nativePotential : potentialInput,
        input,
        potential,
      );
    default:
      return undefined;
  }
}
