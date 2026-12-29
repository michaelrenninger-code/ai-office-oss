import { z } from 'zod';
import { prepareSeries, type Packet } from './office-vorgang-series.js';
export { prepareSeries, packetReview } from './office-vorgang-series.js';
import { caseStream } from './office-vorgang-case.js';
import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { fenceFlow } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import {
  authorizedSource,
  permittedMessages,
  pinEvidence,
  storedLabel,
  openSeries,
  prepareTargets,
  type Scope,
} from './office-beleg-target.js';
import {
  research,
  reservations,
  correspondence,
  reviewKey,
  visitTasks,
  refreshPlan,
  mailSteps,
} from './office-fall-process.js';
import { deadline, followUp } from './office-fall-time.js';
import { reviewPolicy } from './office-fall-policy.js';
import { recoverCaseReviews } from './office-fall-recovery.js';
import {
  reservationNeedsReview,
  mayAcceptReservation,
  waitReview,
  type CasePause,
} from './office-fall-review.js';
import { CrmError } from './schema.js';

const hash = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function conflict(): never {
  throw new CrmError('conflict', 409);
}
type Wait = Parameters<typeof followUp>[0];
type Candidate = Parameters<typeof research>[1][number];
type Source = Awaited<ReturnType<typeof authorizedSource>>;
type Work = {
  id: string;
  version: string;
  purpose: string;
  expires: number;
  revoked: boolean;
  scope: Scope;
  allowed: string[];
};
type Progress = {
  sourceVersion?: string;
  researchSelection?: string;
  visitReportVersion?: string;
  reviewedDrafts?: string[];
  answer?: { confirmed: string | null; release: string[] };
  results?: string[];

  ids: string[];
  processed: string[];
  wait?: Wait;
  decision?: string;
  receipt?: string;
  replyReviewRequired?: CasePause['reason'];
};
type Command =
  | {
      kind: 'series';
      packets: Packet[];
      config: Parameters<typeof prepareSeries>[1];
      reviews: Parameters<typeof prepareSeries>[2];
      policy: Parameters<typeof reviewPolicy>;
    }
  | {
      kind: 'research';
      plan: Parameters<typeof research>[0];
      rows: Candidate[];
    }
  | {
      kind: 'plan';
      reference: Omit<Wait, 'due' | 'version' | 'cancelled'>;
      rule: Parameters<typeof deadline>[1];
      proof: string;
    }
  | { kind: 'resume'; replies: Parameters<typeof followUp>[1]; cancel: boolean }
  | {
      kind: 'answer';
      choice: string;
      request: string;
      calendar: string;
      accepted: boolean;
    }
  | {
      kind: 'visit';
      report: Parameters<typeof visitTasks>[0];
      selected: string[];
    };
