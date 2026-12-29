import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  applyOfficeTarget,
  inspectOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetAction,
  type OfficeTargetAdapter,
  type OfficeTargetCurrent,
  type OfficeTargetInput,
  type OfficeTargetPlan,
  type OfficeTargetRead,
  type OfficeTargetReceipt,
} from '../../server/providers/crm/office-b-targets.js';

const startAt = '2027-01-11T09:00:00Z';
const endAt = '2027-01-11T10:00:00Z';
const zone = 'Europe/Berlin';

const actions = {
  archive: {
    kind: 'archive',
    attachmentId: 'original-1',
    attachmentVersion: 'document-2',
    fileName: 'Angebot.pdf',
    customer: 'Druckerei',
    receivedAt: '2027-01-10T23:30:00Z',
    recipe: {
      folder: '{kunde}/Eingang',
      pattern: '{datum}-{stamm}',
      zone,
      dateSource: 'Eingang',
      conflict: 'Freie Nummer anhängen',
      access: ['Ziel schreiben', 'Anhang', 'Kundenzuordnung'],
      drive: 'Team',
      storage: 'Ablage',
    },
    existingNames: ['2027-01-11-Angebot.pdf'],
  },
  order: {
    kind: 'order',
    orderId: 'bestellung-1',
    currency: 'EUR',
    lines: [
      { lineId: 'position-1', quantity: 3, unit: 'Stück', unitPriceMinor: 125 },
    ],
    totalMinor: 375,
  },
  recognize: {
    kind: 'recognize',
    ownerId: 'person-1',
    title: 'Rückruf vorschlagen',
    dueAt: endAt,
    zone,
  },
  forward: {
    kind: 'forward',
    messageId: 'message-1',
    threadId: 'thread-1',
    sendOrderId: 'dispatch-1',
    recipientIds: ['recipient-1'],
    purpose: 'Eskalation an zuständige Person',
  },
  reserve: { kind: 'reserve', calendarId: 'ziel-1', startAt, endAt, zone },
  reply: {
    kind: 'reply',
    messageId: 'message-1',
    threadId: 'thread-1',
    sendOrderId: 'dispatch-2',
    recipientIds: ['recipient-2'],
  },
} satisfies Record<OfficeTargetAction['kind'], OfficeTargetAction>;

function input(
  source: string,
  action: OfficeTargetAction,
  condition?: string,
): OfficeTargetInput {
  return {
    run: {
      binding: {
        version: 1,
        actorId: 'person-1',
        mandateId: 'mandat-1',
        profileId: 'profil-1',
        rightsId: 'rechte-1',
        kind: 'automation',
        definitionId: 'definition-1',
        revision: 1,
        dependencyId: 'dependencies-1',
      },
      runId: 'lauf-1',
      event: { source, accountId: 'a1', eventId: 'e1' },
      effect: {
        caseId: 'fall-1',
        actionId: action.kind,
        targetId: 'ziel-1',
        occurrenceId: 'vorkommen-1',
      },
    },
    sourceVersion: 'quelle-1',
    targetVersion: 'v1',
    basis: condition ? { kind: condition, referenceId: 'beleg-1' } : undefined,
    action,
  };
}

function prepare(value: OfficeTargetInput) {
  const result = prepareOfficeTarget(value);
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error(result.reason);
  return result.plan;
}

function receipt(plan: OfficeTargetPlan): OfficeTargetReceipt {
  return {
    effectKey: plan.effectKey,
    mandateId: plan.run.binding.mandateId,
    targetId: plan.run.effect.targetId,
    targetVersion: plan.targetVersion,
    resultId: 'result-1',
    resultVersion: 'result-version-1',
    observed: structuredClone(plan.expected),
  };
}

function fixture(
  options: { loseResponse?: boolean; rejectSubmission?: boolean } = {},
) {
  const stored = new Map<string, OfficeTargetReceipt>();
  const check = vi.fn(
    async (plan: OfficeTargetPlan): Promise<OfficeTargetCurrent> => ({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      basis: plan.basis,
      existingNames: ['2027-01-11-Angebot.pdf'],
      taskState: 'open',
      calendarState: 'available',
      sendOrderAuthorized: true,
      contactState: 'ready',
      replyState: 'missing',
    }),
  );
  const submit = vi.fn(async (plan: OfficeTargetPlan) => {
    if (options.rejectSubmission) throw new Error('Rejected before commit');
    if (!stored.has(plan.effectKey)) stored.set(plan.effectKey, receipt(plan));
    if (options.loseResponse) throw new Error('Response lost after commit');
  });
  const read = vi.fn(
    async (plan: OfficeTargetPlan): Promise<OfficeTargetRead> => {
      const record = stored.get(plan.effectKey);
      return record
        ? { status: 'accepted', receipt: record }
        : { status: 'notAccepted', final: true };
    },
  );
  const adapter = {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    check,
    submit,
    read,
  } as const satisfies OfficeTargetAdapter;
  return { adapter, stored, submit, read, check };
}

