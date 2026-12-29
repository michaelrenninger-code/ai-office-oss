import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import {
  planMailFiling,
  type FilingMail,
  type FilingTrial,
} from './office-b-mail-filing.js';
import { readOrderDocumentText } from './office-b-order-document.js';
import {
  prepareOfficeTarget,
  type OfficeTargetAdapter,
  type OfficeTargetInput,
  type OfficeTargetPlan,
} from './office-b-targets.js';
import type { ReviewedArchiveProvider } from './office-beleg-adapter.js';

type FilingSnapshot = { trial: FilingTrial; events: readonly FilingMail[] };
// The isolated server loader resolves the saved revision, exact synthetic event,
// current grants and folder bindings. A request body cannot supply this loader.
type LoadFiling = (run: OfficeRun) => Promise<FilingSnapshot | undefined>;

async function invoiceMonth(file: FilingMail['file']) {
  const result = await readOrderDocumentText(file.name, file.bytes);
  if (result.status !== 'ready' || result.format !== 'pdf' || result.truncated)
    return;

  // Allow the two fields to occur on separate text pages. Every labeled
  // occurrence is checked so a later conflicting or malformed value is fatal.
  const label = /\b(Rechnung|Belegdatum)\s*:/giu;
  const values = { Rechnung: new Set<string>(), Belegdatum: new Set<string>() };
  for (const page of result.pages) {
    for (const match of page.matchAll(label)) {
      const field =
        match[1].toLowerCase() === 'rechnung' ? 'Rechnung' : 'Belegdatum';
      const value = page.slice(match.index + match[0].length).trimStart();
      const parsed =
        field === 'Rechnung'
          ? /^([A-Z0-9-]{1,40})(?=\s|$)/u.exec(value)
          : /^(\d{2})\.(\d{2})\.(\d{4})(?=\s|$)/u.exec(value);
      if (!parsed) return;
      if (field === 'Rechnung') values.Rechnung.add(parsed[1]);
      else {
        const [, day, month, year] = parsed;
        const date = year + '-' + month + '-' + day;
        if (!z.iso.date().safeParse(date).success) return;
        values.Belegdatum.add(date);
      }
    }
  }
  if (
    values.Rechnung.size !== 1 ||
    !values.Rechnung.has(file.orderId) ||
    values.Belegdatum.size !== 1
  )
    return;
  return [...values.Belegdatum][0].slice(0, 7).replace('-', '/');
}

