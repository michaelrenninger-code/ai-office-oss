import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { expect, it } from 'vitest';
import { proposeAgentFields } from '../../client/pages/settings/office-agent-request.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  agentDraftView,
  officeAgentProposalChanges,
} from '../../server/providers/crm/office-editor-store-agent-definition.js';
import { reviewOfficeAgentProposal } from '../../server/providers/crm/office-editor-store-agent-proposal.js';

it('checks an explicit skill proposal separately from the free-text flight, without granting table access', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    for (const migration of [bindingSchema, ledger, profiles, versions, states])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (table) => {
      for (const field of ['id', 'userId', 'key', 'value', 'updatedAt'])
        table.string(field, { length: 1024 });
    });
    const unavailable = (): never => {
      throw Error('Unexpected authorization request');
    };
    const actor = {
      id: 'synthetic-reviewer',
      locale: 'de-DE',
      capabilities: { 'settings.manage': true },
      scope: {
        identity: { principal: { type: 'user', id: 'synthetic-reviewer' } },
        authorize: unavailable,
        can: unavailable,
        require: unavailable,
        snapshot: unavailable,
      },
    } satisfies Actor;
    const subject = {
      profileId: 'personal',
      slot: 'abcdef000001',
      expectedUserId: actor.id,
      expected: null,
    };
    const draft = agentDraftView({
      Name: 'Kontrollblick',
      Aufgabe: 'Umsätze prüfen',
      Anweisung: 'Nur freigegebene Testdaten abgleichen',
      Modell: 'Lokal',
    });
    const verify = async () => {};
    const catalog = await reviewOfficeAgentProposal(
      db,
      actor,
      { action: 'describe', draft, subject },
      verify,
    );
    if (catalog.status !== 'description') throw Error('Missing agent catalog');
    const changes = officeAgentProposalChanges.parse(
      await proposeAgentFields('Setze Skills auf Abgleich', catalog),
    );
    const preview = await reviewOfficeAgentProposal(
      db,
      actor,
      { action: 'preview', draft, subject, changes },
      verify,
    );
    if (preview.status !== 'review') throw Error('Missing review');
    const accept = {
      action: 'accept' as const,
      draft,
      subject,
      changes,
      reviewId: preview.reviewId,
      confirm: true as const,
    };
    await expect(
      reviewOfficeAgentProposal(
        db,
        actor,
        { ...accept, subject: { ...subject, expectedUserId: 'other' } },
        verify,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      reviewOfficeAgentProposal(
        db,
        actor,
        { ...accept, changes: { skills: ['research'] } },
        verify,
      ),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      reviewOfficeAgentProposal(db, actor, accept, verify),
    ).resolves.toMatchObject({
      status: 'accepted',
      patch: { Skills: 'Abgleich' },
    });
    await expect(
      reviewOfficeAgentProposal(
        db,
        actor,
        { action: 'preview', draft, subject, changes: { tools: ['table'] } },
        verify,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await db.query().selectFrom('userPreferences').select('id').execute(),
    ).toEqual([]);
  } finally {
    await db.destroy();
  }
});
