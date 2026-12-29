import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { planFiles } from './office-beleg-adapter.js';
import { readOrderDocumentText } from './office-b-order-document.js';
import { allowedAttachment } from './office-editor-filter.js';
import { archivePath, chooseName, safePart } from './office-file-rule.js';
import { flowDefinition } from './office-flows.js';
import { permittedPreview } from './office-grants.js';
import { excluded } from './office-source.js';
import { simulateSteps } from './office-steps.js';
import { checkTrigger } from './office-trigger.js';

type Scope = Parameters<typeof planFiles>[0];
type Folder = Parameters<typeof planFiles>[3][number] & {
  path: string;
  existing: string[];
};
type Original = Parameters<typeof planFiles>[2][number] & {
  name: string;
  mime: string;
  original: boolean;
  bytes: Buffer;
};

export type FilingMail = {
  eventId: string;
  accountId: string;
  direction: 'in' | 'out';
  sender: string;
  subject: string;
  receivedAt: string;
  file: Original;
};

// Only authorized synthetic projections enter this service. A proposal is not
// a receipt. In particular there is no provider, write callback or mail client.
export type FilingTrial = {
  mode: 'synthetic';
  scope: Scope;
  definition: unknown;
  rights: unknown;
  sender: string;
  subject: string;
  rootId: string;
  folders: Folder[];
};

async function invoiceMonth(file: Original) {
  const result = await readOrderDocumentText(file.name, file.bytes);
  if (
    result.status !== 'ready' ||
    result.format !== 'pdf' ||
    result.truncated ||
    result.pages.length !== 1
  )
    return;
  // Bound test form only. A receipt timestamp never substitutes for the date.
  const match =
    /^Rechnung: ([A-Z0-9-]{1,40})\s+Belegdatum: (\d{2})\.(\d{2})\.(\d{4})$/u.exec(
      result.pages[0].trim(),
    );
  if (!match || match[1] !== file.orderId) return;
  const [, , day, month, year] = match;
  if (z.iso.date().safeParse(year + '-' + month + '-' + day).success)
    return year + '/' + month;
}

export async function planMailFiling(
  trial: FilingTrial,
  events: readonly FilingMail[],
  documentMonth: (file: Original) => Promise<string | undefined>,
) {
  const plans: {
    event: FilingMail;
    folder: Folder;
    target: { folder: string; name: string };
    archiveKey: string;
  }[] = [];
  const { scope, rootId, folders } = trial;
  const d = flowDefinition.safeParse(trial.definition).data;
  const source = d?.sourceSettings;
  const trigger = source?.trigger;
  const output = d?.outputSettings;
  if (
    trial.mode !== 'synthetic' ||
    !d ||
    d.kind !== 'automation' ||
    d.documentSkill !== 'invoice' ||
    d.profileId !== scope.profileId ||
    d.start !== 'event' ||
    d.event !== 'E-Mail eingegangen' ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O3' ||
    d.recipe ||
    d.ruleIds?.length ||
    (d.steps && simulateSteps(d.steps)) ||
    !permittedPreview(d, trial.rights) ||
    trigger?.event !== d.event ||
    trigger.tenantId !== scope.tenantId ||
    trigger.owner !== scope.userId ||
    source?.origin !== 'E-Mail' ||
    !source.parts.includes('Anhänge') ||
    output?.file !== 'Original' ||
    !safePart(output.folder) ||
    !z.email().safeParse(trial.sender).success ||
    !trial.subject.trim()
  )
    return plans;

  // Deduplicate within this batch only. Conflicting copies of an event cannot
  // be resolved by arrival order, even when just one copy would pass the rule.
  const unique = new Map<string, FilingMail | null>();
  for (const event of events) {
    const { file, eventId, accountId, direction } = event;
    if (
      !eventId.trim() ||
      eventId.trim() !== eventId ||
      file.profileId !== scope.profileId ||
      file.relationshipId !== scope.relationshipId ||
      !checkTrigger(trigger, source, {
        kind: 'mail',
        direction,
        sourceId: accountId,
        tenantId: file.tenantId,
        owner: file.userId,
        messageId: eventId,
        version: file.version,
      }).match
    )
      continue;
    const prior = unique.get(eventId);
    unique.set(
      eventId,
      prior === undefined || isDeepStrictEqual(prior, event) ? event : null,
    );
  }
  const rule = {
    types: ['PDF'],
    mimeA: 'application/pdf',
    pattern: '{datei}',
    access: ['Anhang', 'Ziel schreiben'],
    conflict: 'Zur Prüfung vorlegen',
  };
  for (const event of unique.values()) {
    if (
      !event ||
      event.sender !== trial.sender ||
      event.subject !== trial.subject
    )
      continue;
    const { file } = event;
    if (
      !file.readable ||
      !file.original ||
      file.kind !== 'invoice' ||
      !file.id ||
      !file.version ||
      file.mime !== rule.mimeA ||
      !safePart(file.name) ||
      !allowedAttachment(rule, file.name, '') ||
      file.bytes.length > 512000 ||
      createHash('sha256').update(file.bytes).digest('hex') !== file.digest
    )
      continue;
    const receipt = z.iso
      .datetime({ offset: true })
      .safeParse(event.receivedAt);
    if (!receipt.success) continue;
    const instant = new Date(receipt.data);
    if (
      excluded(
        source,
        d.event,
        {
          source: event.subject,
          eventFacts: {
            receivedAt: event.receivedAt,
            sender: event.sender,
            attachment: true,
            fileName: file.name,
            before: '',
            after: '',
            time: instant.toISOString().slice(11, 16),
            weekday: instant.getUTCDay() || 7,
          },
        },
        true,
      )
    )
      continue;
    const month = await documentMonth(file);
    if (!month) continue;
    const target = archivePath(
      { ...rule, folder: output.folder + '/' + month },
      file.name,
      '',
      { receivedAt: event.receivedAt },
    );
    if (!target || target.name !== file.name) continue;
    const candidates = folders.filter((f) => f.path === target.folder);
    const [plan] = planFiles(scope, rootId, [file], candidates);
    if (plan?.status !== 'ready') continue;
    const matching = candidates.filter((f) => f.id === plan.folderId);
    if (matching.length !== 1) continue;
    const [folder] = matching;
    if (folder) plans.push({ event, folder, target, archiveKey: plan.key });
  }
  return plans;
}

export async function previewMailFiling(
  trial: FilingTrial,
  events: readonly FilingMail[],
) {
  const vorschlaege = (await planMailFiling(trial, events, invoiceMonth))
    .filter(
      ({ target, folder }) =>
        chooseName(target.name, folder.existing, 'Zur Prüfung vorlegen')
          .status === 'ready',
    )
    .map(({ event, target }) => ({
      ereignis: event.eventId,
      ordner: target.folder,
      datei: target.name,
    }));
  return { vorschlaege, versand: false as const };
}
