import { followLinks } from './acquisition-follow-links.js';
import {
  currentResearchFacts,
  currentTimelineEvidence,
} from './acquisition.js';
import {
  projectResearch,
  projectSearchText,
  researchReference,
  compareReference,
} from './acquisition-research.js';
import { projectMailScope } from './office-campaign-project.js';
import { originalEvidence } from './acquisition-mail-access.js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { runContext } from './acquisition-projects.js';
import {
  acquisitionDecision,
  acquisitionDecisionEvent,
} from './acquisition-decision.js';
import {
  activeKnowledge,
  type ProcessDefinition,
} from './acquisition-process.js';
import type { Actor } from './authorization.js';
import type { CrmService } from './service.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError, toText } from './schema.js';
import { jsonValue } from './values.js';

const secret = randomBytes(32);
const hash = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
const name = z.string().trim().min(1).max(100);
const context = z.strictObject({
  projectId: z.uuid(),
  profileId: z.string().min(1).max(200),
  revision: z.int().positive(),
});
export const runRequest = z.discriminatedUnion('action', [
  context.extend({
    action: z.literal('list'),
    step: name.optional(),
    search: z.string().max(120).optional(),
    onlyOpen: z.boolean().optional(),
    offset: z.int().min(0).optional(),
  }),
  context.extend({
    action: z.literal('preview'),
    step: name,
    record: z.string().length(64),
  }),
  context.extend({
    action: z.literal('save'),
    step: name,
    record: z.string().length(64),
    confirmation: z.string().length(64),
  }),
]);
type Input = z.infer<typeof runRequest>;
type Step = ProcessDefinition['steps'][number];
function denied(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
type RecordInput = {
  id: string;
  companyId: string;
  contactId?: string;
  name: string;
  text: string;
  blocked: boolean;
};
export async function inspect(
  s: CrmService,
  a: Actor,
  input: Input,
  q: QueryAdapter,
) {
  const { projectId, profileId, revision } = input;
  const ctx =
    (await runContext(s, a, projectId, profileId, revision, q)) ?? denied();
  const { project, scope, rows, events, canSave } = ctx;
  const { accounts } = await projectMailScope(q, a.id, project);
  const proofFor = (event: (typeof events)[number]) => {
    const original = originalEvidence(event);
    return original?.id &&
      original.updatedAt &&
      accounts.has(original.account) &&
      event.proof === 'ORIGINAL'
      ? original
      : undefined;
  };
  const process = project.definition.process;
  const selectable =
    process?.steps.filter(
      (x) => x.active && x.kind !== 'chat' && x.trigger === 'manual',
    ) ?? [];
  if (!process || !selectable.length) {
    if (input.action !== 'list' || input.step) denied();
    return { steps: [], records: [], total: 0 };
  }
  const today = new Date().toISOString().slice(0, 10);
  const knowledge = activeKnowledge(process, today);
  const step =
    selectable.find((x) => x.name === (input.step ?? selectable[0].name)) ??
    denied();
  const chain = [
    step,
    ...process.steps.filter(
      (x) =>
        x.active &&
        x.trigger === 'onReview' &&
        x.kind === 'automation' &&
        (x.after
          ? x.after === step.name
          : selectable.filter((p) => p.source === x.source).length === 1) &&
        x.source === step.source,
    ),
  ];
  const skillFor = (x: Step) =>
    process.skills.find((skill) => skill.active && skill.name === x.skill) ??
    denied();
  const references = chain.map((action) =>
    researchReference(skillFor(action).instruction, rows, currentResearchFacts),
  );
  const records: RecordInput[] = [];
  const companies = new Map(rows.map((x) => [x.id, x]));
  const eventText = (e: (typeof events)[number]) =>
    [
      e.at,
      proofFor(e) || currentTimelineEvidence(e)?.internal ? e.title : '',
      e.summary,
      e.detail,
      e.labels.join(' '),
    ]
      .filter(Boolean)
      .join(' · ');
  const hold =
    /(?:\b(?:BOUNCE|AWAY|DECLINE|WIDERSPRUCH|SPERRE|UNSUBSCRIBE|STOP)\b|nicht kontaktieren|keine werbung)/iu;
  if (step.source === 'companies')
    for (const row of rows)
      records.push({
        id: row.id,
        companyId: row.id,
        name: row.name,
        text: [row.industry, row.country, ...row.applications, row.research]
          .filter(Boolean)
          .join(' · '),
        blocked: hold.test(row.research),
      });
  if (step.source === 'contacts')
    for (const row of rows)
      for (const person of row.contacts)
        records.push({
          id: person.id,
          companyId: row.id,
          contactId: person.id,
          name: row.name + ' · ' + person.name,
          text: person.role,
          blocked: !person.current || person.quality !== 'direct',
        });
  if (step.source === 'events')
    for (const e of events)
      if (e.companyId && companies.has(e.companyId))
        records.push({
          id: e.id,
          companyId: e.companyId,
          name: [
            companies.get(e.companyId)?.name,
            e.at,
            ((proofFor(e) || currentTimelineEvidence(e)?.internal) &&
              e.title) ||
              e.kind,
          ].join(' · '),
          text: eventText(e),
          blocked: hold.test(eventText(e)),
        });
  if (step.source === 'sources')
    for (const row of rows)
      for (const fact of currentResearchFacts(row)) {
        records.push({
          id: fact.id,
          companyId: row.id,
          contactId: fact.contactId,
          name: [row.name, fact.label].join(' · '),
          text: [
            fact.label,
            fact.detail,
            fact.state,
            fact.source,
            fact.locator,
          ].join(' · '),
          blocked: hold.test(fact.state),
        });
      }
  const identity = (record: RecordInput) =>
    hash([
      projectId,
      profileId,
      revision,
      step.source,
      record.id,
      record.companyId,
    ]);
  const historyByCompany = new Map<string, typeof events>();
  for (const event of events) {
    if (!event.companyId) continue;
    const list = historyByCompany.get(event.companyId) ?? [];
    list.push(event);
    historyByCompany.set(event.companyId, list);
  }
  const related = new Map<
    string,
    {
      tasks: typeof scope.projectTasks;
      opportunities: typeof ctx.opportunities;
    }
  >();
  for (const company of rows)
    related.set(company.id, { tasks: [], opportunities: [] });
  for (const task of scope.projectTasks)
    related.get(task.companyId)?.tasks.push(task);
  for (const opportunity of ctx.opportunities)
    related.get(opportunity.companyId)?.opportunities.push(opportunity);
  const stamps = new Map<string, string>();
  const currentKey = (row: RecordInput) => {
    let stamp = stamps.get(row.companyId);
    if (!stamp) {
      stamp = hash([
        'review-v2',
        references,
        projectId,
        profileId,
        revision,
        step.name,
        knowledge,
        companies.get(row.companyId),
        related.get(row.companyId),
        historyByCompany
          .get(row.companyId)
          ?.map((e) => [e, currentTimelineEvidence(e), proofFor(e)]),
        currentResearchFacts(companies.get(row.companyId) ?? denied()),
      ]);
      stamps.set(row.companyId, stamp);
    }
    return hash([stamp, row]);
  };
  if (input.action === 'list') {
    const saved = new Set(
      (
        await q
          .selectFrom('officeAcqRuns')
          .select('recordKey')
          .where('ownerId', '=', a.id)
          .where('projectId', '=', projectId)
          .where('profileId', '=', profileId)
          .where('mandateId', '=', project.mandateId)
          .where('revision', '=', revision)
          .execute()
      ).map((row) => toText(row.recordKey)),
    );
    const needle = input.search?.normalize('NFKC').trim().toLowerCase() ?? '';
    const matches = records
      .filter((r) => {
        if (!needle) return true;
        const row = companies.get(r.companyId) ?? denied();
        const research =
          step.source === 'companies' || step.source === 'contacts'
            ? projectSearchText(currentResearchFacts(row), r.contactId)
            : '';
        return [r.name, r.text, row.industry, row.country, research]
          .join(' ')
          .normalize('NFKC')
          .toLowerCase()
          .includes(needle);
      })
      .sort(
        (x, y) =>
          x.name.localeCompare(y.name, 'de') || x.id.localeCompare(y.id),
      );
    const pending = matches.filter((r) => !saved.has(currentKey(r)));
    const visible = input.onlyOpen ? pending : matches;
    const offset = input.offset ?? 0;
    return {
      steps: selectable,
      step: step.name,
      records: visible
        .slice(offset, offset + 30)
        .map((r) => ({ id: identity(r), name: r.name })),
      total: visible.length,
      remaining: pending.length,
      knowledge: knowledge.map((k) => k.name),
      canSave,
    };
  }
  const record = records.find((r) => identity(r) === input.record) ?? denied();
  const company = companies.get(record.companyId) ?? denied();
  if (!knowledge.length) conflict();
  const history = historyByCompany.get(company.id) ?? [];
  const originals = history.flatMap((e) =>
    proofFor(e)
      ? [{ id: e.id, gmailId: e.gmailId, subject: e.title, at: e.at }]
      : [],
  );
  const evidence = history.flatMap((e) => {
    const proof = proofFor(e);
    return proof
      ? (acquisitionDecisionEvent(
          { ...e, source: hash([projectId, proof.account, proof.id]) },
          project.id,
        ) ?? [])
      : [];
  });
  const selectedFacts = currentResearchFacts(company).filter(
    (f) => step.source !== 'sources' || f.id === record.id,
  );
  const result = chain.map((action, index) => {
    const comparison = compareReference(
      references[index],
      company.id,
      selectedFacts,
    );
    const skill = skillFor(action);
    const advice = acquisitionDecision({
      source: step.source,
      target: action.target,
      sourceId: record.id,
      text: record.text,
      skill: skill.instruction,
      limits: process.limits,
      knowledge: knowledge.map((k) => k.content),
      history: history.map(eventText),
      blocked: record.blocked || history.some((e) => hold.test(eventText(e))),
      today,
      decision: {
        projectId,
        projectRevision: revision,
        companyId: company.id,
        contactId: record.contactId,
        events: evidence,
        qualification: company,
      },
    });
    const hints = projectResearch(
      selectedFacts,
      skill.instruction,
      record.contactId,
    );
    return {
      ...advice,
      research: { ...hints.research, comparisons: comparison.pairs },
      name: action.name,
      kind: action.kind,
      target: action.target,
      skill: skill.name,
      instruction: skill.instruction,
      questions: [
        ...new Set([
          ...advice.questions,
          ...hints.questions,
          ...comparison.questions,
        ]),
      ],
      labels: [
        ...new Set([...advice.labels, ...hints.labels, ...comparison.labels]),
      ],
    };
  });
  const id = hash([
    currentKey(record),
    a.id,
    profileId,
    project.mandateId,
    projectId,
    revision,
    step.name,
    record,
    company,
    history,
    knowledge,
    result,
  ]);
  const confirmation = createHmac('sha256', secret).update(id).digest('hex');
  const prior = await q
    .selectFrom('officeAcqRuns')
    .select(['result', 'createdAtIso'])
    .where('id', '=', id)
    .where('ownerId', '=', a.id)
    .where('projectId', '=', projectId)
    .executeTakeFirst();
  if (prior && hash(jsonValue(prior.result)) !== hash(result)) conflict();
  return {
    id,
    confirmation,
    result,
    canSave,
    record: record.name,
    timeZone: (await s.settings(q)).timeZone,
    originals,
    related: await followLinks(
      s,
      a,
      q,
      project,
      company.id,
      related.get(company.id),
    ),
    contactId: record.contactId,
    source: record.text.slice(0, 1200),
    sourceId: record.id,
    recordKey: currentKey(record),
    companyId: company.id,
    knowledge,
    limits: process.limits,
    offer: process.offer,
    historyCount: history.length,
    mandateId: project.mandateId,
    saved: prior ? toText(prior.createdAtIso) : '',
  };
}
export async function projectRun(
  s: CrmService,
  a: Actor,
  input: Input,
  key?: string,
  onReplay?: () => void,
) {
  if (input.action !== 'save') return inspect(s, a, input, s.database.query());
  if (!key) throw new CrmError('invalidInput', 400);
  const confirmation = input.confirmation;
  const verify = await bindGrants(s.database.query(), a.id);
  async function validated(q: QueryAdapter) {
    await verify(q);
    const review = await inspect(s, a, input, q);
    if (!review.canSave) denied();
    if (!review.id || review.confirmation !== confirmation || !review.result)
      conflict();
    return { ...review, id: review.id, result: review.result };
  }
  return s.mutate<{ id: string; saved: string }>(
    { ...a, quiet: true },
    async (_actor, q) => {
      const review = await validated(q);
      if (review.saved) return { id: review.id, saved: review.saved };
      const saved = new Date().toISOString();
      await q
        .insertInto('officeAcqRuns')
        .values({
          id: review.id,
          ownerId: a.id,
          mandateId: review.mandateId,
          profileId: input.profileId,
          projectId: input.projectId,
          revision: input.revision,
          recordKey: review.recordKey,
          createdAtIso: saved,
          result: JSON.stringify(review.result),
        })
        .execute();
      return { id: review.id, saved };
    },
    {
      key,
      operation: 'officeAcquisition.run',
      input,
      onReplay,
      authorize: () => verify(s.database.query()),
      authorizeReplay: async (saved) => {
        if ((await validated(s.database.query())).id !== saved.id) conflict();
      },
    },
  );
}