export async function isolatedInvoiceFiling(
  input: OfficeRun,
  loadCurrent: LoadFiling,
  archive: ReviewedArchiveProvider,
) {
  const parsed = officeRun.safeParse(input).data;
  if (
    !parsed ||
    parsed.binding.kind !== 'automation' ||
    parsed.event.source !== 'mail' ||
    parsed.effect.actionId !== 'archive'
  )
    return;
  const run = parsed;
  const { binding, event, effect } = run;
  let extracted: { original: string; month: string } | undefined;
  async function documentMonth(file: FilingMail['file']) {
    // planMailFiling verifies the digest against the current bytes before use.
    const original = JSON.stringify([file.name, file.digest, file.orderId]);
    if (extracted?.original === original) return extracted.month;
    const month = await invoiceMonth(file);
    if (month) extracted = { original, month };
    return month;
  }
  async function resolve() {
    const snapshot = await loadCurrent(structuredClone(run));
    if (!snapshot) return;
    const { trial, events } = snapshot;
    const { scope } = trial;
    if (
      scope.tenantId !== binding.mandateId ||
      scope.profileId !== binding.profileId ||
      scope.userId !== binding.actorId
    )
      return;
    const candidates = events
      .filter(
        (mail) =>
          mail.accountId === event.accountId && mail.eventId === event.eventId,
      )
      .map((mail) => ({
        ...mail,
        file: { ...mail.file, bytes: Buffer.from(mail.file.bytes) },
      }));
    const [filing] = await planMailFiling(trial, candidates, documentMonth);
    if (
      !filing ||
      filing.folder.id !== effect.targetId ||
      filing.folder.archiveProviderId !== archive.id ||
      !(await archive.resolveWithinRoot(scope, trial.rootId, filing.folder.id))
    )
      return;
    const { file } = filing.event;
    const sourceVersion = createHash('sha256')
      .update(JSON.stringify([file.id, file.version, file.digest]))
      .digest('hex');
    const basis = {
      kind: 'attachment',
      referenceId: createHash('sha256')
        .update(
          JSON.stringify([
            scope.tenantId,
            scope.profileId,
            scope.userId,
            scope.relationshipId,
            trial.rootId,
            filing.archiveKey,
            filing.target,
            archive.id,
            event.accountId,
            event.eventId,
          ]),
        )
        .digest('hex'),
    };
    const request = {
      run,
      sourceVersion,
      targetVersion: binding.dependencyId,
      basis,
      action: {
        kind: 'archive',
        attachmentId: file.id,
        attachmentVersion: file.version,
        fileName: filing.target.name,
        recipe: {
          folder: filing.target.folder,
          pattern: '{datei}',
          zone: 'UTC',
          dateSource: 'Eingang',
          conflict: 'Zur Prüfung vorlegen',
          access: ['Anhang', 'Ziel schreiben'],
          storage: archive.id,
          drive: trial.rootId,
        },
        existingNames: [],
      },
    } satisfies OfficeTargetInput;
    const prepared = prepareOfficeTarget(request);
    if (prepared.status === 'ready')
      return {
        filing,
        scope,
        rootId: trial.rootId,
        request,
        plan: prepared.plan,
      };
  }
  const initial = await resolve();
  if (!initial) return;
  type Resolved = typeof initial;
  const initialPlan = initial.plan;

  async function current(
    plan: OfficeTargetPlan,
  ): Promise<Resolved | undefined> {
    if (!isDeepStrictEqual(initialPlan, plan)) return;
    const fresh = await resolve();
    if (fresh && isDeepStrictEqual(fresh.plan, plan)) return fresh;
  }
  const args = ({ filing, scope, rootId }: Resolved) =>
    [scope, rootId, filing.folder.id, filing.archiveKey] as const;
  const target: OfficeTargetAdapter = {
    scope: 'synthetic',
    // The local archive serializes writes and checking of the protected key.
    // It persists both the original and the key without an expiry.
    deduplication: 'atomicPersistent',
    async check(plan) {
      const bound = await current(plan);
      return bound
        ? {
            status: 'ready',
            sourceVersion: bound.plan.sourceVersion,
            targetVersion: bound.plan.targetVersion,
            basis: bound.plan.basis,
            // The archive enforces its own name/digest constraints atomically.
            existingNames: [],
          }
        : { status: 'blocked' };
    },
    async read(plan) {
      const bound = await current(plan);
      if (!bound) return { status: 'unknown' };
      const result = await archive.lookup(...args(bound));
      if (result.status === 'missing')
        return { status: 'notAccepted', final: true };
      if (
        result.status !== 'found' ||
        result.child.name !== bound.filing.target.name ||
        result.child.digest !== bound.filing.event.file.digest
      )
        return { status: 'unknown' };
      return {
        status: 'accepted',
        receipt: {
          effectKey: plan.effectKey,
          mandateId: binding.mandateId,
          targetId: effect.targetId,
          targetVersion: bound.plan.targetVersion,
          resultId: result.child.id,
          resultVersion: result.child.digest,
          observed: bound.plan.expected,
        },
      };
    },
    async submit(plan) {
      const bound = await current(plan);
      if (!bound) throw new Error('Invoice filing binding changed');
      await archive.createIfAbsent(
        ...args(bound),
        bound.filing.target.name,
        bound.filing.event.file.bytes,
      );
    },
  };
  return { request: initial.request, plan: initial.plan, target };
}
