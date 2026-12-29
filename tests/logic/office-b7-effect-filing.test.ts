import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import {
  outputDefaults,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { openLocalReviewedArchive } from '../../server/providers/crm/office-archive-provider.js';
import type {
  FilingMail,
  FilingTrial,
} from '../../server/providers/crm/office-b-mail-filing.js';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import { applyOfficeTarget } from '../../server/providers/crm/office-b-targets.js';
import { isolatedInvoiceFiling } from '../../server/providers/crm/office-b7-effect-filing.js';
import { fixture } from './helpers/office-b-fixture.js';
import { samplePdf } from './office-beleg-fixtures.js';

const content = (bytes: Buffer) => ({
  bytes,
  digest: createHash('sha256').update(bytes).digest('hex'),
});

async function invoiceFixture() {
  const f = await fixture();
  const directory = await mkdtemp(
    join(await realpath(tmpdir()), 'office-b7-archive-'),
  );
  let store = openLocalReviewedArchive(directory);
  const scope = {
    tenantId: f.run.binding.mandateId,
    profileId: f.run.binding.profileId,
    userId: f.run.binding.actorId,
    relationshipId: randomUUID(),
  };
  const rootId = randomUUID();
  const folder = {
    ...scope,
    id: randomUUID(),
    rootId,
    path: 'Einkauf/2030/12',
    kind: 'invoice' as const,
    writable: true,
    archiveProviderId: store.provider.id,
    existing: [] as string[],
  };
  store.grantFolder(scope, rootId, folder.id, Date.now() + 120_000);
  f.run.effect = {
    caseId: f.run.event.eventId,
    actionId: 'archive',
    targetId: folder.id,
    occurrenceId: 'original',
  };
  f.grant.run = structuredClone(f.run);
  const trigger = 'E-Mail eingegangen';
  const trial: FilingTrial = {
    mode: 'synthetic',
    scope,
    definition: {
      kind: 'automation',
      name: 'Rechnungen',
      profileId: scope.profileId,
      profileName: 'Atelier',
      documentSkill: 'invoice',
      instructions: 'Rechnung nach Belegdatum ablegen',
      start: 'event',
      event: trigger,
      sourceSettings: {
        ...sourceDefaults,
        secondary: false,
        parts: ['Anhänge'],
        conditions: ['Profil passt', 'Anhang vorhanden'],
        trigger: {
          event: trigger,
          tenantId: scope.tenantId,
          owner: scope.userId,
          sourceId: f.run.event.accountId,
        },
      },
      outputSettings: { ...outputDefaults, folder: 'Einkauf' },
      goals: ['O3'],
      mapping: [],
    },
    rights: {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Anhänge, Datei ablegen',
    },
    sender: 'rechnung@glas.test',
    subject: 'Rechnung',
    rootId,
    folders: [folder],
  };
  const mail: FilingMail = {
    accountId: f.run.event.accountId,
    eventId: f.run.event.eventId,
    direction: 'in',
    sender: trial.sender,
    subject: trial.subject,
    receivedAt: '2031-02-20T12:00:00Z',
    file: {
      ...scope,
      kind: 'invoice',
      orderId: 'R944',
      readable: true,
      id: randomUUID(),
      name: 'R944.pdf',
      mime: 'application/pdf',
      version: '1',
      original: true,
      ...content(samplePdf('Rechnung: R944', ['Belegdatum: 31.12.2030'])),
    },
  };
  return {
    ...f,
    trial,
    mail,
    folder,
    provider: () => store.provider,
    grantFolder: () =>
      store.grantFolder(scope, rootId, folder.id, Date.now() + 120_000),
    revokeFolder: () => store.revokeFolder(scope, rootId, folder.id),
    plan: (events = [mail], run = f.run) =>
      isolatedInvoiceFiling(
        run,
        async () => ({ trial, events }),
        store.provider,
      ),
    files() {
      using db = new DatabaseSync(join(directory, 'archive.sqlite'), {
        readOnly: true,
      });
      return db
        .prepare('select id, name, bytes from files order by name')
        .all();
    },
    async restart() {
      store.close();
      store = openLocalReviewedArchive(directory);
      await f.restart();
    },
    async [Symbol.asyncDispose]() {
      store.close();
      await f[Symbol.asyncDispose]();
    },
  };
}

it('B7-A / V3a,c,d files the unchanged multipage original once and recovers a lost reply from the reopened archive', async () => {
  await using f = await invoiceFixture();
  const filing = await f.plan([f.mail, { ...f.mail }]);
  if (!filing) throw new Error('Missing reviewed filing');
  expect(filing.plan.expected).toMatchObject({
    effect: 'fileCopy',
    path: 'Einkauf/2030/12/R944.pdf',
  });
  const api = f.step();
  await expect(
    api.deliver(filing.request, filing.target),
  ).rejects.toMatchObject({ status: 403 });
  expect(f.files()).toHaveLength(0);
  f.grant.approvedRequestId = officeRequestId(filing.plan);

  const provider = f.provider();
  const create = provider.createIfAbsent.bind(provider);
  const lookup = provider.lookup.bind(provider);
  let interrupted = false;
  const submit = vi
    .spyOn(provider, 'createIfAbsent')
    .mockImplementation(async (...args) => {
      await create(...args);
      interrupted = true;
      throw new Error('Isolated response lost after commit');
    });
  vi.spyOn(provider, 'lookup').mockImplementation(async (...args) =>
    interrupted ? { status: 'unknown' } : lookup(...args),
  );

  const runs = await Promise.all([
    api.deliver(filing.request, filing.target),
    f.step().deliver(filing.request, filing.target),
  ]);
  expect(runs).toContainEqual({
    status: 'uncertain',
    receipt: undefined,
    attempt: 1,
  });
  expect(await api.recover(filing.request, filing.target)).toBe('uncertain');
  expect(submit).toHaveBeenCalledTimes(1);

  const [record] = f.files();
  expect(record.name).toBe('R944.pdf');
  expect(Buffer.from(record.bytes as Uint8Array)).toEqual(f.mail.file.bytes);

  await f.restart();
  const reopened = await f.plan();
  if (!reopened) throw new Error('Archive binding changed after reopening');
  f.grant.approved = false;
  await expect(
    f.step().recover(reopened.request, reopened.target),
  ).rejects.toMatchObject({ status: 403 });
  f.grant.approved = true;
  expect(await f.step().recover(reopened.request, reopened.target)).toBe(
    'completed',
  );
  expect(await f.step().inspect()).toEqual({
    status: 'completed',
    receipt: record.id,
    attempt: 1,
  });
  const secondRun = { ...f.run, runId: randomUUID() };
  const replay = await f.plan([f.mail], secondRun);
  if (!replay) throw new Error('Replay lost the archive binding');
  expect(
    await applyOfficeTarget(replay.plan, replay.target, async () => true),
  ).toMatchObject({ status: 'accepted', receipt: { resultId: record.id } });
  f.run.binding.revision++;
  f.grant.run = structuredClone(f.run);
  Object.assign(f.mail.file, {
    version: '2',
    name: 'R944-Korrektur.pdf',
    ...content(
      samplePdf('Rechnung: R944', ['Belegdatum: 31.12.2030', 'Korrektur']),
    ),
  });
  const corrected = await f.plan();
  if (!corrected) throw new Error('Missing revised filing');
  f.grant.approvedRequestId = officeRequestId(corrected.plan);
  await expect(
    f.step().deliver(corrected.request, corrected.target),
  ).rejects.toMatchObject({ status: 409 });
  expect(f.files()).toHaveLength(1);
});

it('B7-A / V3b only retries a confirmed absence under the same request and a current target grant', async () => {
  await using f = await invoiceFixture();
  const filing = await f.plan();
  if (!filing) throw new Error('Missing reviewed filing');
  f.grant.approvedRequestId = officeRequestId(filing.plan);
  const submit = vi
    .spyOn(f.provider(), 'createIfAbsent')
    .mockRejectedValueOnce(new Error('Stopped before archive transaction'));
  expect(await f.step().deliver(filing.request, filing.target)).toMatchObject({
    status: 'uncertain',
  });
  expect(f.files()).toHaveLength(0);
  f.revokeFolder();
  expect(await f.step().recover(filing.request, filing.target)).toBe(
    'uncertain',
  );
  expect(submit).toHaveBeenCalledTimes(1);
  f.grantFolder();
  expect(await f.step().recover(filing.request, filing.target)).toBe('retry');
  f.advance(1001);
  expect(await f.step().deliver(filing.request, filing.target)).toMatchObject({
    status: 'completed',
    attempt: 2,
  });
  expect(submit).toHaveBeenCalledTimes(2);
  expect(f.files()).toHaveLength(1);
});

it('B7-A refuses ambiguous or foreign originals and invalidates a reviewed request after source or grant changes', async () => {
  await using f = await invoiceFixture();
  const file = f.mail.file;
  for (const invalid of [
    samplePdf('Rechnung: R944', [
      'Belegdatum: 31.12.2030',
      'Belegdatum: 01.01.2031',
    ]),
    samplePdf('Rechnung: R944', ['Belegdatum:', '31.12.2030']),
    samplePdf('Rechnung: R945', ['Belegdatum: 31.12.2030']),
    samplePdf('Rechnung: R944', ['Belegdatum: 30.02.2030']),
  ]) {
    expect(
      await f.plan([{ ...f.mail, file: { ...file, ...content(invalid) } }]),
    ).toBeUndefined();
  }
  expect(
    await f.plan([{ ...f.mail, file: { ...file, tenantId: 'foreign' } }]),
  ).toBeUndefined();
  expect(
    await f.plan([f.mail, { ...f.mail, file: { ...file, version: '2' } }]),
  ).toBeUndefined();
  const filing = await f.plan();
  if (!filing) throw new Error('Missing reviewed filing');
  file.version = '2';
  expect(
    await applyOfficeTarget(filing.plan, filing.target, async () => true),
  ).toMatchObject({ status: 'uncertain' });
  file.version = '1';
  f.trial.rights = {
    'Rolle der Testperson': 'Leser',
    'Aktionen je Profil': 'Anhänge',
  };
  expect(
    await applyOfficeTarget(filing.plan, filing.target, async () => true),
  ).toMatchObject({ status: 'uncertain' });
  expect(f.files()).toHaveLength(0);
});
