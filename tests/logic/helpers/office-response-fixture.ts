import type { z } from 'zod';
import type { Actor } from '../../../server/providers/crm/authorization.js';
import {
  isolatedOfficeResponse,
  officeResponseApprovalId,
  officeResponsePlan,
  type OfficeResponsePort,
} from '../../../server/providers/crm/office-b-response.js';
import type { OfficeEntry } from '../../../server/providers/crm/office-b-runtime.js';
import { recordEditorRevision } from '../../../server/providers/crm/office-editor-ledger.js';
import { ledgerHead } from '../../../server/providers/crm/office-editor-store.js';
import { fixture } from './office-b-fixture.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Plan = z.infer<typeof officeResponsePlan>;
type Via = OfficeEntry['via'];

export const sources = {
  reply: 'synthetic-response-fixture',
  contactId: 'contact-test',
  companyId: 'company-test',
};

export async function setup(f: Fixture, content: string) {
  const b = f.run.binding;
  const actor = {
    id: b.actorId,
    locale: 'de-DE',
    get scope(): Actor['scope'] {
      throw Error('Live authorization is unavailable in the isolated fixture');
    },
    capabilities: { 'settings.manage': true },
  } satisfies Actor;
  await f
    .q()
    .updateTable('officeProfileBindings')
    .where('id', '=', b.profileId)
    .set({
      config: JSON.stringify({
        name: 'Synthetische Druckerei',
        icon: '',
        color: '',
        id: b.profileId,
        revision: 1,
        scope: b.mandateId,
        labels: [],
        companies: [sources.companyId],
        contacts: [sources.contactId],
        accounts: [f.run.event.accountId],
        domains: [],
        excluded: [],
        draft: false,
      }),
    })
    .execute();
  await f
    .q()
    .updateTable('officeMessageTargets')
    .where('messageId', '=', f.run.event.eventId)
    .set({
      selection: JSON.stringify({
        companyId: sources.companyId,
        contactId: sources.contactId,
      }),
    })
    .execute();
  const plan: Plan = {
    scope: 'synthetic',
    message: {
      id: f.run.event.eventId,
      version: 'reply-1',
      accountId: f.run.event.accountId,
      threadId: 'thread1',
      caseId: f.run.effect.caseId,
      companyId: sources.companyId,
      contactId: sources.contactId,
      address: 'kunde@example.test',
      subject: 'Bestellung 101',
      text: content,
    },
    policy: {
      definitionId: b.definitionId,
      definitionRevision: b.revision,
      ruleRevision: 'rule-set-7',
      agentId: 'fachagent-bestellprüfung',
      agentRevision: '12',
      rules: [
        {
          id: 'confirmed',
          label: 'Bestätigung',
          phrases: ['Wir bestätigen die Bestellung.'],
          taskTitle: 'Bestätigung zur Bestellung prüfen',
          draftText:
            'Vielen Dank für Ihre Bestätigung. Wir prüfen die Bestellung.',
        },
        {
          id: 'correction',
          label: 'Korrektur',
          phrases: ['Bitte die Bestellung ändern.'],
          taskTitle: 'Korrektur zur Bestellung prüfen',
          draftText:
            'Vielen Dank für den Hinweis. Wir prüfen die gewünschte Änderung.',
        },
      ],
      dueAt: new Date(500000).toISOString(),
      zone: 'Europe/Berlin',
      questionTtlMs: 120000,
    },
  };
  await recordEditorRevision(f.q(), sources.reply, 1, 'response-fixture', plan);
  f.grant.approvedRequestId = officeResponseApprovalId(f.run, plan);
  let now = 100002;
  const port: OfficeResponsePort = {
    current: async () => f.grant,
    now: () => now,
    readResponse: async (q) => (await ledgerHead(q, sources.reply))?.entry,
  };
  return {
    actor,
    plan,
    api: (via: Via) => {
      const entry = f.grant.allowedEntries.find((e) => e.via === via);
      if (!entry) throw Error('Fixture entry missing');
      return isolatedOfficeResponse(f.database(), actor, f.run, port, entry);
    },
    advance: (by: number) => {
      now += by;
    },
    revise: async (next: Plan, grant = false) => {
      await recordEditorRevision(
        f.q(),
        sources.reply,
        2,
        'response-fixture',
        next,
      );
      if (grant)
        f.grant.approvedRequestId = officeResponseApprovalId(f.run, next);
    },
  };
}
