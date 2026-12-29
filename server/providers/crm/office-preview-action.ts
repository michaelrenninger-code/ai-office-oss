import { safePart, samplePaths } from './office-file-rule.js';
import { proposals } from './office-fall-time.js';
import { reservations } from './office-fall-process.js';
import { validScheduleZone } from './office-schedule.js';
import {
  actionGoals,
  type ActionPreviewInput,
  type ActionPreviewResult,
} from './office-preview-action-schema.js';
import type { TriggerFacts } from './office-trigger.js';
import type { eventFacts } from './office-source.js';
import type { flowDefinition } from './office-flows.js';
import type { OfficeTable } from './office-audit.js';
import type { z } from 'zod';

type Source = ActionPreviewResult['source'];
type Target = Pick<ActionPreviewResult, 'target' | 'effect'>;
type Definition = z.infer<typeof flowDefinition>;
type Event = {
  revision: number;
  source: string;
  triggerFacts?: TriggerFacts;
  eventFacts?: z.infer<typeof eventFacts>;
};

function sourceReference(facts: TriggerFacts): Source | undefined {
  switch (facts.kind) {
    case 'mail':
      if (facts.messageId && facts.version)
        return {
          id: facts.sourceId,
          object: facts.messageId,
          revision: facts.version,
        };
      return;
    case 'file':
      if (facts.fileId)
        return {
          id: facts.sourceId,
          object: facts.fileId,
          revision: facts.version,
        };
      return;
    case 'record':
      if (facts.recordId)
        return {
          id: facts.sourceId,
          object: facts.recordId,
          revision: String(facts.revision),
        };
      return;
    case 'schedule':
      return {
        id: 'Zeitplan',
        object: facts.owner,
        revision: new Date(facts.instant).toISOString(),
      };
    case 'wait':
      return {
        id: facts.sourceId,
        object: facts.messageId,
        revision: new Date(facts.sentAt).toISOString(),
      };
  }
}

function targetFor(
  d: Definition,
  event: Event,
  facts: TriggerFacts,
  source: Source,
  command: ActionPreviewInput,
  tables: OfficeTable[],
): Target | string {
  const output = d.outputSettings;
  const config = d.sourceSettings?.trigger;
  const zone = config && 'zone' in config ? config.zone : 'UTC';
  const attachment = event.eventFacts?.attachment && event.eventFacts.fileName;
  const inbound = facts.kind === 'mail' && facts.direction === 'in';
  const selectedParts = d.sourceSettings?.parts ?? [];
  switch (command.action) {
    case 'archive': {
      if (
        (!inbound && facts.kind !== 'file') ||
        (inbound && !selectedParts.includes('Anhänge')) ||
        !attachment ||
        !safePart(attachment)
      )
        return 'Eine eindeutige Anlage aus Eingang oder Datei fehlt.';
      if (output?.file !== 'Original' || !output.folder)
        return 'Für die Ablage Original und Zielordner festlegen.';
      const recipe = d.recipe?.values;
      const segments = output.folder
        .replaceAll('{id}', source.object)
        .split('/');
      const paths = recipe
        ? output.folder === recipe.folder
          ? samplePaths(
              recipe,
              attachment,
              event.eventFacts?.customer ?? '',
              event.eventFacts ?? {},
            )
          : undefined
        : segments.every(safePart)
          ? [[...segments, attachment].join('/')]
          : undefined;
      return paths?.length === 1
        ? {
            target: { adapter: 'file', id: paths[0], reference: paths[0] },
            effect: 'fileCopy',
          }
        : 'Zielpfad, Ablagerecht oder Dateien sind nicht eindeutig.';
    }
    case 'order': {
      const [mapping] = d.mapping;
      const target = mapping?.binding;
      const origin = mapping?.sourceBinding;
      const sourceTable =
        origin && tables.find((item) => item.id === 'profile:' + origin.table);
      const sourceField = sourceTable?.readable?.find(
        (item) => item.id === origin?.field && item.type === origin.type,
      );
      const table = tables.find(
        (item) => item.id === 'profile:' + target?.table,
      );
      const field =
        target &&
        table?.bindings?.find(
          (item) => item.id === target.field && item.type === target.type,
        );
      if (
        (!inbound && facts.kind !== 'file') ||
        (inbound && !selectedParts.includes('Anhänge')) ||
        !attachment ||
        !safePart(attachment)
      )
        return 'Ein einzelner belegter Auftrag aus Eingang oder Datei fehlt.';
      if (
        d.mapping.length !== 1 ||
        !sourceField ||
        !sourceTable?.read.includes(sourceField.name) ||
        !target ||
        !field ||
        !table?.read.includes(field.name) ||
        !table.update.includes(field.name)
      )
        return 'Eine eindeutig gebundene und rücklesbare Zielspalte der Bestellung fehlt.';
      return {
        target: {
          adapter: 'order',
          id: JSON.stringify([
            target.table,
            target.field,
            command.orderId,
            command.position,
          ]),
          reference: [
            table.name,
            field.name,
            command.orderId,
            command.position,
          ].join(' · '),
        },
        effect: 'orderEntry',
      };
    }
    case 'recognize': {
      const owner = 'owner' in facts ? facts.owner : output?.owner;
      if (!owner || !output?.task)
        return 'Zuständigkeit oder Aufgabenziel fehlt.';
      const suggestions = proposals(
        {
          messageId: source.object,
          text: event.source,
          relationshipId: source.id,
          profileId: d.profileId,
          tenantId: 'synthetic',
          userId: 'synthetic',
          revision: source.revision,
        },
        owner,
        zone,
      );
      if (
        suggestions.length !== 1 ||
        (suggestions[0].due && suggestions[0].instants.length !== 1)
      )
        return 'Genau eine Aufgabe mit eindeutiger Frist oder ohne Frist vorgeben.';
      return {
        target: {
          adapter: 'task',
          id: suggestions[0].key,
          reference: [
            owner,
            output.task,
            suggestions[0].title.slice(0, 140),
            ...(suggestions[0].instants ?? []),
          ].join(' · '),
        },
        effect: 'taskProposal',
      };
    }
    case 'reserve': {
      if (!inbound && facts.kind !== 'schedule' && facts.kind !== 'wait')
        return 'Eine Reservierungsprobe braucht Eingang, Zeitpunkt oder eine offene Antwortfrist.';
      if (!output?.task || !output.owner)
        return 'Aufgabenname oder Zuständigkeit für den Kalender fehlt.';
      if (command.availability === 'absent')
        return 'Die zuständige Testperson ist abwesend.';
      if (!validScheduleZone(command.zone))
        return 'Zeitzone der Reservierung prüfen.';
      const calendar = 'test-calendar';
      const slots = [
        {
          id: 'preview',
          day: command.day,
          time: command.time,
          zone: command.zone,
          minutes: command.minutes,
        },
      ];
      const [candidate] =
        reservations(source.object, calendar, slots, []) ?? [];
      if (candidate?.start === undefined || candidate.end === undefined)
        return 'Der gewünschte lokale Termin ist bei der Zeitumstellung nicht eindeutig.';
      const busy =
        command.availability === 'busy'
          ? [{ start: candidate.start, end: candidate.end }]
          : [];
      const [checked] =
        reservations(source.object, calendar, slots, busy) ?? [];
      if (!checked || checked.issue)
        return 'Der gewünschte Zeitraum im Testkalender ist belegt.';
      return {
        target: {
          adapter: 'calendar',
          id: JSON.stringify([calendar, candidate.start, candidate.end]),
          reference: [
            calendar,
            'owner' in facts ? facts.owner : output.owner,
            new Date(candidate.start).toISOString(),
            new Date(candidate.end).toISOString(),
            command.zone,
          ].join(' · '),
        },
        effect: 'tentativeSlot',
      };
    }
    default: {
      if (
        (!inbound && !(command.action === 'reply' && facts.kind === 'wait')) ||
        !selectedParts.includes('Mailtext')
      )
        return 'Für diese Entwurfsprobe passt die Quellrichtung nicht.';
      if (
        output?.communication !== 'Postfachentwurf' ||
        !/^[^\s,@;<>]+@[^\s,@;<>]+\.invalid$/i.test(output.recipient)
      )
        return 'Einen Postfachentwurf mit eindeutiger synthetischer Empfängeradresse hinterlegen.';
      return {
        target: {
          adapter: 'mail',
          id: JSON.stringify([
            source.id,
            source.object,
            output.recipient,
            command.action,
          ]),
          reference: source.id + ' · ' + output.recipient,
        },
        effect: command.action === 'forward' ? 'forwardDraft' : 'replyDraft',
      };
    }
  }
}

