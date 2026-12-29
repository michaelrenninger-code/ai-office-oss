import { returnKey } from './office-return.js';
import { example } from './office-round-data.js';
import { exampleMail } from './office-sales-mail.js';
import { connectExamples, readExamples, links } from './office-sales-crm.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireCapability, conditions, type Actor } from './authorization.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import {
  evaluate,
  goals,
  nextOutcomes,
  outcomes,
} from './office-round-data.js';
import { validDay, localInstants } from './office-fall-time.js';

const plan = z.strictObject({
  goal: z.string().trim().min(1).max(128),
  holiday: z.boolean(),
  delay: z.number().int().min(1).max(60),
});
const task = z.object({
  id: z.string(),
  name: z.string(),
  ownerId: z.string(),
  status: z.string(),
  updatedAt: z.string(),
  dueAt: z.string(),
});
const outcome = z.enum([
  'proposed',
  'agreed',
  'visited',
  'technical',
  'inquiry',
]);
const linkedTask = task.extend({
  sourceKey: z.string().optional(),
  mail: z.string().optional(),
  goal: z.string().optional(),
  evidence: z.string().optional(),
});
const stored = z.object({
  refs: links.optional(),
  plan,
  tasks: z.record(z.string(), linkedTask),
  appointments: z
    .record(z.string(), z.object({ date: z.string(), proof: z.string() }))
    .default({}),
  activities: z.record(z.string(), z.literal('proposed')).default({}),
  progress: z.record(z.string(), outcome).default({}),
  replies: z.record(z.string(), z.boolean()).default({}),
  signals: z.record(z.string(), z.enum(['reply', 'block'])),
  history: z.array(
    z.object({ at: z.string(), label: z.string(), contact: z.number() }),
  ),
});
const write = {
  revision: z.number().int().nonnegative(),
  confirmed: z.literal(true),
};
export const roundCommand = z.strictObject({
  action: z.literal('winterRound'),
  command: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('read') }),
    z.strictObject({ type: z.literal('connect'), ...write }),
    z.strictObject({ type: z.literal('plan'), ...write, plan }),
    z.strictObject({
      type: z.enum(['task', 'complete', 'reply', 'block']).or(outcome),
      ...write,
      proof: z.string().trim().min(1).max(240).optional(),
      date: z.string().optional(),
      contact: z.number().int().min(1).max(32),
    }),
  ]),
});
type Command = z.infer<typeof roundCommand>['command'];
export async function officeRound(
  service: CrmService,
  actor: Actor,
  command: Command,
) {
  if (
    actor.via ||
    actor.origin ||
    process.env.OFFICE_SAMPLE_ROUND !== '1' ||
    process.env.APP_SAMPLE_DATA !== 'true'
  )
    throw new CrmError('forbidden', 403);
  await requireCapability(actor, 'manage', 'settings');
  await conditions(actor, 'tasks', 'read');
  const stream = createHash('sha256')
    .update(
      JSON.stringify([
        'sample-round-v1',
        process.env.OFFICE_TENANT_ID || 'main',
        actor.id,
        'Winter',
      ]),
    )
    .digest('hex');
  return service.mutate(actor, async (user, q) => {
    await requireCapability(user, 'manage', 'settings');
    await conditions(user, 'tasks', 'read');
    const head = await ledgerHead(q, stream);
    let revision = head?.revision ?? 0;
    if (command.type !== 'read' && command.revision !== revision)
      throw new CrmError('conflict', 409);
    const state = stored.parse(
      head?.entry ?? {
        plan: { goal: goals[0], delay: 1, holiday: false },
        tasks: {},
        replies: {},
        signals: {},
        history: [],
      },
    );
    if (command.type === 'connect') {
      if (state.refs) throw new CrmError('conflict', 409);
      state.refs = await connectExamples(service, user, q);
    }
    const records = state.refs
      ? await readExamples(service, user, q, state.refs, {
          ...state.signals,
          ...Object.fromEntries(
            Object.keys(state.replies).map((k) => [k, 'reply']),
          ),
        })
      : [];
    const tasks: Record<
      string,
      z.infer<typeof linkedTask> & { manual: boolean }
    > = {};
    for (const [key, previous] of Object.entries(state.tasks)) {
      const index = Array.from({ length: 32 }, (_, i) => i + 1).find(
        (n) => String(n) === key || returnKey(example(n).source) === key,
      );
      if (!index || tasks[index]) throw new CrmError('conflict', 409);
      const sourceKey = returnKey(example(index).source);
      if (previous.sourceKey && previous.sourceKey !== sourceKey)
        throw new CrmError('conflict', 409);
      const live = task.parse(await service.get(user, 'tasks', previous.id, q));
      if (live.ownerId !== actor.id) throw new CrmError('forbidden', 403);
      tasks[index] = {
        ...previous,
        ...live,
        manual: JSON.stringify(task.parse(previous)) !== JSON.stringify(live),
      };
    }
    if (command.type !== 'read') {
      let label: string,
        contact = 0;
      if (command.type === 'connect') {
        label = 'CRM-Testbestand verbunden';
      } else if (command.type === 'plan') {
        state.plan = command.plan;
        label =
          command.plan.goal +
          ' · ' +
          command.plan.delay +
          ' AT · Montag ' +
          (command.plan.holiday ? 'gesperrt' : 'frei');
      } else {
        contact = command.contact;
        const previous = tasks[contact];
        const { event, result } = evaluate(
          contact,
          state.plan,
          state.signals[contact],
          previous
            ? [
                {
                  id: previous.id,
                  key: previous.sourceKey ?? returnKey(example(contact).source),
                  manual: previous.manual,
                  due: previous.dueAt.slice(0, 10),
                  goal: previous.goal ?? '',
                  mail: previous.mail ?? '',
                  evidence: previous.evidence ?? '',
                },
              ]
            : [],
          {
            read: true,
            unique:
              !state.refs ||
              records.filter((r) => r.id === contact).length === 1,
            followUp: !records.find((r) => r.id === contact)?.previous,
          },
        );
        if (
          command.type !== 'task' &&
          command.type !== 'complete' &&
          command.type !== 'reply' &&
          command.type !== 'block'
        ) {
          const next = nextOutcomes(
            state.plan.goal,
            state.activities[contact] ?? state.progress[contact],
          );
          if (
            result.state === 'blocked' ||
            result.state === 'review' ||
            !next.includes(command.type) ||
            (command.type === 'proposed' && result.state !== 'suggestion')
          )
            throw new CrmError('conflict', 409);
          label = outcomes[command.type];
          if (command.type === 'proposed')
            state.activities[contact] = 'proposed';
          else {
            if (command.type === 'agreed' || command.type === 'visited') {
              if (!command.date || !validDay(command.date) || !command.proof)
                throw new CrmError('invalidInput');
              if (command.type === 'agreed')
                state.appointments[contact] = {
                  date: command.date,
                  proof: command.proof,
                };
              label += ' · ' + command.date + ' · ' + command.proof;
            }
            delete state.activities[contact];
            state.progress[contact] = command.type;
          }
        } else if (command.type === 'reply' || command.type === 'block') {
          if (
            state.signals[contact] === 'block' ||
            state.signals[contact] === command.type ||
            result.state === 'blocked'
          )
            throw new CrmError('conflict', 409);
          if (state.signals[contact] === 'reply' || command.type === 'reply')
            state.replies[contact] = true;
          state.signals[contact] = command.type;
          if (command.type === 'reply' && state.refs) {
            const row = records.find((r) => r.id === contact);
            if (!row) throw new CrmError('conflict', 409);
            row.messages = exampleMail(contact, true);
          }
          label =
            command.type === 'block'
              ? 'Widerspruch erfasst'
              : 'Persönliche Antwort erfasst';
        } else {
          if (previous && (previous.manual || previous.status !== 'open'))
            throw new CrmError('conflict', 409);
          let values: Record<string, string>;
          if (command.type === 'complete') {
            if (!previous) throw new CrmError('conflict', 409);
            values = {
              status: 'completed',
              result: 'In der Testrunde abgeschlossen',
            };
            label = 'Aufgabe erledigt';
          } else {
            if (
              result.state !== 'suggestion' ||
              state.activities[contact] ||
              state.progress[contact] ||
              records[contact - 1]?.previous
            )
              throw new CrmError('forbidden', 403);
            const times = localInstants(result.due, '09:00', 'Europe/Berlin');
            if (times.length !== 1) throw new CrmError('invalidInput');
            const name = '[Test] ' + event.source.contact + ' · ' + result.goal;
            if (
              previous &&
              result.action === 'keep' &&
              previous.name === name &&
              previous.dueAt === times[0]
            )
              throw new CrmError('conflict', 409);
            values = {
              name,
              ...(state.refs
                ? { companyId: state.refs[contact].companyId }
                : {}),
              dueAt: times[0],
              description: [
                'Muster · Winter',
                event.source.company,
                event.source.site,
                event.source.account,
                event.source.tracking,
                event.source.original,
                event.mail,
                event.evidence,
              ].join(' · '),
            };
            label =
              (previous ? 'Aufgabe geändert' : 'Aufgabe angelegt') +
              ' · ' +
              result.due +
              ' · ' +
              result.goal;
          }
          const saved = await service.save(
            user,
            'tasks',
            values,
            previous?.id,
            q,
          );
          const current = task.parse(
            await service.get(user, 'tasks', String(saved.id), q),
          );
          if (
            current.ownerId !== actor.id ||
            current.status !==
              (command.type === 'complete' ? 'completed' : 'open')
          )
            throw new CrmError('conflict', 409);
          const sourceKey = returnKey(event.source);
          const linked = {
            ...current,
            sourceKey,
            mail: event.mail,
            evidence: event.evidence,
            goal:
              command.type === 'complete' ? previous?.goal : state.plan.goal,
          };
          tasks[contact] = { ...linked, manual: false };
          delete state.tasks[contact];
          state.tasks[sourceKey] = linked;
        }
      }
      state.history.unshift({ at: new Date().toISOString(), contact, label });
      state.history = state.history.slice(0, 100);
      await appendLedger(q, stream, ++revision, 'winter-round', state);
    }
    return { ...state, tasks, revision, records };
  });
}
export type RoundData = Awaited<ReturnType<typeof officeRound>>;
