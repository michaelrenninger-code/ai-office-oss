// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import { fixture } from './acquisition-fixture.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';
register();
it('F07 does not expose a stored subject or excerpt without a unique current personal message', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  try {
    const b = await setup();
    try {
      const q = b.app.database.query();
      const gmailId = 'abcdef1234567890';
      const event = {
        ...fixture('F').events![0],
        gmailId,
        title: 'Private subject',
        summary: 'Imported text',
        detail: 'Imported text',
        labels: ['Interesse', 'Imported text'],
        people: [],
      };
      await q
        .insertInto('officeAcqEvents')
        .values({
          id: randomUUID(),
          eventKey: 'W4',
          companyId: '',
          mandateId: mandate,
          at: event.at,
          revision: 1,
          payload: JSON.stringify(event),
        })
        .execute();
      async function read() {
        const response = await b.actor.fetch(
          '/workspace/acquisition?mandate=browser&timeline=1',
        );
        expect(response.status).toBe(200);
        const rows = (await response.json()).data as TimelineEvent[];
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toContain('Imported text');
        expect(rows[0].labels).toEqual(['Interesse']);
        return rows[0].title;
      }
      async function original(eventId = 'W4') {
        const response = await b.actor.fetch(
          '/workspace/acquisition?timeline=original&eventId=' + eventId,
        );
        expect(response.status).toBe(200);
        return (await response.json()).data as TimelineEvent[];
      }
      expect(await original()).toEqual([]);
      expect(await read()).toBe('');
      async function add(index: number) {
        const id = await b.addMail(event.title, index);
        await q
          .updateTable('mailMessages')
          .set({ providerMessageId: gmailId })
          .where('id', '=', id)
          .execute();
        await q
          .updateTable('mailAccounts')
          .set({ providerType: 'office-gmail' })
          .where('id', '=', b.accounts[index])
          .execute();
      }
      await add(0);
      expect(await read()).toBe(event.title);
      expect(await original()).toMatchObject([
        { id: 'W4', title: event.title, summary: '' },
      ]);
      expect(await original('W5')).toEqual([]);
      await add(1);
      expect(await original()).toEqual([]);
      expect(await read()).toBe('');
      await q
        .updateTable('mailAccounts')
        .set({ status: 'suspended' })
        .where('id', 'in', b.accounts)
        .execute();
      expect(await read()).toBe('');
    } finally {
      await b.close();
    }
  } finally {
    vi.unstubAllEnvs();
  }
}, 30000);