// The readback is a test fixture. It carries no authority over a provider or
// permission to apply the proposed effect. No mutation or connector is called.
function readSyntheticTarget(
  plan: Omit<ActionPreviewResult, 'readback'>,
  scenario: ActionPreviewInput['readback'],
) {
  const fixture = new Map<string, typeof plan>();
  const key = plan.target.reference;
  if (scenario !== 'missing') {
    const sample = structuredClone(plan);
    if (scenario === 'changedSource') sample.source.revision += '-replaced';
    if (scenario === 'wrongTarget') sample.target.id += '-foreign';
    fixture.set(key, sample);
  }
  return fixture.get(key);
}

export function previewAction(
  d: Definition,
  event: Event,
  command: ActionPreviewInput,
  tables: OfficeTable[],
) {
  const facts = event.triggerFacts;
  const source = facts && sourceReference(facts);
  if (!facts || !source)
    return {
      reason: 'Eindeutige Quellkennung, Objekt und Revision der Probe fehlen.',
    };
  if (!d.goals.includes(actionGoals[command.action]))
    return {
      reason: 'Die gespeicherte Fassung erlaubt diese Aktionsart nicht.',
    };
  if (command.targetAccess !== 'allowed')
    return { reason: 'Zugriff auf das synthetische Ziel verweigert.' };
  const target = targetFor(d, event, facts, source, command, tables);
  if (typeof target === 'string') return { reason: target };
  const plan = {
    ...target,
    scope: 'synthetic' as const,
    action: command.action,
    flowRevision: event.revision,
    source,
  };
  const observed = readSyntheticTarget(plan, command.readback);
  const readback: ActionPreviewResult['readback'] = !observed
    ? 'missing'
    : observed.source.id !== source.id ||
        observed.source.object !== source.object ||
        observed.source.revision !== source.revision
      ? 'changedSource'
      : observed.target.adapter !== plan.target.adapter ||
          observed.target.id !== plan.target.id ||
          observed.target.reference !== plan.target.reference ||
          observed.effect !== plan.effect ||
          observed.action !== plan.action ||
          observed.flowRevision !== plan.flowRevision
        ? 'wrongTarget'
        : 'verified';
  return { preview: { ...plan, readback } };
}