const authorize = async () => true;

// Expectations follow B-03 in row and column order independently of the matrix implementation.
const rows = [
  [
    'mail',
    [
      'attachment',
      'verifiedPositions',
      'Z',
      'approvedRecipients',
      'timeWindow',
      'threadAndSendOrder',
    ],
  ],
  [
    'sentMail',
    [
      'ownAttachment',
      'verifiedOrderId',
      'Z',
      'newPurpose',
      'calendarRelation',
      '!ownMessage',
    ],
  ],
  [
    'file',
    [
      'documentAttachment',
      'documentVersion',
      'Z',
      '!noMailOrder',
      'explicitAppointment',
      '!noThread',
    ],
  ],
  [
    'record',
    [
      'fileReference',
      'confirmedPositions',
      'Z',
      'mailAndRecipients',
      'targetCalendar',
      'openForeignMail',
    ],
  ],
  [
    'time',
    [
      'fixedAttachment',
      'verifiedOrder',
      'definedSelection',
      'boundMail',
      'explicitTimeWindow',
      'openForeignMail',
    ],
  ],
  [
    'missingReply',
    [
      'relatedAttachment',
      '!silenceIsNotOrder',
      'Z',
      'authorizedEscalation',
      'separateAppointmentApproval',
      'verifiedThreadAndSendOrder',
    ],
  ],
] as const;
const columns = [
  [actions.archive, 'fileCopy'],
  [actions.order, 'orderEntry'],
  [actions.recognize, 'taskProposal'],
  [actions.forward, 'forwarded'],
  [actions.reserve, 'reserved'],
  [actions.reply, 'replied'],
] as const;

