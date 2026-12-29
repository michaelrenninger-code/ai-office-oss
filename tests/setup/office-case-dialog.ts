import type { startEditorTestApp } from '../playwright/office-editor-lifecycle-api.js';
import { randomUUID } from 'node:crypto';
import { samplePdf } from '../logic/office-beleg-fixtures.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { inspectEml, checksum } from '../../server/providers/crm/mail-eml.js';

type App = Awaited<ReturnType<typeof startEditorTestApp>>;
export async function casePlanFixture(
  app: App,
  personId: string,
  local = false,
) {
  const scope = 'a'.repeat(64);
  await app.database
    .query()
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'case-test',
      label: 'Verein',
      ownerId: personId,
      programIndustries: '[]',
    })
    .execute();

  const goal = local
    ? 'Erstelle für mich ein privates Arbeitsprofil namens Privat. Lege nur den Bereich Vorgang mit zwei getrennten Datumsfeldern in dieser Reihenfolge an: Rechnungsfrist und Termin. Ich will Rechnung und Mahnung je Vorgang verfolgen. Keine weiteren Bereiche, Felder oder Datenquellen.'
    : 'Für meine privaten Rechnungen und Mahnungen brauche ich je Vorgang die belegten Fristen.';
  const command = {
    action: 'developProfile',
    goal,
    scope,
    operationId: randomUUID(),
  };
  const plan = {
    name: 'Privat',
    labels: [
      {
        key: 'case',
        name: 'Vorgang',
        kind: 'area',
        related: ['bill', 'notice'],
      },
      { key: 'bill', name: 'Rechnungsfrist', kind: 'field', type: 'Datum' },
      { key: 'notice', name: 'Termin', kind: 'field', type: 'Datum' },
    ],
  };
  const proposal = {
    question: 'Welche Termine getrennt führen?',
    reason: 'Eine Mahnung kann eine eigene Frist enthalten.',
    recommended: 1,
    choices: [
      {
        label: 'Nur Rechnung',
        consequence: 'Kein zweiter Termin',
        plan: {
          ...plan,
          labels: [{ ...plan.labels[0], related: ['bill'] }, plan.labels[1]],
        },
      },
      { label: 'Beide', consequence: 'Zwei Fristen je Vorgang', plan },
    ],
  };

  {
    const profileId = 'new-profile';
    const modelId = local ? 'local/qwen3-8b-test' : 'local/test';

    const identity = {
      personId,
      mandateId: scope,
      profileId,
      runId: 'profile:' + scope,
      operationId: command.operationId,
    };
    const write = (id: string, value: unknown) =>
      app.database
        .query()
        .insertInto('crmSettings')
        .values({
          id,
          value: JSON.stringify(value),
          updatedAt: new Date().toISOString(),
        })
        .execute();
    const grant = {
      enabled: true,
      personId,
      profileId,
      mandateId: identity.mandateId,
      price: { version: 'v1', modelId, input: '1', output: '1', tools: '0' },
      limits: {
        day: '900000',
        mandate: '900000',
        profile: '900000',
        person: '900000',
        run: '900000',
      },
      maximum: { input: 40000, output: 1800 },
      timeoutMs: 120000,
    };
    await write(officeModelPolicyId('editor'), {
      version: 1,
      primary: modelId,
      fallbacks: [],
      regions: ['test'],
      grants: [
        {
          key: modelId,
          provider: 'local',
          region: 'test',
          contexts: ['manual'],
          dataTypes: ['crm', 'text'],
          tools: [],
        },
      ],
    });

    await write(modelAuthorizationId(identity, 'profile-plan'), grant);
  }

  return { goal, command, proposal };
}

export const caseTitles = ['Rechnung', 'Mahnung'] as const;
export async function seedCaseCopy(
  app: App,
  personId: string,
  profileId: string,
  i: number,
  date: Date,
  variant?: { bytes: Buffer; subject: string; forwarded?: boolean },
) {
  const db = app.database.query();
  const title = caseTitles[i];
  const bytes =
    variant?.bytes ?? samplePdf(i ? 'Frist: 09.02.2027' : 'Frist: 02.02.2027');
  const raw = Buffer.from(
    [
      'From: a@example.invalid',
      'To: b@example.invalid',
      'Date: ' + date.toUTCString(),
      'Subject: ' + (variant?.subject ?? title + ' R-5'),
      'Message-ID: <' + (variant ? randomUUID() : i) + '@example.invalid>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary=test',
      '',
      '--test',
      'Content-Type: ' +
        (i || variant?.forwarded ? 'text/html' : 'text/plain') +
        '; charset=utf-8',
      '',
      variant?.forwarded
        ? '<p>Weitergeleitet</p><img src="cid:bild">'
        : i
          ? '<p>Bitte prüfen</p>'
          : 'Für März',
      '--test',
      'Content-Type: application/pdf',
      'Content-Disposition: attachment; filename="' + title + '.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      bytes.toString('base64'),
      ...(variant?.forwarded
        ? [
            '--test',
            'Content-Type: image/png',
            'Content-ID: <bild>',
            'Content-Disposition: inline; filename="bild.png"',
            'Content-Transfer-Encoding: base64',
            '',
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          ]
        : []),
      '--test--',
      '',
    ].join('\r\n'),
  );
  const { metadata, text: body } = await inspectEml(raw);
  const [part] = metadata.parts;
  if (part.hash !== checksum(bytes)) throw Error('Unexpected EML attachment');
  const id = randomUUID(),
    historyId = randomUUID();

  // Seed an existing profile copy. No mailbox, import or synchronization runs.
  await db
    .insertInto('officeProfileHistory')
    .values({
      id: historyId,
      ownerId: personId,
      sourceId: randomUUID(),
      profileId,
      sourceOperation: randomUUID(),
      target: checksum(raw),
      mode: 'copy',
      createdAt: new Date().toISOString(),
      snapshot: JSON.stringify({
        subject: metadata.subject,
        address: metadata.from,
        received: metadata.date,
        body,
      }),
    })
    .execute();
  await db
    .insertInto('officeProfileAttachments')
    .values({
      id,
      historyId,
      source: checksum(raw),
      version: part.hash,
      name: part.filename!,
      size: part.bytes,
      payload: JSON.stringify({
        base64: bytes.toString('base64'),
        sha256: part.hash,
      }),
    })
    .execute();

  return { id, part, metadata };
}