type Verified = { work: Work; source: Source; now: number };
function permittedVisitTasks(
  source: Source['d'],
  { report, selected }: Extract<Command, { kind: 'visit' }>,
) {
  if (
    !source.actions.includes('task') ||
    !source.services.includes('task') ||
    !source.rows.includes(report.id) ||
    report.subject !== source.scope.relationshipId
  )
    return [];
  return visitTasks(report, selected);
}
// Private server inputs only. The caller reloads grants, source and status inside
// the same transaction. The ledger contains references, not candidate details.
export async function caseStep(
  q: QueryAdapter,
  v: Verified,
  expected: number,
  cmd: Command,
) {
  const {
    work: w,
    source: { d, version },
    now,
  } = v;
  const s = w.scope;
  if (
    !w.id ||
    !w.purpose ||
    !w.version ||
    !Number.isFinite(now) ||
    !d.active ||
    now >= d.expiresAt ||
    !(w.expires > now) ||
    w.revoked ||
    !w.allowed.includes(cmd.kind) ||
    !s.profileId ||
    !s.tenantId ||
    !s.relationshipId ||
    !s.userId ||
    s.profileId !== d.scope.profileId ||
    s.tenantId !== d.scope.tenantId ||
    s.relationshipId !== d.scope.relationshipId ||
    s.userId !== d.scope.userId
  )
    throw new CrmError('forbidden', 403);
  const stream = caseStream(s, w);
  const old = await ledgerHead(q, stream);
  if ((old?.revision ?? 0) !== expected) conflict();
  const prior = old?.entry as Progress | undefined;
  const state: Progress = { ids: [], processed: [], ...prior };
  const cancelling = cmd.kind === 'resume' && cmd.cancel;
  if (
    ((state.receipt || state.replyReviewRequired) && !cancelling) ||
    state.decision === 'stop' ||
    state.decision === 'answered'
  )
    conflict();
  let output: unknown;
  switch (cmd.kind) {
    case 'series': {
      if (
        !d.actions.includes('draft') ||
        !d.services.includes('draft') ||
        cmd.config.sender !== d.alias ||
        cmd.policy[1].actor !== s.userId
      )
        conflict();
      const [rules, context, members] = cmd.policy;
      const drafts = prepareSeries(
        cmd.packets.filter(
          (p) =>
            d.rows.includes(p.id) &&
            (!d.providerVerified ||
              (p.sender === d.alias &&
                p.recipient.trim().toLowerCase() ===
                  d.relation.address.toLowerCase())) &&
            !state.processed.includes(hash(p.id, p.version)),
        ),
        cmd.config,
        cmd.reviews,
        [rules, { ...context, now }, members],
      );
      state.processed.push(...drafts.map((x) => hash(x.id, x.preview.version)));
      if (!drafts.length) conflict();
      state.results = drafts.map((x) => x.id);
      state.reviewedDrafts = [
        ...new Set([
          ...(state.reviewedDrafts ?? []),
          ...drafts.map((draft) => hash(reviewKey(draft.preview))),
        ]),
      ];
      output = drafts;
      break;
    }
    case 'research': {
      const plan = cmd.plan;
      const blocked = new Set(
        (d.casePlans ?? []).flatMap(({ command }) =>
          command.kind === 'research'
            ? [
                ...command.plan.excluded,
                ...command.rows
                  .filter((r) => r.blocked || !r.consent)
                  .map((r) => r.id),
              ]
            : [],
        ),
      );
      const rows = cmd.rows.filter(
        (r) => d.rows.includes(r.id) && !blocked.has(r.id),
      );
      const b = plan.phase === 'B';
      const permitted = research(
        {
          ...plan,
          phase: 'A',
          stopped: false,
          limit: Math.max(plan.limit, state.ids.length),
        },
        rows.filter((r) => state.ids.includes(r.id)),
      ).checkpoint;
      if (plan.stopped) return { revision: expected, output: permitted };
      const next = research(
        {
          ...plan,
          processed: state.processed,
          finalIds: plan.finalIds.filter((id) => state.ids.includes(id)),
        },
        rows,
      );
      if (!b) {
        if (state.processed.length) conflict();
        state.ids = next.checkpoint.map((r) => r.id);
      } else {
        // A replay must prove the original approval and current eligibility.
        // Never interpret disappearance of the remaining rows as completion.
        if (!plan.approved || !version || state.sourceVersion !== version)
          conflict();
        const approved = [...new Set(plan.finalIds)].sort();
        const selected = state.ids.filter((id) => approved.includes(id));
        if (
          !selected.length ||
          selected.some((id) => !permitted.some((row) => row.id === id))
        )
          conflict();
        const selection = hash(
          stream,
          version,
          w.purpose,
          plan.privateProfile,
          approved,
          [...new Set(plan.sources)].sort(),
          [...new Set(plan.excluded)].sort(),
          permitted
            .filter((r) => selected.includes(r.id))
            .map(({ id, source, location }) => [id, source, location])
            .sort(([a], [b]) => a.localeCompare(b)),
        );
        if (state.processed.length && state.researchSelection !== selection)
          conflict();
        if (!next.contacts.length) {
          if (!selected.every((id) => state.processed.includes(id))) conflict();
          await pinEvidence(q, s, version);
          return { revision: expected, output: next };
        }
        state.researchSelection = selection;
        state.processed = [...state.processed, ...next.contacts];
      }
      output = next;
      break;
    }
    case 'plan': {
      if (
        state.wait ||
        !cmd.proof ||
        !d.rows.includes(cmd.proof) ||
        cmd.reference.customer !== s.relationshipId ||
        cmd.rule.version !== w.version
      )
        conflict();
      const dates = deadline(cmd.reference.started, cmd.rule);
      if (
        dates.length !== 1 ||
        Date.parse(dates[0]) >= Math.min(w.expires, d.expiresAt)
      )
        conflict();
      state.wait = {
        ...cmd.reference,
        due: Date.parse(dates[0]),
        version: w.version,
        cancelled: false,
      };
      if (followUp(state.wait, [], now) === 'stop') conflict();
      state.ids = [cmd.proof];
      output = state.wait;
      break;
    }
    case 'resume': {
      if (
        !state.wait ||
        (!cmd.cancel && !state.ids.every((id) => d.rows.includes(id)))
      )
        conflict();
      if (cmd.cancel) {
        state.wait = { ...state.wait, cancelled: true };
        delete state.replyReviewRequired;
      }
      const decision = followUp(state.wait, cmd.replies, now);
      if (decision === 'remind' || decision === 'wait') {
        state.replyReviewRequired ??= waitReview(
          d,
          state.wait,
          state.ids[0],
          [...cmd.replies, ...waitReplies(d, stream)],
          now,
        );
      }
      state.decision = state.replyReviewRequired ? 'wait' : decision;
      if (state.decision === 'remind')
        state.receipt = hash(stream, state.wait.due);
      output = {
        decision: state.decision,
        proof: d.rows.includes(state.ids[0]) ? state.ids[0] : undefined,
        reminderId: cancelling ? undefined : state.receipt,
      };
      break;
    }
    case 'answer': {
      if (
        state.receipt ||
        !d.actions.includes('reservation') ||
        !d.services.includes('reservation')
      )
        conflict();
      const choices = d.visits.filter(
        (x) => x.request === cmd.request && x.calendar === cmd.calendar,
      );
      if (
        choices.length !== 1 ||
        (cmd.accepted && !mayAcceptReservation(d, choices[0], cmd.choice)) ||
        !d.rows.includes(cmd.request) ||
        !choices[0].slots.some((x) => x.id === cmd.choice)
      )
        conflict();
      const slots = choices[0].slots;
      if (
        !permittedMessages(d).some(
          (m) =>
            m.messageId === cmd.request &&
            m.direction === 'out' &&
            !m.automatic,
        )
      )
        conflict();
      const valid = reservations(
        cmd.request,
        cmd.calendar,
        slots,
        choices[0].busy,
      );
      if (
        !valid ||
        (cmd.accepted && !valid.some((x) => x.id === cmd.choice && !x.issue))
      )
        conflict();
      state.receipt = hash(stream, cmd.request, cmd.calendar);
      state.answer = {
        confirmed: cmd.accepted ? cmd.choice : null,
        release: slots
          .filter((x) => !cmd.accepted || x.id !== cmd.choice)
          .map((x) => x.id),
      };
      output = state.answer;
      break;
    }
    case 'visit': {
      const tasks = permittedVisitTasks(d, cmd).filter(
        (t) => !state.processed.includes(t.businessId),
      );
      if (!tasks.length) conflict();
      state.visitReportVersion = cmd.report.version;
      state.results = tasks.map((t) => t.source);
      state.processed.push(...tasks.map((t) => t.businessId));
      output = tasks;
      break;
    }
  }
  if (cancelling && state.receipt) {
    await fenceFlow(q, s.userId, 'profile:' + s.profileId);
    if (await reminderApplied(q, s, state.receipt)) conflict();
  }
  await pinEvidence(q, s, version);
  await appendLedger(q, stream, expected + 1, 'case-' + cmd.kind, {
    ...state,
    sourceVersion: version,
  });
  return { revision: expected + 1, output };
}
export async function runCase(
  q: QueryAdapter,
  w: Work,
  expected: number,
  load: (source: Source) => Promise<Command>,
) {
  const source = await authorizedSource(q, w.scope);
  const cmd = await load(source);
  return caseStep(q, { work: w, source, now: Date.now() }, expected, cmd);
}
async function reminderApplied(q: QueryAdapter, s: Scope, id: string) {
  // Same business key as the editor's manual task receipt.
  const key = hash(s.tenantId, s.profileId, s.relationshipId, 'task', id, id);
  return (await ledgerHead(q, hash('receipt', key)))?.kind === 'receipt';
}
export async function caseTargets(
  q: QueryAdapter,
  scope: Scope,
  run: string,
  completed: string[],
  events: Parameters<typeof correspondence>[0],
) {
  const { d, version } = await authorizedSource(q, scope);
  const prepared = await prepareTargets(q, scope);
  const pauses = new Map<string, CasePause>();
  const pausedReceipts = new Set<string>();
  const seen = new Set<string>();
  const now = Date.now();
  for (const { work, command } of d.casePlans ?? []) {
    if (command.kind !== 'resume' || work.revoked || work.expires <= now)
      continue;
    const stream = caseStream(scope, work);
    if (seen.has(stream)) continue;
    seen.add(stream);
    const head = await ledgerHead(q, stream);
    const progress = head?.entry as Progress | undefined;
    if (
      !progress?.wait ||
      progress.decision === 'stop' ||
      progress.decision === 'answered'
    )
      continue;
    const reason =
      progress.replyReviewRequired ??
      waitReview(
        d,
        progress.wait,
        progress.ids[0],
        waitReplies(d, stream),
        now,
      ) ??
      (progress.receipt && progress.sourceVersion !== version
        ? 'source'
        : undefined);
    if (!reason) continue;
    if (progress.receipt) {
      // The confirmed editor effect may already have completed. A later
      // reply only pauses work that still awaits its business receipt.
      if (await reminderApplied(q, scope, progress.receipt)) continue;
      pausedReceipts.add(progress.receipt);
    }
    pauses.set(stream, { id: work.id, reason });
  }
  const effects = prepared.filter((effect) => {
    if (effect.operation === 'task' && pausedReceipts.has(effect.businessId))
      return false;
    const pause = reservationNeedsReview(d, effect);
    if (!pause) return true;
    pauses.set(pause.id, pause);
    return false;
  });
  const artifacts = effects.flatMap((e) => {
    if (e.operation !== 'file') return [];
    const parsed = z
      .object({
        fileId: z.string().min(1).optional(),
        packetId: z.string().min(1).optional(),
        version: z.string().min(1),
        folderId: z.string().min(1),
      })
      .safeParse(e.payload);
    if (!parsed.success) return [];
    const { fileId, packetId, version, folderId } = parsed.data;
    const id = fileId ?? packetId;
    return id ? [{ id, version, target: folderId }] : [];
  });
  const messages = permittedMessages(d);
  const steps = (
    await Promise.all(
      messages.map(async (m) => {
        const canLabel =
          d.actions.includes('label') && d.services.includes('label');
        const canArchive =
          canLabel &&
          d.move &&
          m.direction === 'in' &&
          m.folderId === d.inboxId &&
          d.labelId !== d.inboxId;
        const saved = d.providerVerified
          ? await storedLabel(q, d, m.messageId)
          : undefined;
        const permitted = !canLabel
          ? []
          : d.providerVerified
            ? !saved
              ? ['label']
              : canArchive && !saved.removeInbox
                ? ['archive']
                : []
            : canArchive
              ? ['label', 'archive']
              : ['label'];
        return mailSteps(
          m.messageId,
          m.direction,
          d.labelId,
          permitted,
          completed,
        ).map((step) => ({ ...step, message: m.messageId, label: d.labelId }));
      }),
    )
  ).flat();
  return {
    effects,
    pauses: [...pauses.values()],
    steps,
    refresh: refreshPlan(run, artifacts, []),
    history: correspondence(
      events.filter(
        (e) =>
          e.firm === scope.relationshipId &&
          messages.some((m) => m.messageId === e.message),
      ),
    ),
  };
}

