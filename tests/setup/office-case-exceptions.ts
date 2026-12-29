import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { inspectEml, checksum } from '../../server/providers/crm/mail-eml.js';
import { inspectMailbox } from '../../server/providers/crm/mail-review.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { caseColumns } from '../../client/pages/settings/office-case-mapping.js';
import type { Table } from '../../client/pages/settings/use-office-profile.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
import { samplePdf } from '../logic/office-beleg-fixtures.js';
import {
  editorSession,
  mutate,
  type startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

export const own = 'privat@example.test',
  mixed = 'shop@example.test',
  correspondent = 'kontakt@example.test';
const day = '2026-03-11';
const date = day + 'T12:00:00Z';
function eml(
  id: string,
  from: string,
  to: string,
  subject: string,
  attachment?: { name: string; type: string; bytes: Buffer },
) {
  const text = [
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Rückfrage für März',
  ];
  return Buffer.from(
    [
      'From: ' + from,
      'To: ' + to,
      'Date: ' + new Date(date).toUTCString(),
      'Message-ID: <' + id + '@example.test>',
      'Subject: ' + subject,
      'MIME-Version: 1.0',
      ...(attachment
        ? [
            'Content-Type: multipart/mixed; boundary=part',
            '',
            '--part',
            'Content-Type: multipart/alternative; boundary=alt',
            '',
            '--alt',
            ...text,
            '--alt',
            'Content-Type: text/html; charset=utf-8',
            '',
            '<p>Rückfrage für März</p><img src="cid:pic"><img src="https://invalid.example.test/blocked">',
            '--alt--',
            '--part',
            'Content-Type: ' + attachment.type,
            'Content-Disposition: attachment; filename="' +
              attachment.name +
              '"',
            'Content-Transfer-Encoding: base64',
            '',
            attachment.bytes.toString('base64'),
            '--part',
            'Content-Type: image/png',
            'Content-Disposition: inline; filename="pic.png"',
            'Content-ID: <pic>',
            'Content-Transfer-Encoding: base64',
            '',
            'AQID',
            '--part--',
            '',
          ]
        : text),
    ].join('\r\n'),
  );
}

export async function exceptionFixture(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
) {
  const session = await editorSession(app);
  const ownerId = session.user.id;
  const scope = 'c'.repeat(64);
  const db = app.database.query();
  await db
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      ownerId,
      slug: 'p05-exceptions',
      label: 'Synthetische Sonderfälle',
      programIndustries: '[]',
    })
    .execute();
  const desk = '/workspace/profileDesk',
    native = '/systemSettings/officeProfile';
  async function post(input: unknown, path = desk) {
    const res = await mutate(session, path, input);
    const result = await res.json();
    assert.equal(res.status, 200, JSON.stringify(result));
    return result.data;
  }
  // Start after the separately tested planner. No gateway or model grant.
  const preview = await post({
    action: 'reviewProfilePlan',
    scope,
    proposal: {
      name: 'Prüfakte',
      labels: [{ key: 'cases', kind: 'area', name: 'Belege' }],
    },
  });
  const { profile, review } = preview.choices[0];
  const draft = await post({ action: 'save', profile, review });
  const active = await post({
    action: 'save',
    profile: { ...draft, draft: false },
  });
  const profileId: string = active.id;
  await app.application.container
    .resolve(userPreferencesServiceToken)
    .set(ownerId, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern, Anhänge',
    });
  const files = [
    {
      name: 'Rechnung',
      subject: 'R-8',
      field: 'Zahlungsfrist',
      value: '2027-01-11',
      bytes: samplePdf('Frist: 11.01.2027'),
    },
    {
      name: 'Mahnung',
      subject: 'R-8',
      field: 'Zahlungsfrist',
      value: '2027-01-16',
      bytes: samplePdf('Frist: 16.01.2027'),
    },
    {
      name: 'Entwurf',
      subject: 'R-80',
      field: 'Antwortfrist',
      value: '2027-01-11',
      bytes: samplePdf('Frist: 11.01.2027', ['Frist: 16.01.2027']),
    },
    {
      name: 'Vertraulich',
      subject: 'R-80',
      field: 'Antragsfrist',
      value: '2027-01-16',
      bytes: readFileSync(
        new URL(
          '../fixtures/office-beleg-extract-user-protected.pdf',
          import.meta.url,
        ),
      ),
    },
    {
      name: 'Scan',
      subject: 'R-80',
      field: 'Scanfrist',
      value: '2027-01-11',
      bytes: samplePdf('Frist: 11.01.2027', [], 0, true),
    },
  ];
  const messages = files.map((f, i) =>
    eml(
      'file' + i,
      i < 2 ? mixed : 'amt@example.test',
      own,
      f.name + ' ' + f.subject,
      { name: f.name + '.pdf', type: 'application/pdf', bytes: f.bytes },
    ),
  );
  const forward = eml('forward', correspondent, own, 'WG: Newsletter Rabatt', {
    name: 'Original.eml',
    type: 'message/rfc822',
    bytes: messages[0],
  });
  const raw = [
    ...messages,
    eml('ad1', mixed, own, 'Newsletter Rabatt Januar'),
    eml('ad2', mixed, own, 'Newsletter Rabatt Februar'),
    eml('offer1', correspondent, own, 'Newsletter Rabatt Januar'),
    eml('offer2', correspondent, own, 'Newsletter Rabatt Februar'),
    forward,
    eml('sent', own, correspondent, 'AW: Newsletter Rabatt'),
  ];
  const parsed = await Promise.all(raw.map((bytes) => inspectEml(bytes)));
  assert.ok(parsed[0].metadata.hasHtml);
  const inline = parsed[0].metadata.parts[1];
  assert.equal(inline.disposition, 'inline');
  assert.match(inline.cid ?? '', /pic/);
  assert.equal(inline.hash, checksum(Buffer.from([1, 2, 3])));
  assert.match(parsed[0].text, /Rückfrage für März/);
  assert.doesNotMatch(parsed[0].text, /blocked/);
  const enclosed = parsed[raw.indexOf(forward)].metadata.parts[0];
  assert.equal(enclosed.hash, checksum(messages[0]));
  assert.deepEqual(enclosed.enclosed, parsed[0].metadata);
  assert.equal(parsed[3].metadata.parts[0].review, 'encrypted');
  const tables: Table[] = [];
  for (const [i, f] of files.entries()) {
    const { metadata, text } = parsed[i];
    const part = metadata.parts[0];
    assert.equal(part.hash, checksum(f.bytes));
    const historyId = randomUUID(),
      id = randomUUID(),
      target = checksum(raw[i]);
    // Existing synthetic copies only. Never import, extract mail remotely or unlock a PDF.
    await db
      .insertInto('officeProfileHistory')
      .values({
        id: historyId,
        ownerId,
        profileId,
        sourceId: randomUUID(),
        sourceOperation: randomUUID(),
        target,
        mode: 'copy',
        createdAt: date,
        snapshot: JSON.stringify({
          subject: metadata.subject,
          address: metadata.from,
          received: metadata.date,
          body: text,
        }),
      })
      .execute();
    await db
      .insertInto('officeProfileAttachments')
      .values({
        id,
        historyId,
        source: target,
        version: part.hash,
        name: part.filename!,
        size: part.bytes,
        payload: JSON.stringify({
          base64: f.bytes.toString('base64'),
          sha256: part.hash,
        }),
      })
      .execute();
    const table: Table = {
      id: randomUUID(),
      name: f.name,
      kind: 'Eigene Tabelle',
      restricted: 'Eigentümer',
      fields: [
        {
          id: randomUUID(),
          name: f.field,
          type: 'Datum',
          read: true,
          write: false,
          options: {
            visible: ['Leitung'],
            recordValue: f.value,
            fieldEN: 'deadline',
            initial: '',
            legacy: false,
            choices: '',
            mandatory: false,
            currency: '',
            relation: '',
          },
        },
      ],
    };
    const fields = caseColumns(
      profileId,
      table,
      table.fields[0].id,
      {
        subject: f.subject,
        purpose: 'Prüfung',
        source: 'archive:' + id,
        section: '1',
        version: part.hash,
        day,
        expires: '2099-01-01',
      },
      randomUUID,
      (key) => 'Beleg · ' + key,
    );
    assert.equal(fields.length, 15);
    table.fields.push(...fields);
    tables.push(table);
  }
  let { revision } = await post(
    {
      profileId,
      revision: active.revision,
      change: { action: 'schema', tables },
    },
    native,
  );
  // At most four copies are inspected per read. Leave the fifth pending, then
  // revoke the protected binding to make room for an actual synthetic scan.
  let revoked = false;
  let withdrawn = false;
  async function revokeProtected() {
    const table = tables[3];
    const field = table.fields.find(
      (f) => f.options?.fieldEN === 'case.revoked',
    )!;
    const changed = await post(
      {
        profileId,
        revision,
        change: {
          action: 'reviseColumn',
          table: table.id,
          field: field.id,
          name: field.name,
          options: { ...field.options, recordValue: '1' },
        },
      },
      native,
    );
    revision = changed.revision;
    revoked = true;
  }
  async function cases() {
    const data = await post({
      action: 'profileModules',
      module: 'cases',
      profileId,
      profileRevision: revision,
    });
    const rows: CaseRow[] = data.cases;
    if (withdrawn) {
      assert.deepEqual(rows, []);
      return data;
    }
    assert.deepEqual(
      rows.map((r) => r.id),
      tables.filter((_, i) => !revoked || i !== 3).map((t) => t.id),
    );
    assert.deepEqual(
      rows.map((r) => r.evidenceIssue),
      revoked
        ? [undefined, undefined, 'ambiguous', 'ocr']
        : [undefined, undefined, 'ambiguous', 'encrypted', 'pending'],
    );
    for (const subject of ['R-8', 'R-80']) {
      const group = rows.filter((r) => r.subject === subject);
      const { items } = caseDay(group, '2027-01-11', false);
      assert.equal(items.length, subject === 'R-8' ? 1 : revoked ? 2 : 3);
      for (const item of items) {
        assert.equal(item.status, 'review');
        assert.equal(item.due, undefined);
        assert.equal(item.reason, subject === 'R-8' ? 'conflict' : 'check');
      }
    }
    return data;
  }
  // A read-only native summary port derived from the exact same EML series.
  const account = {
    id: 'p05',
    userId: ownerId,
    address: own,
    scopes: [],
    provider: { type: 'imap-smtp', name: 'fixture' },
    status: 'active',
  };
  const items = parsed.map(({ metadata: m }, i) => ({
    id: checksum(raw[i]),
    accountId: account.id,
    subject: m.subject,
    from: { address: m.from },
    to: m.to.map((address) => ({ address })),
    cc: [],
    bcc: [],
    hasAttachments: !!m.parts.length,
    receivedAt: m.date,
    sentAt: m.date,
    folderIds: [m.from === own ? 'sent' : 'inbox'],
  }));
  const mail = {
    listAccounts: async () => [account],
    listIdentities: async () => [],
    listFolders: async () =>
      ['sent', 'inbox'].map((type) => ({
        type,
        id: type,
        accountId: account.id,
      })),
    listMessages: async () => ({ items }),
  };
  const result = await inspectMailbox(
    mail as unknown as Parameters<typeof inspectMailbox>[0],
    { actorId: ownerId } as Parameters<typeof inspectMailbox>[1],
    account.id,
  );
  assert.deepEqual([result.incoming, result.sent, result.skipped], [10, 1, 0]);
  const shop = result.rows.find((r) => r.address === mixed)!;
  assert.deepEqual(
    [shop.rule, shop.candidates, shop.exceptions],
    ['message', 2, 2],
  );
  const reply = result.rows.find((r) => r.address === correspondent)!;
  assert.deepEqual(
    [reply.rule, reply.sentCount, reply.exceptions],
    ['none', 1, 3],
  );
  assert.ok(
    ['sent', 'attachment', 'reply'].every((reason) =>
      reply.reasons.includes(reason),
    ),
  );
  const firstRevision = revision;
  async function checkForeign(caseOriginal: unknown) {
    const foreign = await post({
      action: 'save',
      profile: {
        ...draft,
        id: '',
        revision: 0,
        name: 'Anderes Profil',
        labels: [],
        draft: false,
      },
    });
    const source = checksum(messages[0]);
    const move = (from: string, to: string) =>
      db
        .updateTable('officeProfileHistory')
        .set({ profileId: to })
        .where('profileId', '=', from)
        .where('target', '=', source)
        .execute();
    await move(profileId, foreign.id);
    try {
      const data = await post({
        action: 'profileModules',
        module: 'cases',
        profileId,
        profileRevision: revision,
      });
      assert.equal(data.cases[0].evidenceIssue, 'missing');
      assert.equal(data.cases[0].copyDigest, undefined);
      assert.equal((await original(caseOriginal)).status, 403);
    } finally {
      await move(foreign.id, profileId);
    }
  }
  const original = (caseOriginal: unknown, previous = false) =>
    mutate(session, desk, {
      action: 'profileModules',
      module: 'cases',
      profileId,
      profileRevision: previous ? firstRevision : revision,
      caseOriginal,
    });
  async function withdraw() {
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(ownerId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': 'Tabelle lesen',
      });
    withdrawn = true;
  }
  return {
    account,
    profileId,
    review: result,
    cases,
    revokeProtected,
    original,
    withdraw,
    checkForeign,
    session,
    invoiceHash: checksum(files[0].bytes),
  };
}