describe('B-03', () => {
  rows.forEach(([source, decisions], row) => {
    columns.forEach(([action, effect], column) => {
      const decision = decisions[column];
      it(`B03-${row + 1}${column + 1} ${source} → ${action.kind}`, async () => {
        const { adapter, stored, submit } = fixture();
        if (decision.startsWith('!')) {
          const reason = decision.slice(1);
          expect(prepareOfficeTarget(input(source, action, reason))).toEqual({
            status: 'blocked',
            reason,
          });
          expect(submit).not.toHaveBeenCalled();
          return;
        }

        if (decision === 'Z') {
          const invalid = input(source, action);
          invalid.sourceVersion = '';
          expect(prepareOfficeTarget(invalid)).toMatchObject({
            status: 'blocked',
          });
        } else {
          expect(
            prepareOfficeTarget(input(source, action, 'wrongRelation')),
          ).toEqual({ status: 'blocked', reason: decision });
        }

        const plan = prepare(
          input(source, action, decision === 'Z' ? undefined : decision),
        );
        const result = await applyOfficeTarget(plan, adapter, authorize);
        expect(result).toMatchObject({
          status: 'accepted',
          receipt: { observed: { effect } },
        });
        expect(stored.get(plan.effectKey)).toEqual(receipt(plan));
        expect(submit).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe('H5-Z01 to H5-Z06', () => {
  it('H5-Z01 preserves source document and checks customer, date, path and collisions', async () => {
    const value = input('mail', actions.archive, 'attachment');
    const plan = prepare(value);
    expect(plan.expected).toEqual({
      effect: 'fileCopy',
      attachmentId: 'original-1',
      attachmentVersion: 'document-2',
      path: 'Druckerei/Eingang/2027-01-11-Angebot (2).pdf',
    });
    for (const action of [
      { ...actions.archive, customer: undefined },
      { ...actions.archive, receivedAt: undefined },
      {
        ...actions.archive,
        recipe: { ...actions.archive.recipe, pattern: '{unerlaubt}' },
      },
      {
        ...actions.archive,
        recipe: {
          ...actions.archive.recipe,
          conflict: 'Überspringen',
        } as const,
      },
    ]) {
      expect(prepareOfficeTarget({ ...value, action })).toMatchObject({
        status: 'blocked',
        reason: 'invalidActionDetails',
      });
    }
    const { adapter, check, submit } = fixture();
    check.mockResolvedValueOnce({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      basis: plan.basis,
      existingNames: ['2027-01-11-Angebot.pdf', '2027-01-11-Angebot (2).pdf'],
    });
    await expect(applyOfficeTarget(plan, adapter, authorize)).resolves.toEqual({
      status: 'blocked',
      reason: 'fileConflict',
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('H5-Z02 validates order positions, distinct IDs and exact minor totals', () => {
    const value = input('mail', actions.order, 'verifiedPositions');
    expect(prepare(value).expected).toMatchObject({
      lines: actions.order.lines,
      totalMinor: 375,
      currency: 'EUR',
    });
    for (const action of [
      { ...actions.order, totalMinor: 376 },
      {
        ...actions.order,
        lines: [actions.order.lines[0], actions.order.lines[0]],
        totalMinor: 750,
      },
    ]) {
      expect(prepareOfficeTarget({ ...value, action })).toMatchObject({
        status: 'blocked',
        reason: 'invalidActionDetails',
      });
    }
  });

  it('H5-Z03 proposes a task with the intended owner and deadline and excludes completed work', async () => {
    const plan = prepare(input('mail', actions.recognize));
    expect(plan.expected).toMatchObject({
      effect: 'taskProposal',
      ownerId: 'person-1',
      dueAt: endAt,
      zone,
    });
    const { adapter, check, submit } = fixture();
    check.mockResolvedValueOnce({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      taskState: 'completed',
    });
    await expect(applyOfficeTarget(plan, adapter, authorize)).resolves.toEqual({
      status: 'blocked',
      reason: 'taskNotOpen',
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('H5-Z04 requires a separate authorized send order and checks contact eligibility', async () => {
    const plan = prepare(
      input('missingReply', actions.forward, 'authorizedEscalation'),
    );
    const { adapter, check, submit } = fixture();
    for (const contactState of [
      'blocked',
      'replied',
      'bounced',
      'away',
      'notDue',
      'stale',
      'uncertain',
    ] as const) {
      check.mockResolvedValueOnce({
        status: 'ready',
        sourceVersion: plan.sourceVersion,
        targetVersion: plan.targetVersion,
        basis: plan.basis,
        contactState,
        sendOrderAuthorized: true,
        replyState: 'missing',
      });
      await expect(
        applyOfficeTarget(plan, adapter, authorize),
      ).resolves.toEqual({ status: 'blocked', reason: 'contactIneligible' });
    }
    check.mockResolvedValueOnce({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      basis: plan.basis,
      contactState: 'ready',
      sendOrderAuthorized: false,
      replyState: 'missing',
    });
    await expect(applyOfficeTarget(plan, adapter, authorize)).resolves.toEqual({
      status: 'blocked',
      reason: 'sendOrderUnavailable',
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('H5-Z05 binds calendar and time zone and checks overlap again before submission', async () => {
    const value = input('time', actions.reserve, 'explicitTimeWindow');
    const plan = prepare(value);
    expect(plan.expected).toMatchObject({
      calendarId: 'ziel-1',
      startAt,
      endAt,
      zone,
    });
    expect(
      prepareOfficeTarget({
        ...value,
        action: { ...actions.reserve, endAt: startAt },
      }),
    ).toMatchObject({ status: 'blocked' });
    expect(
      prepareOfficeTarget({
        ...value,
        action: { ...actions.reserve, calendarId: 'other' },
      }),
    ).toEqual({ status: 'blocked', reason: 'calendarMismatch' });
    const { adapter, check, submit } = fixture();
    check.mockResolvedValueOnce({
      status: 'ready',
      sourceVersion: plan.sourceVersion,
      targetVersion: plan.targetVersion,
      basis: plan.basis,
      calendarState: 'busy',
    });
    await expect(applyOfficeTarget(plan, adapter, authorize)).resolves.toEqual({
      status: 'blocked',
      reason: 'calendarConflict',
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it('H5-Z06 verifies the thread and stops on a real or unresolved possible reply', async () => {
    const plan = prepare(
      input('missingReply', actions.reply, 'verifiedThreadAndSendOrder'),
    );
    expect(plan.expected).toMatchObject({
      threadId: 'thread-1',
      sendOrderId: 'dispatch-2',
      recipientIds: ['recipient-2'],
    });
    const { adapter, check, submit } = fixture();
    for (const replyState of ['received', 'uncertain'] as const) {
      check.mockResolvedValueOnce({
        status: 'ready',
        sourceVersion: plan.sourceVersion,
        targetVersion: plan.targetVersion,
        basis: plan.basis,
        contactState: 'ready',
        sendOrderAuthorized: true,
        replyState,
      });
      await expect(
        applyOfficeTarget(plan, adapter, authorize),
      ).resolves.toEqual({ status: 'blocked', reason: 'replyNotMissing' });
    }
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('Target recovery', () => {
  const plan = prepare(input('mail', actions.recognize));

  it('I-02 / V3a reads the stored proposal after response loss without a second submission', async () => {
    const { adapter, stored, submit, read } = fixture({ loseResponse: true });
    read.mockImplementationOnce(async () => ({
      status: 'notAccepted',
      final: true,
    }));
    read.mockRejectedValueOnce(new Error('Read temporarily unavailable'));
    await expect(
      applyOfficeTarget(plan, adapter, authorize),
    ).resolves.toMatchObject({ status: 'uncertain' });
    expect(stored.size).toBe(1);

    const workerReadback = { ...adapter };
    await expect(inspectOfficeTarget(plan, workerReadback)).resolves.toEqual({
      status: 'accepted',
      receipt: receipt(plan),
    });
    await expect(
      applyOfficeTarget(plan, workerReadback, authorize),
    ).resolves.toMatchObject({ status: 'accepted' });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(1);
  });

  it('uses the B1 business key across revisions and concurrent duplicate requests', async () => {
    const value = input('mail', actions.recognize);
    value.run.binding.revision += 1;
    value.run.runId = 'zweiter-lauf';
    const second = prepare(value);
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          'office-b1',
          'effect',
          'mandat-1',
          'fall-1',
          'recognize',
          'ziel-1',
          'vorkommen-1',
        ]),
      )
      .digest('hex');
    expect(second.effectKey).toBe(key);
    expect(plan.effectKey).toBe(key);
    const { adapter, stored } = fixture();
    const results = await Promise.all([
      applyOfficeTarget(plan, adapter, authorize),
      applyOfficeTarget(second, adapter, authorize),
    ]);
    expect(results).toEqual([
      { status: 'accepted', receipt: receipt(plan) },
      { status: 'accepted', receipt: receipt(plan) },
    ]);
    expect(stored.size).toBe(1);
  });

  it('V3b reports confirmed rejection without retrying inside the adapter', async () => {
    const { adapter, stored, submit } = fixture({ rejectSubmission: true });
    await expect(applyOfficeTarget(plan, adapter, authorize)).resolves.toEqual({
      status: 'notAccepted',
      repeatable: true,
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
    const unsafe = { ...adapter, deduplication: 'none' } as const;
    await expect(inspectOfficeTarget(plan, unsafe)).resolves.toEqual({
      status: 'notAccepted',
      repeatable: false,
    });
    await expect(applyOfficeTarget(plan, unsafe, authorize)).resolves.toEqual({
      status: 'blocked',
      reason: 'deduplicationUnavailable',
    });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('V3c blocks another submission when status is unknown or the receipt contradicts the request', async () => {
    const { adapter, read, submit } = fixture();
    read.mockResolvedValueOnce({ status: 'unknown' });
    read.mockResolvedValueOnce({
      status: 'accepted',
      receipt: { ...receipt(plan), mandateId: 'foreign' },
    });
    read.mockResolvedValueOnce({
      status: 'accepted',
      receipt: {
        ...receipt(plan),
        observed: {
          ...actions.recognize,
          effect: 'taskProposal',
          ownerId: 'foreign',
        },
      },
    });
    for (const reason of [
      'acceptanceUnknown',
      'conflictingReceipt',
      'conflictingReceipt',
    ]) {
      await expect(
        applyOfficeTarget(plan, adapter, authorize),
      ).resolves.toEqual({ status: 'uncertain', reason });
    }
    expect(submit).not.toHaveBeenCalled();
  });

  it('rejects a modified effect key before consulting the target', async () => {
    const { adapter, read, submit } = fixture();
    const forged = { ...plan, effectKey: 'foreign-effect' };
    await expect(inspectOfficeTarget(forged, adapter)).resolves.toEqual({
      status: 'blocked',
      reason: 'invalidTargetPlan',
    });
    await expect(
      applyOfficeTarget(forged, adapter, authorize),
    ).resolves.toEqual({
      status: 'blocked',
      reason: 'invalidTargetPlan',
    });
    expect(read).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('V3d checks the authorization again before submission and blocks unconfigured targets', async () => {
    const { adapter, submit } = fixture();
    await expect(
      applyOfficeTarget(plan, undefined, authorize),
    ).resolves.toEqual({ status: 'blocked', reason: 'targetUnavailable' });
    const revoked = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await expect(applyOfficeTarget(plan, adapter, revoked)).resolves.toEqual({
      status: 'blocked',
      reason: 'authorization',
    });
    expect(revoked).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled();
  });
});