// Provider-owned proposals only. HTTP callers choose an opaque reference.
export type CasePlan = {
  work: Omit<Work, 'scope'>;
  revision: number;
  command: Command;
};
type Extended = Source['d'] & {
  caseEvents?: Parameters<typeof correspondence>[0];
  completedSteps?: string[];
};
function waitReplies(d: Extended, stream: string) {
  return (d.casePlans ?? []).flatMap(({ work, command }) =>
    command.kind === 'resume' && caseStream(d.scope, work) === stream
      ? command.replies
      : [],
  );
}
function choices(d: Extended, version: string, actions: Set<string>) {
  return (d.casePlans ?? []).flatMap((plan) => {
    const { work, command } = plan;
    const permission =
      command.kind === 'series'
        ? 'Entwurf'
        : command.kind === 'research'
          ? 'Tabelle lesen'
          : 'Aufgabe';
    if (
      (command.kind === 'visit' && !permittedVisitTasks(d, command).length) ||
      (command.kind === 'plan' && !d.rows.includes(command.proof)) ||
      (command.kind === 'answer' &&
        (!permittedMessages(d).some(
          (m) =>
            m.messageId === command.request &&
            m.direction === 'out' &&
            !m.automatic,
        ) ||
          (command.accepted &&
            d.visits.some(
              (v) =>
                v.request === command.request &&
                v.calendar === command.calendar &&
                !mayAcceptReservation(d, v, command.choice),
            )))) ||
      !actions.has(permission) ||
      !actions.has('Freigeben') ||
      !Number.isFinite(work.expires) ||
      work.revoked ||
      work.expires <= Date.now() ||
      !work.allowed.includes(command.kind)
    )
      return [];
    return [
      {
        token: hash(d.scope, version, plan),
        kind: command.kind,
        id: work.id,
        revision: plan.revision,
        plan,
      },
    ];
  });
}
export async function inspectCases(
  q: QueryAdapter,
  s: Scope,
  actions: Set<string>,
) {
  const { d, version } = await authorizedSource(q, s);
  const source: Extended = d;
  const { effects, history, refresh, steps, pauses } = await caseTargets(
    q,
    s,
    version,
    source.completedSteps ?? [],
    source.caseEvents ?? [],
  );
  const current = [];
  const candidates = new Map<
    string,
    {
      id: string;
      source: string;
      location: string;
      approved: boolean;
      privateProfile: boolean;
    }
  >();
  const status = new Map<
    string,
    {
      key: string;
      id: string;
      revision: number;
      decision?: string;
      due?: number;
      remaining: number;
      processed: number;
    }
  >();
  for (const { token, kind, id, revision, plan } of choices(
    d,
    version,
    actions,
  )) {
    const stream = caseStream(s, plan.work);
    const head = await ledgerHead(q, stream);
    const progress = head?.entry as Progress | undefined;
    if (progress && plan.command.kind === 'research') {
      const { rows, plan: search } = plan.command;
      const blocked = new Set(
        (d.casePlans ?? []).flatMap(({ command }) =>
          command.kind === 'research'
            ? [
                ...command.plan.excluded,
                ...command.rows
                  .filter((r) => r.blocked || !r.consent)
                  .map((r) => r.id),
              ]
            : [],
        ),
      );
      const permitted = research(
        { ...search, phase: 'A', stopped: false, excluded: [...blocked] },
        rows.filter(
          (r) => d.rows.includes(r.id) && progress.ids.includes(r.id),
        ),
      );
      for (const row of permitted.checkpoint)
        candidates.set(hash(stream, row.id), {
          id: row.id,
          source: row.source,
          location: row.location,
          approved: progress.processed.includes(row.id),
          privateProfile: search.privateProfile,
        });
    }
    if (progress && head && progress.ids.every((id) => d.rows.includes(id))) {
      status.set(stream, {
        key: stream,
        id,
        revision: head.revision,
        decision: progress.decision,
        due: progress.wait?.due,
        remaining: progress.ids.filter((id) => !progress.processed.includes(id))
          .length,
        processed: progress.processed.length,
      });
    }
    const cancelling = plan.command.kind === 'resume' && plan.command.cancel;
    if (
      revision === (head?.revision ?? 0) &&
      (!(progress?.receipt || progress?.replyReviewRequired) || cancelling) &&
      (!cancelling ||
        !progress?.receipt ||
        !(await reminderApplied(q, s, progress.receipt))) &&
      progress?.decision !== 'answered' &&
      progress?.decision !== 'stop'
    )
      current.push({
        token,
        kind,
        id,
        revision,
        detail: describePlan(plan.command, d),
      });
  }
  const recovery = await recoverCaseReviews(
    q,
    s,
    d,
    version,
    actions,
    effects,
    actions.has('Freigeben') ? pauses : [],
  );
  return {
    effects,
    caseView: {
      status: [...status.values()],
      candidates: [...candidates.values()],
      history,
      refresh: actions.has('Datei ablegen') ? refresh : [],
      steps,
      pendingSeries:
        actions.has('Entwurf') && actions.has('Freigeben')
          ? await openSeries(q, d)
          : [],
      blockedMail: Boolean(
        d.providerVerified &&
        d.actions.includes('label') &&
        !d.services.includes('label') &&
        d.labelId &&
        actions.has('Mailtext') &&
        permittedMessages(d).length,
      ),
      choices: current,
      ...(recovery ? { recovery } : {}),
    },
  };
}
export async function selectCase(
  q: QueryAdapter,
  s: Scope,
  actions: Set<string>,
  token: string,
) {
  const { d, version } = await authorizedSource(q, s);
  const hits = choices(d, version, actions).filter((x) => x.token === token);
  if (hits.length !== 1) conflict();
  const { work, command, revision } = hits[0].plan;
  return runCase(q, { ...work, scope: s }, revision, async (current) => {
    if (current.version !== version) conflict();
    return command;
  });
}

