import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { mutate } from '../../playwright/office-editor-lifecycle-api.js';
import { samplePdf } from '../office-beleg-fixtures.js';
import type { startCoding06Activated } from './coding06-activated.js';
import {
  archiveFixture,
  calloffDocuments,
  type assignedInbox,
  type originalTables,
  type bindOriginalCompany,
} from './coding06-originals.js';
import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
type Setup = {
  fixture: Awaited<ReturnType<typeof startCoding06Activated>>;
  add: Awaited<ReturnType<typeof assignedInbox>>;
  table: Awaited<ReturnType<typeof originalTables>>;
  crm: Awaited<ReturnType<typeof bindOriginalCompany>>;
};
export function originalScenarios({ fixture, crm, table, add }: Setup) {
  function subject(id: CheckId) {
    const {
      profileId,
      flowId,
      version: { revision, sequence },
    } = fixture.business.find((v) => v.id === id)!;
    return { profileId, flowId, revision, sequence };
  }
  return {
    async potential() {
      const proof = await table('Branchenbelege', {
        'potential.field': 'Text',
        'potential.value': 'Text',
        'potential.grade': 'Text',
        'potential.scope': 'Text',
        'potential.reviewed': 'Ja/Nein',
      });
      const claim = (
        field: string,
        value: string,
        scope = 'company',
        grade = 'B',
      ) =>
        proof.add({
          'potential.field': field,
          'potential.value': value,
          'potential.scope': scope,
          'potential.grade': grade,
          'potential.reviewed': true,
        });
      await claim('industry', 'Maschinenbau');
      await claim('part-class', 'Verbindungselemente', 'group');
      await claim('part-class', 'Verbindungselemente', 'company', 'C');
      return { claim };
    },
    async campaign() {
      const { q, contactId } = crm;
      const { messageId: originalId, accountId } = await add(
        'Erstkontakt',
        'Synthetische Anfrage',
      );
      const sentAt = '2026-06-02T07:00:00.000Z';
      await q
        .insertInto('mailFolders')
        .values({
          id: randomUUID(),
          accountId,
          providerFolderId: 'SENT',
          type: 'sent',
          name: 'Sent',
          kind: 'folder',
        })
        .execute();
      await q
        .updateTable('mailMessageFolders')
        .set({ providerFolderId: 'SENT' })
        .where('messageId', '=', originalId)
        .execute();
      await q
        .updateTable('mailMessages')
        .set({
          sentAt,
          receivedAt: null,
          sortAt: sentAt,
          providerConversationId: 'thread',
          sender: JSON.stringify({ address: 'office@original.example.test' }),
          recipients: JSON.stringify({
            to: [{ address: 'nora@original.example.test' }],
            cc: [],
            bcc: [],
          }),
        })
        .where('id', '=', originalId)
        .execute();
      const id = randomUUID();
      const command = async (data: object) => {
        const response = await mutate(
          fixture.session,
          '/officeCampaigns/workspace',
          data,
        );
        const body = await response.json();
        assert.equal(response.status, 200, JSON.stringify(body));
        return body.data;
      };
      await command({
        type: 'save',
        id,
        title: 'Frühjahr',
        targets: [{ contactId, originalId }],
      });
      const reply = async (text: string, receivedAt: string) => {
        const mail = await add('Re: Erstkontakt', text);
        await q
          .updateTable('mailMessages')
          .set({
            contentStatus: 'complete',
            inReplyTo: '<' + originalId + '@example.test>',
            providerConversationId: 'thread',
            receivedAt,
            sortAt: receivedAt,
            starred: true,
            todo: true,
          })
          .where('id', '=', mail.messageId)
          .execute();
        return { ...subject('akquise-ruecklauf'), mail };
      };
      const inquiry = await reply(
        'Bitte senden Sie mir Informationen.',
        '2026-06-05T07:00:00.000Z',
      );
      const classify = (messageId: string, kind: string) =>
        command({
          type: 'target',
          id,
          contactId,
          action: {
            type: 'feedback',
            messageId,
            response: { kind },
            confirmed: true,
          },
        });
      const preview = () =>
        command({ type: 'target', id, contactId, action: { type: 'preview' } });
      return { q, reply, inquiry, classify, preview };
    },
    async calloff() {
      const orderId = 'purchase-6137';
      const policy = {
        invoiceDays: '7',
        deliveryToleranceDays: '3',
        reportStartDay: '1',
        reportEndDay: '3',
        reportFreshMinutes: '60',
        timeZone: 'Europe/Berlin',
      };
      const config = (types: boolean) =>
        Object.fromEntries(
          Object.entries(policy).map(([k, v]) => [
            'calloff.policy.' + k,
            types ? (k === 'timeZone' ? 'Text' : 'Ganzzahl') : v,
          ]),
        );
      const orders = await table('Abrufe', {
        'calloff.orderId': 'Text',
        'calloff.at': 'Datum und Uhrzeit',
        ...config(true),
      });
      const changes = await table('Stornos', {
        'calloff.cancellation.quantity': 'Ganzzahl',
        'calloff.cancellation.at': 'Datum und Uhrzeit',
        'calloff.cancellation.unit': 'Text',
      });
      const lines = await table('Abrufpositionen', {
        'calloff.line.order': orders,
        'calloff.line.id': 'Text',
        'calloff.line.quantity': 'Ganzzahl',
        'calloff.line.unit': 'Text',
        'calloff.line.confirmedDate': 'Datum',
        'calloff.line.cancellation': changes,
      });
      const key = await orders.add({
        'calloff.orderId': orderId,
        'calloff.at': '2026-05-06T16:00',
        ...config(false),
      });
      const cancellation = await changes.add({
        'calloff.cancellation.quantity': '16',
        'calloff.cancellation.at': '2026-04-22T15:00',
        'calloff.cancellation.unit': 't',
      });
      for (const id of ['01', '02', '03'])
        await lines.add({
          'calloff.line.order': key,
          'calloff.line.id': id,
          'calloff.line.quantity': '22',
          'calloff.line.unit': 't',
          'calloff.line.confirmedDate': '2026-04-29',
          'calloff.line.cancellation': id === '03' ? cancellation : '',
        });
      const { insert, documents } = await calloffDocuments(add, orderId);
      return { insert, documents };
    },
    async tour() {
      const { q, companyId } = crm;
      const { profileId, session } = fixture;
      const ownerId = session.user.id;
      const tasks = [randomUUID(), randomUUID()];
      const saved = await q
        .selectFrom('officeProfileBindings')
        .select('config')
        .where('id', '=', profileId)
        .executeTakeFirstOrThrow();
      await q
        .updateTable('officeProfileBindings')
        .set({
          revision: 3,
          config: JSON.stringify({
            ...JSON.parse(String(saved.config)),
            tasks,
            revision: 3,
          }),
        })
        .where('id', '=', profileId)
        .execute();
      const at = '2027-01-10T12:00:00.000Z';
      for (const [i, id] of tasks.entries())
        await q
          .insertInto('crmTasks')
          .values({
            id,
            companyId,
            name: 'Besuch ' + i,
            ownerId,
            createdById: ownerId,
            status: 'open',
            createdAt: at,
            updatedAt: at,
            dueAt: '2027-01-12T' + (12 + i * 2) + ':00:00.000Z',
          })
          .execute();
      const places = await table('Orte', { 'visit.place.name': 'Text' });
      const a = await places.add({ 'visit.place.name': 'A' }),
        b = await places.add({ 'visit.place.name': 'B' });
      const tours = await table('Touren', {
        'visit.tour.end': 'Datum und Uhrzeit',
        'visit.tour.zone': 'Text',
        'visit.tour.location': places,
      });
      const tour = await tours.add({
        'visit.tour.end': '2027-01-12T17:00',
        'visit.tour.zone': 'Europe/Berlin',
        'visit.tour.location': b,
      });
      const stops = await table('Besuche', {
        'visit.stop.tour': tours,
        'visit.stop.kind': 'Text',
        'visit.stop.start': 'Datum und Uhrzeit',
        'visit.stop.location': places,
        'visit.stop.duration': 'Ganzzahl',
        'visit.stop.buffer': 'Ganzzahl',
      });
      for (const [kind, time] of [
        ['previous', '13:00'],
        ['confirmed', '15:00'],
        ['requested', '14:15'],
      ]) {
        const previous = kind === 'previous';
        await stops.add(
          {
            'visit.stop.tour': tour,
            'visit.stop.kind': kind,
            'visit.stop.start': '2027-01-12T' + time,
            'visit.stop.location': previous ? a : b,
            'visit.stop.duration': previous ? '60' : '30',
            'visit.stop.buffer': '0',
          },
          tasks[previous ? 0 : 1],
          'tasks',
        );
      }
      const travel = await table('Fahrtzeiten', {
        'visit.travel.tour': tours,
        'visit.travel.from': places,
        'visit.travel.to': places,
        'visit.travel.minutes': 'Ganzzahl',
      });
      await travel.add({
        'visit.travel.tour': tour,
        'visit.travel.from': a,
        'visit.travel.to': b,
        'visit.travel.minutes': '40',
      });
      return { tasks, companyId, q };
    },
    async batch() {
      const archive = await archiveFixture(fixture, crm);
      const orderId = 'certificate-710';
      const orders = await table('Chargenauftrag', {
        'calloff.orderId': 'Text',
      });
      const order = await orders.add({ 'calloff.orderId': orderId });
      const deliveries = await table('Lieferscheine', {
        'batch.delivery.number': 'Text',
        'batch.delivery.order': orders,
      });
      const delivery = await deliveries.add({
        'batch.delivery.number': 'L121',
        'batch.delivery.order': order,
      });
      const articles = await table('Artikel', { 'batch.article.id': 'Text' });
      const article = await articles.add({ 'batch.article.id': 'A9' });
      const lots = await table('Chargen', {
        'batch.lot.id': 'Text',
        'batch.lot.article': articles,
      });
      const batch = await lots.add({
        'batch.lot.id': 'C3',
        'batch.lot.article': article,
      });
      const positions = await table('Lieferscheinpositionen', {
        'batch.position.number': 'Ganzzahl',
        'batch.position.delivery': deliveries,
        'batch.position.article': articles,
        'batch.position.batch': lots,
      });
      await positions.add({
        'batch.position.number': '2',
        'batch.position.delivery': delivery,
        'batch.position.article': article,
        'batch.position.batch': batch,
      });
      const certificate = async (id: string, version: string, lot: string) => {
        const mail = await add('Prüfzeugnis', 'Lokale Anlage');
        await archive.copy(
          mail,
          samplePdf('Pruefzeugnis: ' + id, [
            'Bestellnummer: ' + orderId,
            'Fassung: ' + version,
            '2 A9 ' + lot,
          ]),
        );
        return mail;
      };
      return { archive, certificate };
    },
    async price() {
      const orderId = 'quote-721';
      const orders = await table('Preisbezug', {
        'calloff.orderId': 'Text',
        'answer.at': 'Datum und Uhrzeit',
        'answer.zone': 'Text',
        'answer.unit': 'Text',
        'answer.priceBasis': 'Text',
        'answer.currency': 'Text',
      });
      const order = await orders.add({
        'calloff.orderId': orderId,
        'answer.at': '2026-04-25T10:00',
        'answer.zone': 'Europe/Berlin',
        'answer.unit': 't',
        'answer.priceBasis': 'net',
        'answer.currency': 'EUR',
      });
      const conditions = await table('Lieferbedingungen', {
        'answer.condition.order': orders,
        'answer.condition.id': 'Text',
        'answer.condition.confirmed': 'Ja/Nein',
        'answer.condition.from': 'Datum und Uhrzeit',
        'answer.condition.until': 'Datum und Uhrzeit',
      });
      const offer = (id: string, price: string, conditions: string) =>
        add(
          'Lieferangebot',
          [
            'Angebot: ' + id,
            'Bestellnummer: ' + orderId,
            'Fassung: v1',
            'Gueltig ab: 2026-04-20T00:00:00Z',
            'Gueltig bis: 2026-04-30T00:00:00Z',
            'Preis: ' + price,
            conditions,
          ].join('\n'),
          '2026-04-20T09:00:00.000Z',
        );
      const mail = await offer(
        'a1',
        '438.50 EUR je 1 t netto',
        'Bedingungen: Keine',
      );
      await offer(
        'b1',
        '4322.50 EUR je 10 t netto',
        'Bedingung: three-trucks | Drei LKW bestätigt',
      );
      return { mail, order, conditions };
    },
  };
}
