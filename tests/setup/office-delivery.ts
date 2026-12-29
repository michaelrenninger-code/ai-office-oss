import { vi, expect } from 'vitest';
import * as extraction from '../../server/providers/crm/office-beleg-extract.js';
import { createHash, randomUUID } from 'node:crypto';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import {
  saveOfficeFlow,
  saveFlow,
} from '../../server/providers/crm/office-flows.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  deliveryApprovalId,
  manualDeliveryReview,
} from '../../server/providers/crm/office-b-delivery.js';
import { type DeliverySource } from '../../server/providers/crm/office-b-delivery-source.js';
import { sourceDefaults } from '../../server/providers/crm/office-flow-defaults.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  publishEvidence,
  evidenceView,
  type EvidenceSource,
} from '../../server/providers/crm/office-beleg-target.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import { fixture } from '../logic/helpers/office-b-fixture.js';
import { samplePdf } from '../logic/office-beleg-fixtures.js';
import {
  captureOfficeBEvent,
  type OfficeBSourceEvent,
} from '../../server/providers/crm/office-b-events.js';

export const mandateId = 'a'.repeat(64);
type DeliveryTrigger = {
  mode: 'time' | 'record';
  mismatch?: boolean;
  clock?: Pick<
    Extract<OfficeBSourceEvent, { source: 'time' }>,
    'scheduledAt' | 'timeZone' | 'localTime' | 'repeatedTime' | 'missingTime'
  >;
};
export async function setupDelivery(
  f: Awaited<ReturnType<typeof fixture>>,
  second = 199.875,
  trigger?: DeliveryTrigger,
) {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.APP_SAMPLE_DATA !== 'false'
  )
    throw Error('Expected isolated test environment');
  const builder = f.database().builder();
  if (!f.host)
    for (const migration of [versions, states, evidenceMigration, acquisition])
      await migration.up({ builder } as never);
  const { binding, event, effect } = f.run;
  const actor =
    f.host?.actor ??
    ({
      id: binding.actorId,
      locale: 'de-DE',
      scope: { can: async () => true } as unknown as Actor['scope'],
      capabilities: { 'settings.manage': true },
    } satisfies Actor);
  if (!f.host)
    await builder.createCollection(
      'authorizationPermissionSetAssignments',
      (c) => {
        for (const key of [
          'id',
          'subjectId',
          'subjectType',
          'permissionSetKey',
        ])
          c.string(key, { length: 128 }).notNull();
        c.primary('id');
      },
    );
  const mandate = await f
    .q()
    .selectFrom('officeAcqMandates')
    .select('id')
    .where('id', '=', mandateId)
    .executeTakeFirst();
  if (!mandate)
    await f
      .q()
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: f.host?.actor.id ?? 'another-user',
        slug: 'test-paper',
        label: 'Papier',
        programIndustries: '[]',
      })
      .execute();
  if (!f.host)
    await f
      .q()
      .insertInto('authorizationPermissionSetAssignments')
      .values(
        ['crm-sales-representative', 'office-acq-read-' + mandateId].map(
          (permissionSetKey, i) => ({
            id: String(i),
            subjectId: actor.id,
            subjectType: 'user',
            permissionSetKey,
          }),
        ),
      )
      .execute();
  const source: DeliverySource = {
    tenantId: 'synthetic',
    relationshipId: 'buyer',
    version: '1',
    decisionId: randomUUID(),
    resultId: randomUUID(),
    policy: {
      invoiceDays: 30,
      deliveryToleranceDays: 1,
      reportStartDay: 1,
      reportEndDay: 5,
      reportFreshMinutes: 60,
      timeZone: 'UTC',
    },
  };
  const flowId = randomUUID();
  binding.definitionId = flowId;
  binding.revision = 1;
  effect.actionId = 'reviewDelivery';
  effect.targetId = 'line1';
  const { accountId } = event;
  const clock = trigger?.mode === 'time' ? trigger.clock : undefined;
  const scheduledAt = clock?.scheduledAt ?? 120000;
  let now = trigger?.mode === 'time' ? scheduledAt + 2 : 100002;
  if (clock) f.grant.approvedUntil = now + 600000;
  const eventBase = {
    accountId,
    mandateId: binding.mandateId,
    sequence: 1,
    origin: 'synthetic',
    chainDepth: 0,
  } as const;
  const occurrence: OfficeBSourceEvent =
    trigger?.mode === 'time'
      ? {
          ...eventBase,
          source: 'time',
          occurredAt: scheduledAt,
          scheduleId: flowId,
          timeZone: 'UTC',
          localTime: '1970-01-01T00:02',
          scheduledAt,
          repeatedTime: 'earlier',
          missingTime: 'skip',
          ...clock,
        }
      : trigger?.mode === 'record'
        ? {
            ...eventBase,
            source: 'record',
            occurredAt: 100000,
            recordId: effect.targetId,
            committed: true,
            previousVersion: trigger.mismatch ? '2' : '1',
            version: trigger.mismatch ? '3' : '2',
          }
        : {
            ...eventBase,
            source: 'mail',
            occurredAt: 100000,
            messageId: event.eventId,
            direction: 'incoming',
          };
  const capture = () =>
    captureOfficeBEvent(
      f.database(),
      {
        mandateId: binding.mandateId,
        accountId,
        source: occurrence.source,
        allowed: true,
        stopped: false,
        startAt: 100000,
        startSequence: 0,
        maxAgeMs: 1000,
        maxCatchUp: 10,
        maxChainDepth: 0,
      },
      occurrence,
      now,
    );
  if (trigger) {
    const captured = await capture();
    if (captured.status !== 'accepted')
      throw Error('Expected captured synthetic delivery trigger');
    f.run.event = {
      source: captured.event.source,
      accountId,
      eventId: captured.event.eventId,
    };
    effect.occurrenceId = captured.event.eventId;
  }
  const entry = trigger
    ? { via: 'event' as const, event: f.run.event }
    : undefined;
  f.grant.run = structuredClone(f.run);
  f.grant.allowedEntries = [
    entry ?? { via: 'click', actorId: actor.id, selectionId: flowId },
  ];
  const triggerConfig =
    trigger?.mode === 'time'
      ? {
          event: 'Zeitplan',
          tenantId: binding.mandateId,
          owner: actor.id,
          date: clock?.localTime.slice(0, 10) ?? '1970-01-01',
          zone: clock?.timeZone ?? 'UTC',
          dst:
            clock && clock.missingTime !== 'skip' ? 'Verschieben' : 'Auslassen',
        }
      : trigger?.mode === 'record'
        ? {
            event: 'CRM-Änderung',
            tenantId: binding.mandateId,
            owner: actor.id,
            sourceId: accountId,
          }
        : undefined;
  const definition = {
    profileId: binding.profileId,
    profileName: 'Druckerei',
    name: 'Papierlieferung',
    kind: 'automation',
    start: trigger ? 'event' : 'manual',
    event: triggerConfig?.event ?? '',
    ...(triggerConfig && {
      sourceSettings: {
        ...sourceDefaults,
        origin: trigger?.mode === 'time' ? 'Termin' : 'Tabelle',
        secondary: false,
        parts: [],
        conditions: [],
        repeat: 'Einmalig',
        time: trigger?.mismatch
          ? '00:03'
          : (clock?.localTime.slice(11) ?? '00:02'),
        trigger: triggerConfig,
      },
    }),
    instructions: 'Offene Menge prüfen.',
    goals: ['O1'],
    mapping: [],
    steps: [
      {
        ...officeStepDefaults(),
        id: source.decisionId,
        type: 'Entscheidung',
        instruction: 'Restmenge offen?',
        yes: 'Rückfrage',
        no: 'Weiter',
        many: 'Stopp',
      },
      {
        ...officeStepDefaults(),
        id: source.resultId,
        type: 'Zielaktion',
        instruction: 'Prüfergebnis anzeigen.',
      },
    ],
  };
  const store = (revision: number) =>
    saveOfficeFlow(
      f.database(),
      actor,
      saveFlow.parse({ flowId, definition, expectedRevision: revision - 1 }),
    );
  await store(1);
  const scope = {
    userId: actor.id,
    profileId: binding.profileId,
    tenantId: source.tenantId,
    relationshipId: source.relationshipId,
  };
  const relation = {
    ...scope,
    sourceId: 'erp',
    numberRangeId: 'range',
    customerNumber: '007',
    address: 'buyer@example.invalid',
    direction: 'in' as const,
    role: 'buyer',
    companyId: 'company',
    contactId: 'contact',
    from: 0,
    archived: false,
  };
  const orderId = effect.caseId,
    lineId = effect.targetId;
  const evidence: EvidenceSource = {
    scope,
    active: true,
    ruleVersion: '1',
    expiresAt: Date.now() + 600000,
    accountId,
    alias: 'warehouse@example.invalid',
    inboxId: 'inbox',
    folderIds: ['inbox'],
    labelId: 'label',
    move: false,
    actions: [],
    services: [],
    rows: [orderId, lineId],
    fields: ['Lieferung', 'Rechnung', 'Menge'],
    readMail: true,
    readFiles: true,
    readPrices: false,
    // The test ingestion fixture supplies checked synthetic originals only.
    providerVerified: true,
    relation,
    relations: [relation],
    messages: [],
    files: [],
    facts: [],
    rootId: 'root',
    folders: [],
    drafts: [],
    lines: [
      {
        ...relation,
        plantId: 'plant',
        orderNumber: 'po',
        sku: 'paper',
        quantity: f.host ? 1 : 1000,
        unit: f.host ? 't' : 'kg',
        revision: trigger?.mode === 'record' ? 2 : 1,
        lineNumber: '01',
        contactCompanyId: 'company',
        roleAddress: relation.address,
        contactActive: true,
        validFrom: 0,
        orderId,
        lineId,
        tableId: 'table',
        requestedDateFieldId: 'wish',
        confirmedDateFieldId: 'confirmed',
        confirmedDate: null,
        requestedDate: null,
        writable: false,
      },
    ],
    evidence: [],
    editions: [],
    tasks: { owner: 'team', zone: 'UTC', owners: ['team'], existing: [] },
    visits: [],
  };
  for (const [messageId, quantity] of [
    ['previous', f.host ? 400 : 400.125],
    [event.eventId, second],
  ] as const) {
    const documentId = 'delivery-' + messageId;
    const day = '1970-01-01';
    const positionId = f.host && messageId === 'previous' ? 'POS2' : 'POS1';
    const bytes = samplePdf(positionId + ' ' + quantity + ' kg ' + day);
    const digest = createHash('sha256').update(bytes).digest('hex');
    evidence.rows.push(documentId, messageId);
    evidence.messages.push({
      ...scope,
      messageId,
      accountId,
      threadId: 'thread',
      folderId: 'inbox',
      direction: 'in',
      revision: 1,
      text: 'Synthetischer Lieferschein',
      automatic: false,
      readable: true,
      party: 'Papierwerk',
      at: 100000,
    });
    evidence.files.push({
      ...scope,
      messageId,
      mime: 'application/pdf',
      id: documentId,
      orderId,
      readable: true,
      digest,
      base64: bytes.toString('base64'),
      name: documentId + '.pdf',
      kind: 'invoice',
      version: '1',
    });
    const cell = (column: number, raw: string) => ({
      page: 1,
      line: 1,
      column,
      raw,
    });
    evidence.facts!.push({
      lineId,
      kind: 'Lieferung',
      quantity,
      unit: 'kg',
      documentId,
      version: '1',
      location: 'S. 1',
      source: {
        orderId,
        digest,
        positionId,
        fields: {
          quantity: cell(2, String(quantity)),
          unit: cell(3, 'kg'),
          day: cell(4, day),
        },
      },
    });
  }
  evidence.facts!.push(structuredClone(evidence.facts![0]));
  await publishEvidence(f.q(), evidence, 0);
  const { commercial } = await evidenceView(f.q(), scope, {
    phrase: '',
    party: '',
    commercial: { orderId, policy: source.policy },
  });
  if (commercial?.lines[0]?.delivery.entries.length !== 2)
    throw Error('Expected two independently verified delivery documents');
  f.grant.approvedRequestId = deliveryApprovalId(f.run, commercial, source);
  const service = () =>
    manualDeliveryReview(f.database(), actor, f.run, {
      source,
      entry,
      now: () => now,
      current: async () => f.grant,
    });
  const restart = async () => {
    await f.restart();
    now += 31000;
  };
  const receipts = () =>
    f
      .q()
      .selectFrom('officeEditorLedger')
      .select(['stream', 'entry'])
      .where('kind', '=', 'office-b-delivery-review')
      .execute();
  return {
    source,
    service,
    restart,
    receipts,
    duplicate: capture,
    evidence,
    store,
  };
}

// Only fixed, synthetic PDF contents are cached in this test process.
const pages = new Map<string, string>();
export async function setup(
  f: Awaited<ReturnType<typeof fixture>>,
  second = 199.875,
  trigger?: DeliveryTrigger,
) {
  // Repeated inspections still authorize, hash and match every cell.
  const extract = extraction.orderText;

  const reader = vi
    .spyOn(extraction, 'orderText')
    .mockImplementation(async (mime, bytes) => {
      const key = mime + ':' + createHash('sha256').update(bytes).digest('hex');
      const known = pages.get(key);
      if (known !== undefined) return known;
      // Under load Darwin can reject a short-lived extraction worker.
      // Retry empty fixture reads only, never a business action or assertion.
      let parsed = await extract(mime, bytes);
      if (!parsed && process.platform === 'darwin')
        parsed = await extract(mime, bytes);
      expect(parsed, 'Synthetic PDF extraction failed').toContain('POS1');
      pages.set(key, parsed);
      return parsed;
    });
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  return { ...(await setupDelivery(f, second, trigger)), reader };
}