function describePlan(cmd: Command, d: Extended) {
  switch (cmd.kind) {
    case 'plan':
      return [
        cmd.reference.period,
        cmd.reference.object,
        cmd.proof,
        ...deadline(cmd.reference.started, cmd.rule),
      ].join(' · ');
    case 'resume':
      return cmd.cancel ? 'Abbrechen' : 'Antwort und Frist erneut prüfen';
    case 'research':
      return [
        cmd.plan.phase,
        cmd.plan.stopped
          ? 'Zwischenstand öffnen'
          : 'Suchgrenze ' + cmd.plan.limit,
        ...cmd.plan.sources,
      ].join(' · ');
    case 'answer':
      return [
        cmd.request,
        cmd.calendar,
        cmd.choice,
        cmd.accepted ? 'Zusage' : 'Absage',
      ].join(' · ');
    case 'visit':
      return visitTasks(cmd.report, cmd.selected)
        .map((t) => t.title)
        .join(' · ');
    case 'series': {
      const [rules, ctx, members] = cmd.policy;
      const decision = reviewPolicy(
        rules,
        { ...ctx, now: Date.now() },
        members,
      );
      const rule = [...rules].sort((a, b) => b.priority - a.priority)[0];
      const status = !decision
        ? 'Freigabe gesperrt'
        : decision.required
          ? (decision.escalated ? 'Eskalation an ' : 'Freigabe durch ') +
            decision.person
          : 'Unter dem Schwellwert';
      const packets = cmd.packets
        .filter(
          (p) =>
            d.rows.includes(p.id) &&
            (!d.providerVerified ||
              (p.sender === d.alias &&
                p.recipient.trim().toLowerCase() ===
                  d.relation.address.toLowerCase())) &&
            cmd.config.selected.includes(p.id),
        )
        .map((p) => [p.id, p.version, p.sender, p.recipient].join(' · '))
        .join(' / ');
      return [
        packets,
        rule ? 'Schwellwert ' + rule.limit : 'Regel fehlt',
        status,
      ].join(' · ');
    }
  }
}
