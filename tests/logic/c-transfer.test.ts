import { describe, expect, it } from 'vitest';
import type { Catalog, Label, Profile } from '../../client/c-contract.js';
import {
  inspectTransfer,
  type TransferChoice,
  type TransferResource,
} from '../../client/c-transfer-plan.js';
import {
  blankProfile,
  compareTemplate,
  prepareCopy,
  replaceLabelDependency,
} from '../../client/c-transfer.js';

const label = (id: string, name: string, options?: Partial<Label>): Label => ({
  id,
  name,
  kind: 'field',
  active: true,
  icon: '',
  color: '',
  related: [],
  ...options,
});

const resource = (
  id: string,
  type: string,
  options?: Partial<TransferResource>,
): TransferResource => ({
  id,
  type,
  revision: '1',
  copy: true,
  share: true,
  ...options,
});

describe('C2 transfer planning', () => {
  it('P08-Plan revalidates only the affected mailbox consumer after one replacement is withdrawn', () => {
    const consumers = [
      {
        id: 'inbox',
        requires: [
          {
            id: 'incoming',
            sourceId: 'original-mail',
            type: 'mailbox',
            direction: 'read' as const,
          },
          { id: 'folder', sourceId: 'old-folder', type: 'folder' },
          { id: 'field', sourceId: 'old-field', type: 'quantity', unit: 'mm' },
          {
            id: 'history',
            sourceId: 'old-history',
            type: 'chat',
            optional: true,
          },
        ],
      },
      {
        id: 'drafts',
        requires: [
          {
            id: 'outgoing',
            sourceId: 'original-mail',
            type: 'mailbox',
            direction: 'write' as const,
            role: 'verified-alias',
          },
        ],
      },
      {
        id: 'orders',
        requires: [
          { id: 'orders-mail', sourceId: 'original-mail', type: 'mailbox' },
        ],
      },
      { id: 'chat-reading', requires: [], dependsOn: ['drafts'] },
      { id: 'agent-summary', requires: [], dependsOn: ['chat-reading'] },
    ];
    const choices = new Map<string, TransferChoice>([
      ['incoming', { mode: 'replace', id: 'sales', revision: '1' }],
      ['outgoing', { mode: 'replace', id: 'office', revision: '1' }],
      ['folder', { mode: 'replace', id: 'confirmed-folder', revision: '1' }],
      ['field', { mode: 'replace', id: 'confirmed-field', revision: '1' }],
      ['history', { mode: 'omit' }],
    ]);
    const visible = [
      resource('original-mail', 'mailbox', {
        direction: 'both',
        role: 'verified-alias',
      }),
      resource('sales', 'mailbox', { direction: 'read' }),
      resource('office', 'mailbox', {
        direction: 'write',
        role: 'verified-alias',
      }),
      resource('confirmed-folder', 'folder'),
      resource('confirmed-field', 'quantity', { unit: 'mm' }),
    ];
    const disabled = new Set(['orders']);
    expect(
      inspectTransfer(consumers, visible, choices, new Map(), disabled).map(
        ({ state }) => state,
      ),
    ).toEqual(['ready', 'ready', 'disabled', 'ready', 'ready']);
    const reopened = inspectTransfer(
      consumers,
      visible.filter(({ id }) => id !== 'office'),
      choices,
      new Map(),
      disabled,
    );
    expect(reopened.map(({ state }) => state)).toEqual([
      'ready',
      'open',
      'disabled',
      'open',
      'open',
    ]);
    expect(
      reopened
        .flatMap(({ decisions }) => decisions.map(({ targetId }) => targetId))
        .filter(Boolean),
    ).toEqual(['sales', 'confirmed-folder', 'confirmed-field']);
  });

  it('P08-Plan holds cyclic dependency groups and rejects a replacement with an incorrect direction or type', () => {
    const choices = new Map<string, TransferChoice>([
      ['mail', { mode: 'replace', id: 'write-only', revision: '1' }],
      ['field', { mode: 'replace', id: 'hours', revision: '1' }],
    ]);
    const rows = inspectTransfer(
      [
        { id: 'left', requires: [], dependsOn: ['right'] },
        { id: 'right', requires: [], dependsOn: ['left'] },
        {
          id: 'mail',
          requires: [
            {
              id: 'mail',
              sourceId: 'incoming',
              type: 'mailbox',
              direction: 'read',
            },
          ],
        },
        {
          id: 'quantity',
          requires: [
            { id: 'field', sourceId: 'width', type: 'quantity', unit: 'mm' },
          ],
        },
        { id: 'independent', requires: [] },
      ],
      [
        resource('write-only', 'mailbox', { direction: 'write' }),
        resource('hours', 'quantity', { unit: 'hours' }),
      ],
      choices,
      new Map(),
      new Set(),
    );
    expect(rows.map(({ state }) => state)).toEqual([
      'open',
      'open',
      'open',
      'open',
      'ready',
    ]);
  });

  it('P09-Plan preserves the independent historical selection and withdraws a shared reference', () => {
    const consumers = [
      {
        id: 'historical-copy',
        requires: [
          { id: 'first', sourceId: 'm1', type: 'historical-message' },
          { id: 'attachment', sourceId: 'a1', type: 'attachment' },
        ],
      },
      {
        id: 'shared-reading',
        requires: [
          { id: 'second', sourceId: 'm2', type: 'historical-message' },
        ],
      },
    ];
    const choices = new Map<string, TransferChoice>([
      ['first', { mode: 'copy', id: 'm1', revision: '1' }],
      ['attachment', { mode: 'copy', id: 'a1', revision: '1' }],
      ['second', { mode: 'share', id: 'm2', revision: '1' }],
    ]);
    const ids = new Map([
      ['m1', 'history-1'],
      ['a1', 'history-a1'],
    ]);
    const visible = [
      resource('m1', 'historical-message'),
      resource('a1', 'attachment'),
      resource('m2', 'historical-message'),
    ];
    const after = inspectTransfer(
      consumers,
      visible.slice(0, 2),
      choices,
      ids,
      new Set(),
    );
    expect(after[0].decisions.map(({ targetId }) => targetId)).toEqual([
      'history-1',
      'history-a1',
    ]);
    expect(after[1].decisions[0].state).toBe('open');
    expect(after[1].decisions[0].targetId).toBeUndefined();
  });

  it('X05 opens a true label conflict, accepts an explicit compatible replacement and keeps local data independent', () => {
    const base = [
      label('description', 'Beschreibung', { related: ['required'] }),
      label('required', 'Pflichtfeld'),
    ];
    const local = [
      label('target-description', 'Lokale Beschreibung', {
        related: ['target-required'],
        color: 'copper',
      }),
      label('target-required', 'Pflichtfeld'),
      label('target-replacement', 'Ersatzfeld'),
    ];
    const offered = [
      label('description', 'Neue Beschreibung'),
      label('optional', 'Neues Feld'),
    ];
    const ids = {
      description: 'target-description',
      required: 'target-required',
      optional: 'target-optional',
    };
    const plan = compareTemplate(base, local, offered, ids, new Map());
    expect(plan.changes.map(({ kind }) => kind)).toEqual([
      'changed',
      'removed',
      'added',
    ]);
    expect(plan.conflicts).toEqual([
      expect.objectContaining({
        field: 'name',
        local: 'Lokale Beschreibung',
        offered: 'Neue Beschreibung',
      }),
    ]);
    expect(plan.labels).toContainEqual(
      expect.objectContaining({ id: 'target-description', color: 'copper' }),
    );
    expect(local[0].related).toEqual(['target-required']);

    // The local consumer still expects the removed field after a local change.
    const requiring = [
      ...local,
      label('target-consumer', 'Filter', { related: ['target-required'] }),
    ];
    const selected = compareTemplate(
      base,
      requiring,
      offered,
      ids,
      new Map([[plan.conflicts[0].id, 'local']]),
    );
    expect(selected.conflicts).toEqual([]);
    expect(selected.open).toEqual([
      { id: 'target-consumer', relatedId: 'target-required' },
    ]);
    expect(
      replaceLabelDependency(
        selected.labels,
        base,
        ids,
        'target-consumer',
        'target-required',
        'target-replacement',
      ),
    ).toContainEqual(
      expect.objectContaining({
        id: 'target-consumer',
        related: ['target-replacement'],
      }),
    );
    expect(requiring[3].related).toEqual(['target-required']);
  });

  it('X11-Plan uses independent label IDs and preserves only explicit eligible directory references', () => {
    const source: Profile = {
      ...blankProfile,
      id: 'source',
      revision: 1,
      scope: 'north',
      icon: 'factory',
      color: 'copper',
      accounts: ['source-account'],
      domains: ['source.example'],
      companies: ['common', 'south-company'],
      labels: [
        label('first', 'Gleich'),
        label('second', 'Gleich', { related: ['first'] }),
      ],
    };
    const catalog: Catalog = {
      profiles: [source],
      scopes: [{ id: 'north', name: 'Nord' }],
      accounts: [{ id: 'source-account', name: 'Shared connection' }],
      companies: [
        { id: 'common', name: 'Gleich', scope: 'north' },
        { id: 'south-company', name: 'Gleich', scope: 'south' },
      ],
      contacts: [],
    };
    const target = { ...blankProfile, scope: 'north', name: ' Neues Profil ' };
    const ids = { first: 'new-first', second: 'new-second' };
    const chosen = {
      labels: ['first', 'second'],
      companies: ['common'],
      contacts: [],
    };
    const result = prepareCopy(target, source, chosen, catalog, ids, true);
    expect(result).toMatchObject({
      invalid: false,
      open: [],
      profile: {
        id: '',
        revision: 0,
        name: 'Neues Profil',
        draft: true,
        color: 'copper',
        icon: 'factory',
        companies: ['common'],
        accounts: [],
        domains: [],
        labels: [
          { id: 'new-first', related: [] },
          { id: 'new-second', related: ['new-first'] },
        ],
      },
    });
    expect(
      prepareCopy(
        target,
        source,
        { ...chosen, companies: ['south-company'] },
        catalog,
        ids,
        true,
      ).invalid,
    ).toBe(true);
    expect(
      prepareCopy(
        target,
        source,
        chosen,
        { ...catalog, companies: [] },
        ids,
        true,
      ).invalid,
    ).toBe(true);
    expect(source.labels[1].related).toEqual(['first']);
  });
});
