import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { output } from 'zod';
import { OfficeBusinessRecordLinks } from '../../client/components/crm/office-business-record-links.js';
import { PersonalFormulaReports } from '../../client/pages/settings/office-formula-report.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import type { nativeLinks } from '../../server/providers/crm/office-business-records.js';

const request = vi.hoisted(() => vi.fn());
const session = {
  subscribe: () => () => {},
  get: () => ({ data: { user: { id: 'report-reader' } } }),
};
vi.mock('@nocobase/app-client', async (load) => ({
  ...(await load<object>()),
  useService: () => ({ request, useSession: session }),
}));
// The synthetic report reader has no mailbox configured.
vi.mock('../../client/components/crm/mail.js', async (load) => ({
  ...(await load<object>()),
  useMailWorkspaceAccess: () => ({ can: false, loading: false }),
}));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string) => key,
  }),
}));

const profileId = 'c0dd87e8-2104-43c0-9ba7-1cb7ba71f636';
const tableId = '323ce050-5da4-4a2d-b987-32495db95384';
const quantityId = '9cc15958-171e-46c7-b169-da69984c6f28';
const activeId = '2b878b53-1b51-4f20-a887-42039669f717';
const formulaId = 'a4ecb7ac-b76b-4ce8-8172-1c5f677a3e97';
const first = '01676189-6a4e-4e16-9990-4577accd03cb';
const second = 'f7d4022e-fa21-4d58-ae7e-6cc5960b78a0';
const nativeCompany = {
  entity: 'companies' as const,
  id: '4710747c-c753-4bd0-9da2-aa61ff455246',
  name: 'Alpine Logistics',
};
const nativeTask = {
  entity: 'tasks' as const,
  id: '39bab191-8442-491e-8441-a82f1fb27380',
  name: 'Check the packing list',
};
const nativeApproval = {
  entity: 'approvals' as const,
  id: '3d28ccd6-7634-440e-ac2b-d1e093a5069a',
  name: 'Release the shipment',
};
type Original =
  typeof nativeCompany | typeof nativeTask | typeof nativeApproval;

const recordPath = 'systemSettings/officeProfile/businessRecords';
const nativePath = 'systemSettings/officeProfile/nativeRecords';
const nativeLinksPath = 'systemSettings/officeProfile/nativeLinks';
const reportPath = 'systemSettings/officeProfile/formulaResults';
const schemaPath = 'systemSettings/officeProfile/businessRecordSchema';
const relationOptionsPath =
  'systemSettings/officeProfile/businessRelationOptions';
const relationId = 'c0dd87e8-2104-43c0-9ba7-1cb7ba71f637';
const originalTableId = 'ee53bc68-052b-4569-ab17-0d49ce2f3431';
const newTableId = '4c89e417-b522-4564-9da5-27243f6b5143';
const alternativeTableId = '781e50a2-3869-4cca-88a5-0cb27218e5a1';
const relationSources = [
  { id: first, name: 'Old Hamburg', count: 3 },
  { id: second, name: 'Old Berlin', count: 1 },
];
const relationTargets = [
  { id: nativeCompany.id, name: 'North Depot' },
  { id: nativeTask.id, name: 'South Depot' },
  { id: nativeApproval.id, name: 'West Depot' },
];
const archivePath = 'systemSettings/officeFlows/document';
type NativeLinks = output<typeof nativeLinks>;
type Call = {
  path: string;
  method: string;
  json?: object;
  headers?: Record<string, string>;
};

let client: QueryClient;
let canWrite: boolean;
let profileAvailable: boolean;
let conflicts: number;
let revision: number;
let quantityType: string;
let quantityUnit: string | undefined;
let quantityCurrency: string | undefined;
let legacySelection = false;
let selectionApplied = false;
let stableChoice = false;
let selectionTextApplied = false;
let textChoiceEnabled = false;
let textChoiceApplied = false;
let currentRate:
  | import('../../server/providers/crm/office-formula.js').CurrencyRate
  | undefined;
let activeType: string;
let hasRelationField: boolean;
let unresolvedRelationRecords: number | undefined;
let booleanLegacyValue: string | undefined;
let scalarLegacyValue: string | undefined;
let exactUndo:
  | { changedRecords: number; newRecords: number; changedDefaults?: true }
  | undefined;
let relationOptionsAvailable: boolean;
let legacyRelation: boolean;
let legacyRelationDefault = false;
let relationSourceRows: ((typeof relationSources)[number] & {
  defaults?: number;
})[];
let relationTargetRows: typeof relationTargets;
let previousQuantityType: string | undefined;
let accessRevision: string;
let originals: Original[];
let pendingNativeLinks: Promise<{ data: NativeLinks }> | undefined;
let nativeArchive: NativeLinks['archive'];
let additionalNativeLinks: NativeLinks['rows'];
let showIncoming = false;
let rows: {
  id: string;
  name: string;
  revision: number;
  values: Record<string, string | boolean | string[]>;
  native?: Original;
}[];

beforeEach(() => {
  client = new QueryClient();
  canWrite = true;
  profileAvailable = true;
  conflicts = 0;
  exactUndo = undefined;
  revision = 3;
  quantityType = 'Zahl';
  quantityUnit = 'kg';
  quantityCurrency = undefined;
  legacySelection = false;
  selectionApplied = false;
  stableChoice = false;
  selectionTextApplied = false;
  textChoiceEnabled = false;
  textChoiceApplied = false;
  currentRate = undefined;
  activeType = 'Ja/Nein';
  hasRelationField = false;
  unresolvedRelationRecords = undefined;
  booleanLegacyValue = undefined;
  scalarLegacyValue = undefined;
  relationOptionsAvailable = true;
  legacyRelation = false;
  legacyRelationDefault = false;
  relationSourceRows = relationSources;
  relationTargetRows = relationTargets;
  previousQuantityType = undefined;
  accessRevision = 'access';
  originals = [nativeCompany, nativeTask, nativeApproval];
  pendingNativeLinks = undefined;
  nativeArchive = undefined;
  additionalNativeLinks = [];
  showIncoming = false;
  rows = [
    {
      id: first,
      name: 'Shipment one',
      revision: 1,
      values: { [quantityId]: '5', [activeId]: true },
    },
    {
      id: second,
      name: 'Shipment two',
      revision: 1,
      values: { [quantityId]: '7' },
    },
  ];
  request.mockReset();
  request.mockImplementation(async (call: Call) => {
    const [path, query] = call.path.split('?');
    const params = new URLSearchParams(query);
    const recordId = params.get('recordId');
    const targetRows = recordId
      ? rows.filter(({ id }) => id === recordId)
      : rows;
    if (path === 'workspace/accessRevision') return { data: accessRevision };
    if (path === 'systemSettings/officeDirectory')
      return {
        data: profileAvailable ? [{ profileId, name: 'Logistics' }] : [],
      };
    if (path === nativeLinksPath && call.method === 'GET') {
      if (pendingNativeLinks) return pendingNativeLinks;
      return {
        data: {
          rows: [
            ...rows.flatMap((row) =>
              row.native?.id === params.get('id') &&
              row.native.entity === params.get('entity')
                ? [
                    {
                      profileId,
                      profileName: 'Logistics',
                      tableId,
                      tableName: 'Shipments',
                      recordId: row.id,
                      recordName: row.name,
                    },
                  ]
                : [],
            ),
            ...additionalNativeLinks,
          ],
          ...(nativeArchive && { archive: nativeArchive }),
        },
      };
    }
    if (path === archivePath && call.method === 'GET') {
      return {
        data: {
          count: 1,
          rows: [
            {
              category: 'Bestellung',
              number: 'LINKED-01',
              at: '2026-12-27T15:20:00.000Z',
              digest: 'private-test-digest',
              items: [{ position: '01', sku: 'LINKED-ART', quantity: 2 }],
            },
          ],
        },
      };
    }
    if (path === nativePath && call.method === 'GET') {
      const matches = originals.filter(
        ({ entity, name }) =>
          params.get('profileId') === profileId &&
          params.get('entity') === entity &&
          name
            .toLowerCase()
            .includes(params.get('search')?.toLowerCase() ?? ''),
      );
      return {
        data: {
          rows: matches
            .slice(
              (Number(params.get('page')) - 1) * 25,
              Number(params.get('page')) * 25,
            )
            .map(({ id, name }) => ({ id, name })),
          count: matches.length,
          page: Number(params.get('page')),
        },
      };
    }
    if (path === relationOptionsPath && call.method === 'GET') {
      if (!relationOptionsAvailable)
        throw new Error('Unavailable relation options');
      return {
        data: legacyRelationDefault
          ? { sources: [], targets: [], legacyDefaults: true }
          : {
              sources: relationSourceRows,
              targets: relationTargetRows,
              unresolvedRecords: unresolvedRelationRecords,
            },
      };
    }
    if (path === recordPath && call.method === 'GET') {
      return {
        data: {
          profileId,
          schemaRevision: revision,
          tables: [
            { id: tableId, name: 'Shipments' },
            ...(hasRelationField
              ? [
                  { id: originalTableId, name: 'Old depots' },
                  { id: newTableId, name: 'New depots' },
                  { id: alternativeTableId, name: 'Alternative depots' },
                ]
              : []),
          ],
          table: params.has('tableId')
            ? {
                id: tableId,
                name: 'Shipments',
                canWrite,
                fields: [
                  ...(hasRelationField
                    ? [
                        {
                          id: relationId,
                          name: 'Depot',
                          type: 'Beziehung',
                          writable: canWrite,
                          targetTableId: originalTableId,
                        },
                      ]
                    : []),
                  {
                    id: quantityId,
                    name: 'Quantity',
                    type: quantityType,
                    writable: canWrite && !legacySelection,
                    unit: quantityUnit,
                    currency: quantityCurrency,
                    legacySelection:
                      canWrite && legacySelection ? true : undefined,
                    textSelectionAllowed:
                      textChoiceEnabled && quantityType === 'Text'
                        ? true
                        : undefined,
                    choices:
                      textChoiceApplied && quantityType !== 'Text'
                        ? [
                            { id: nativeCompany.id, label: 'North' },
                            { id: nativeTask.id, label: 'South' },
                          ]
                        : stableChoice && quantityType !== 'Text'
                          ? [{ id: nativeCompany.id, label: 'North' }]
                          : undefined,
                  },
                  {
                    id: activeId,
                    name: 'Active',
                    type: activeType,
                    writable: canWrite,
                    choices:
                      activeType === 'Mehrfachauswahl'
                        ? [
                            { id: 'priority', label: 'Priority' },
                            { id: 'cold-storage', label: 'Cold storage' },
                          ]
                        : undefined,
                  },
                  {
                    id: formulaId,
                    name: 'Total weight',
                    type: 'Formel',
                    writable: false,
                  },
                ],
              }
            : undefined,
          incoming:
            showIncoming && recordId === first
              ? {
                  page: 2,
                  more: false,
                  rows: [
                    {
                      tableId,
                      id: second,
                      name: rows[1].name,
                      fields: [{ id: relationId, name: 'Source' }],
                    },
                  ],
                }
              : undefined,
          rows: params.has('tableId') ? targetRows : [],
          count: params.has('tableId') ? targetRows.length : 0,
          page: 1,
        },
      };
    }
    if (path === recordPath && call.method === 'POST') {
      const input = call.json as {
        recordId?: string;
        revision: number;
        name: string;
        values: (typeof rows)[number]['values'];
        native?: Pick<Original, 'entity' | 'id'> | null;
      };
      const previous = rows.find(({ id }) => id === input.recordId);
      const record = {
        id: previous?.id ?? '97646189-6a4e-4e16-9990-4577accd03cb',
        name: input.name,
        revision: input.revision + 1,
        values: { ...previous?.values, ...input.values },
        native: input.native
          ? originals.find(
              ({ entity, id }) =>
                input.native?.entity === entity && input.native.id === id,
            )
          : input.native === null
            ? undefined
            : previous?.native,
      };
      rows = [...rows.filter(({ id }) => id !== record.id), record];
      return { data: { id: record.id, revision: record.revision } };
    }
    if (path === schemaPath) {
      const input = call.json as {
        action: string;
        change?: {
          type?: string;
          kind?: string;
          rate?: typeof currentRate;
          time?: string;
          labels?: string[];
          fixes?: unknown[];
        };
        page?: { index: number };
      };
      if (input.change?.kind === 'selection' || selectionApplied) {
        const restoring =
          input.action === 'undo' || input.action === 'undoPreview';
        if (input.action === 'preview' || input.action === 'undoPreview') {
          return {
            data: {
              schemaRevision: revision,
              affected: 2,
              conflicts,
              selection: { choices: 3, defaults: 2, restoring },
              blockedRows: conflicts
                ? [{ id: first, name: 'Shipment one' }]
                : undefined,
              proof: conflicts ? undefined : 'preview-proof',
            },
          };
        }
        legacySelection = restoring;
        selectionApplied = !restoring;
        return {
          data: { schemaRevision: ++revision, affected: 2, conflicts: 0 },
        };
      }
      if (quantityCurrency) {
        const rate = input.change?.rate ?? currentRate;
        if (
          (input.action === 'preview' || input.action === 'undoPreview') &&
          rate
        ) {
          const restoring = input.action === 'undoPreview';
          return {
            data: {
              schemaRevision: revision,
              affected: 2,
              conflicts: 0,
              currency: {
                rate,
                restoring,
                rounded: restoring ? 0 : 1,
                defaults: 0,
                examples: [
                  restoring
                    ? { before: '4.57', after: '5' }
                    : { before: '5', after: '4.57' },
                ],
              },
              proof: 'preview-proof',
            },
          };
        }
        if (rate && (input.action === 'undo' || input.action === 'apply')) {
          currentRate = rate;
          quantityCurrency = input.action === 'undo' ? rate.from : rate.to;
          revision++;
          return {
            data: { schemaRevision: revision, affected: 2, conflicts: 0 },
          };
        }
      }
      if (legacyRelation && input.action === 'undoPreview') {
        return {
          data: {
            schemaRevision: revision,
            affected: 2,
            conflicts: 1,
            legacyRelation: true,
          },
        };
      }
      if (conflicts === 11) {
        const index = input.page?.index ?? 0;
        return {
          data: {
            schemaRevision: revision,
            affected: 11,
            conflicts,
            page: { index, count: 11, token: 'a'.repeat(64) },
            blockedRows: Array.from({ length: index ? 1 : 10 }, (_, i) => ({
              id:
                '97646189-6a4e-4e16-9990-4577accd03' +
                String(index * 10 + i).padStart(2, '0'),
              name: 'Blocked ' + (index * 10 + i),
            })),
          },
        };
      }
      if (input.action === 'preview' || input.action === 'undoPreview') {
        const relationDefaults =
          input.change?.kind === 'relation'
            ? relationSourceRows.reduce(
                (total, row) => total + (row.defaults ?? 0),
                0,
              )
            : 0;
        const corrected =
          input.change?.kind === 'relation'
            ? (input.change.fixes?.length ?? 0)
            : 0;
        const booleanRequest =
          input.change?.kind === 'type' &&
          input.change.type === 'Ja/Nein' &&
          booleanLegacyValue !== undefined;
        const booleanRepairs = booleanRequest
          ? (input.change?.fixes?.length ?? 0)
          : 0;
        const scalarRequest =
          input.change?.kind === 'type' &&
          input.change.type === 'Zahl' &&
          scalarLegacyValue !== undefined;
        const scalarRepairs = scalarRequest
          ? (input.change?.fixes?.length ?? 0)
          : 0;
        const remaining =
          conflicts - corrected - booleanRepairs - scalarRepairs;
        return {
          data: {
            schemaRevision: revision,
            affected: relationDefaults ? 0 : 2,
            conflicts: remaining,
            exactUndo: input.action === 'undoPreview' ? exactUndo : undefined,
            booleanRepairs: booleanRepairs || undefined,
            scalarRepairs: scalarRepairs || undefined,
            relationRecords:
              input.change?.kind === 'relation' && unresolvedRelationRecords
                ? {
                    unresolved: unresolvedRelationRecords - corrected,
                    corrected: corrected || undefined,
                    normalized: 0,
                    changed: 0,
                    added: 0,
                  }
                : undefined,
            calendar:
              input.change?.kind === 'calendar'
                ? { time: input.change.time }
                : undefined,
            selectionText:
              input.change?.kind === 'selectionText' || selectionTextApplied
                ? { restoring: input.action === 'undoPreview' }
                : undefined,
            textSelection:
              input.change?.kind === 'textSelection' || textChoiceApplied
                ? {
                    restoring: input.action === 'undoPreview',
                    choices: input.change?.labels?.length ?? 2,
                    newRecords: input.action === 'undoPreview' ? 1 : 0,
                  }
                : undefined,
            relationDefaults: relationDefaults
              ? { count: relationDefaults, restoring: false }
              : undefined,
            targetType:
              input.action === 'undoPreview'
                ? previousQuantityType
                : input.change?.type,
            blockedRows: remaining
              ? [
                  {
                    id: first,
                    name: 'Shipment one',
                    ...(scalarRequest && {
                      scalar: {
                        reference: 'f'.repeat(64),
                        revision: 1,
                        before: scalarLegacyValue,
                      },
                    }),
                    ...(booleanRequest && {
                      boolean: {
                        reference: 'e'.repeat(64),
                        revision: 1,
                        before: booleanLegacyValue,
                      },
                    }),
                    ...(unresolvedRelationRecords && {
                      relation: { reference: 'd'.repeat(64), revision: 1 },
                    }),
                  },
                ]
              : undefined,
            proof: remaining ? undefined : 'preview-proof',
          },
        };
      }
      revision++;
      if (input.action === 'undo') {
        quantityType = previousQuantityType ?? quantityType;
        previousQuantityType = undefined;
        selectionTextApplied = false;
        textChoiceApplied = false;
      } else if (input.change?.type) {
        previousQuantityType = quantityType;
        quantityType = input.change.type;
        selectionTextApplied = input.change.kind === 'selectionText';
        textChoiceApplied = input.change.kind === 'textSelection';
      }
      return { data: { schemaRevision: revision, affected: 2, conflicts: 0 } };
    }
    if (path === reportPath) {
      return {
        data: {
          profileId,
          revision,
          rows: ['records', 'allRecords'].includes(params.get('view') ?? '')
            ? targetRows.map((row) => ({
                tableId,
                tableName: 'Shipments',
                fieldId: formulaId,
                fieldName: 'Total weight',
                recordId: row.id,
                recordName: row.name,
                recordRevision: row.revision,
                result: {
                  ok: true,
                  value: '5',
                  unit: 'kg',
                  rounded: false,
                  numerator: '5',
                  denominator: '1',
                },
              }))
            : [],
          count: targetRows.length,
          groups: [],
          canExport: true,
        },
      };
    }
    throw new Error('Unexpected request');
  });
});

afterEach(() => client.clear());

function openReports(query: string) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[`/reports?formulaProfile=${profileId}${query}`]}
      >
        <RouteTreeProvider
          routes={registered}
          access={{ denied: new Set(), loading: false }}
        >
          <PersonalFormulaReports locale='en-US' />
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const registered = [
  '/reports',
  '/mail',
  '/companies/:id',
  '/companies/:id/general',
  '/tasks/:id',
  '/tasks/:id/attachments',
  '/approvals/:id',
  '/companies',
  '/opportunities/:id/:tab',
  '/inbox',
  '/agent-chat/:conversationId',
  '/whatsapp/:conversationId',
  '/settings/general',
].map((path): AppClientRegisteredRoute => ({
  path,
  id: path,
  name: path,
  packageName: 'test',
  auth: 'required',
  authz: 'skip',
  componentLoader: async () => ({ default: () => null }),
}));

function OriginalLocation() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label='CRM location'>{pathname + search + hash}</output>;
}

function openOriginal(path: string, original: Original = nativeCompany) {
  rows[0].native = original;
  const card = (
    <>
      <OriginalLocation />
      <OfficeBusinessRecordLinks entity={original.entity} id={original.id} />
    </>
  );
  const view = (denied: readonly AppClientRegisteredRoute[] = []) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <RouteTreeProvider
          routes={registered}
          access={{ denied: new Set(denied.map(routeKey)), loading: false }}
        >
          <Routes>
            <Route path='/mail' element={card} />
            <Route path='/:entity' element={card} />
            <Route path='/:entity/:id/*' element={card} />
            <Route
              path='/reports'
              element={<PersonalFormulaReports locale='en-US' />}
            />
          </Routes>
        </RouteTreeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const rendered = render(view());
  return (denied: readonly AppClientRegisteredRoute[]) =>
    rendered.rerender(view(denied));
}

it.each([
  [
    nativeCompany.id,
    `/companies/${nativeCompany.id}/general?view=mine#details`,
  ],
  ['different-company', `/companies/${nativeCompany.id}`],
])(
  'returns safely from a linked business record opened at %s',
  async (origin, destination) => {
    const user = userEvent.setup();
    openOriginal(`/companies/${origin}/general?view=mine#details`);
    const group = await screen.findByRole('region', {
      name: 'Linked business records',
    });
    expect(within(group).getByText('Logistics · Shipments')).toBeVisible();
    await user.click(within(group).getByRole('link', { name: 'Shipment one' }));
    const company = await screen.findByRole('link', {
      name: nativeCompany.name,
    });
    expect(company).toHaveAttribute('href', destination);
    await user.click(company);
    expect(await screen.findByLabelText('CRM location')).toHaveTextContent(
      destination,
    );
  },
);

const taskOriginal = '/tasks/' + nativeTask.id;
const exactTaskOpen = 'open=tasks%2F' + nativeTask.id;
const taskPost = (parameters: string) =>
  '/mail?work=inbox&account=box&search=packing%20list&' +
  parameters +
  '&openTab=attachments#selected-message';

it.each([
  ['the exact task', exactTaskOpen, taskPost(exactTaskOpen)],
  ['the wrong task', 'open=tasks%2Fsome-other-task', taskOriginal],
  ['the wrong record type', 'open=companies%2F' + nativeTask.id, taskOriginal],
  ['a repeated exact task', exactTaskOpen + '&' + exactTaskOpen, taskOriginal],
  [
    'conflicting task parameters',
    exactTaskOpen + '&open=tasks%2Fother',
    taskOriginal,
  ],
])(
  'returns from a business record opened in Post with %s',
  async (_case, open, destination) => {
    const user = userEvent.setup();
    openOriginal(taskPost(open), nativeTask);
    await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
    const original = await screen.findByRole('link', { name: nativeTask.name });
    expect(original).toHaveAttribute('href', destination);
    await user.click(original);
    expect((await screen.findByLabelText('CRM location')).textContent).toBe(
      destination,
    );
  },
);

it('returns from a business record to the CRM task when Post navigation is revoked', async () => {
  const user = userEvent.setup();
  const source = taskPost(exactTaskOpen);
  const updateAccess = openOriginal(source, nativeTask);
  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  const original = await screen.findByRole('link', { name: nativeTask.name });
  expect(original).toHaveAttribute('href', source);
  const mail = registered.find((item) => item.path === '/mail');
  if (!mail) throw Error('Missing fixture mail route');
  updateAccess([mail]);
  expect(original).toHaveAttribute('href', taskOriginal);
  await user.click(original);
  expect((await screen.findByLabelText('CRM location')).textContent).toBe(
    taskOriginal,
  );
});

it('withdraws the reverse links while checking changed profile access', async () => {
  openOriginal(`/companies/${nativeCompany.id}`);
  expect(
    await screen.findByRole('link', { name: 'Shipment one' }),
  ).toBeVisible();
  let deny!: (response: { data: { rows: [] } }) => void;
  pendingNativeLinks = new Promise((resolve) => {
    deny = resolve;
  });
  const reads = () =>
    request.mock.calls.filter(([call]) =>
      (call as Call).path.startsWith(nativeLinksPath),
    ).length;
  const prior = reads();
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('office-r14-access-change', { detail: profileId }),
    );
  });
  await waitFor(() => expect(reads()).toBeGreaterThan(prior));
  expect(screen.queryByRole('link', { name: 'Shipment one' })).toBeNull();
  await act(async () => deny({ data: { rows: [] } }));
  expect(
    screen.queryByRole('region', { name: 'Linked business records' }),
  ).toBeNull();
});

it('offers only the available archive for the linked task and drops loaded documents on withdrawal', async () => {
  const user = userEvent.setup();
  nativeArchive = {
    companyId: nativeCompany.id,
    profiles: [
      { profileId, profileName: 'Logistics' },
      {
        profileId: '4e83a585-b804-43b0-b486-9e3f7de91630',
        profileName: 'Unavailable profile',
      },
    ],
  };
  additionalNativeLinks = [
    {
      profileId: '448a4f5c-bf88-4174-9c39-cda8ead20547',
      profileName: 'Dispatch',
      tableId: '7d58486a-3145-454a-8218-dbacbd7400d4',
      tableName: 'Calls',
      recordId: second,
      recordName: 'Shipment two',
    },
  ];
  const expectedArchivePath = `${archivePath}?profileId=${profileId}&companyId=${nativeCompany.id}&entity=tasks&id=${nativeTask.id}&page=1`;
  const archiveReads = () =>
    request.mock.calls
      .map(([call]) => (call as Call).path)
      .filter((path) => path.startsWith(archivePath));
  openOriginal(`/tasks/${nativeTask.id}`, nativeTask);
  expect(
    await screen.findByRole('link', { name: 'Shipment two' }),
  ).toBeVisible();
  const trigger = await screen.findByRole('button', {
    name: 'Local document test archive · Logistics',
  });
  expect(
    screen.getAllByRole('button', { name: /^Local document test archive/u }),
  ).toEqual([trigger]);
  expect(archiveReads()).toEqual([]);
  await user.click(trigger);
  await user.click(
    await screen.findByRole('button', { name: 'Order LINKED-01' }),
  );
  expect(screen.getByText('LINKED-ART')).toBeVisible();
  expect(archiveReads()).toEqual([expectedArchivePath]);

  const listedLinks = [
    {
      profileId,
      profileName: 'Logistics',
      tableId,
      tableName: 'Shipments',
      recordId: first,
      recordName: 'Shipment one',
    },
    ...additionalNativeLinks,
  ];
  let finish!: (response: { data: NativeLinks }) => void;
  pendingNativeLinks = new Promise((resolve) => {
    finish = resolve;
  });
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('office-r14-access-change', { detail: profileId }),
    );
  });
  expect(screen.queryByText('LINKED-ART')).toBeNull();
  await act(async () => finish({ data: { rows: listedLinks } }));
  expect(
    await screen.findByRole('link', { name: 'Shipment one' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', {
      name: 'Local document test archive · Logistics',
    }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Order LINKED-01' })).toBeNull();
  expect(archiveReads()).toEqual([expectedArchivePath]);
});

function postCalls(path: string) {
  return request.mock.calls
    .map(([call]) => call as Call)
    .filter((call) => call.path === path && call.method === 'POST');
}

async function openShipment(
  user: ReturnType<typeof userEvent.setup>,
  action: 'Edit' | 'View',
) {
  const [actions] = await screen.findAllByRole('button', {
    name: 'Actions for Shipment one',
  });
  await user.click(actions);
  await user.click(await screen.findByRole('menuitem', { name: action }));
}

it('requires a business table, submits stable typed patches, and drills a report to one record', async () => {
  const user = userEvent.setup();
  openReports('&formulaView=records');
  const table = await screen.findByRole('combobox', { name: 'Business table' });
  expect(table).toHaveAttribute('data-value', '');
  expect(screen.queryByRole('button', { name: 'Run report' })).toBeNull();
  expect(
    request.mock.calls.some(([call]) => call.path.startsWith(reportPath)),
  ).toBe(false);

  await chooseTransferValue(user, table, tableId);
  expect(await screen.findAllByText('Total weight')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Create record' }));
  const form = screen.getByRole('form', { name: 'Create record' });
  await user.type(
    within(form).getByRole('textbox', { name: 'Name' }),
    'Shipment three',
  );
  await user.type(
    within(form).getByRole('textbox', { name: 'Quantity (kg)' }),
    '12,5',
  );
  await chooseTransferValue(
    user,
    within(form).getByRole('combobox', { name: 'Active' }),
    'false',
  );
  await user.click(within(form).getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Record saved.')).toBeVisible();
  expect(postCalls(recordPath)[0]).toMatchObject({
    headers: { 'Idempotency-Key': expect.stringMatching(/^\d{13}\./u) },
    json: {
      profileId,
      tableId,
      schemaRevision: 3,
      revision: 0,
      name: 'Shipment three',
      values: { [quantityId]: '12,5', [activeId]: false },
    },
  });

  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  expect(
    await screen.findByRole('link', { name: 'All records in this table' }),
  ).toBeVisible();
  await waitFor(() => {
    const reports = request.mock.calls
      .map(([call]) => call.path as string)
      .filter((path) => path.startsWith(reportPath));
    expect(
      new URLSearchParams(reports.at(-1)?.split('?')[1]).get('recordId'),
    ).toBe(first);
  });
  const actions = (
    await screen.findAllByRole('button', { name: 'Actions for Shipment one' })
  )[0];
  await user.click(actions);
  await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  const edit = screen.getByRole('form', { name: 'Edit' });
  expect(
    within(edit).getByRole('textbox', { name: 'Quantity (kg)' }),
  ).toHaveValue('5');
  await chooseTransferValue(
    user,
    within(edit).getByRole('combobox', { name: 'Active' }),
    '',
  );
  await user.click(within(edit).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(postCalls(recordPath)).toHaveLength(2));
  expect(postCalls(recordPath)[1].json).toMatchObject({
    recordId: first,
    revision: 1,
    values: { [activeId]: null },
  });
});

it('saves and clears multi-choice records by stable IDs in field order', async () => {
  activeType = 'Mehrfachauswahl';
  rows[0].values[activeId] = [];
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  const edit = async () => {
    await openShipment(user, 'Edit');
    return within(screen.getByRole('form', { name: 'Edit' }));
  };
  const editor = await edit();
  const choice = (withinForm: typeof editor, name: string) =>
    withinForm.getByRole('checkbox', { name, exact: true });
  await user.click(choice(editor, 'Cold storage'));
  await user.click(choice(editor, 'Priority'));
  await user.click(editor.getByRole('button', { name: 'Save' }));
  await expect.poll(() => postCalls(recordPath).length).toBe(1);
  expect(postCalls(recordPath)[0].json).toMatchObject({
    recordId: first,
    values: { [activeId]: ['priority', 'cold-storage'] },
  });
  const reopened = await edit();
  expect(choice(reopened, 'Priority')).toBeChecked();
  expect(choice(reopened, 'Cold storage')).toBeChecked();
  await user.click(choice(reopened, 'Priority'));
  await user.click(choice(reopened, 'Cold storage'));
  await user.click(reopened.getByRole('button', { name: 'Save' }));
  await expect.poll(() => postCalls(recordPath).length).toBe(2);
  expect(postCalls(recordPath)[1].json).toMatchObject({
    recordId: first,
    values: { [activeId]: [] },
  });
});

it('searches and links a CRM original, preserves it on ordinary edits, and explicitly removes it', async () => {
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  async function saveRecord() {
    const form = screen.getByRole('form', { name: 'Edit' });
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Record saved.')).toBeVisible();
  }

  await openShipment(user, 'Edit');
  await chooseTransferValue(
    user,
    screen.getByLabelText('Original CRM record type'),
    'companies',
  );
  const picker = screen.getByRole('combobox', { name: 'Original CRM record' });
  await user.type(picker, 'Alpine');
  await waitFor(() =>
    expect(
      request.mock.calls.some(([call]) => {
        const [path, query] = (call as Call).path.split('?');
        const params = new URLSearchParams(query);
        return (
          path === nativePath &&
          params.get('search') === 'Alpine' &&
          params.get('page') === '1'
        );
      }),
    ).toBe(true),
  );
  await user.click(
    await screen.findByRole('option', { name: nativeCompany.name }),
  );
  expect(picker).toHaveValue(nativeCompany.name);
  await saveRecord();
  expect(postCalls(recordPath)[0].json).toMatchObject({
    recordId: first,
    native: { entity: nativeCompany.entity, id: nativeCompany.id },
  });

  await openShipment(user, 'View');
  const details = screen.getByRole('region', { name: 'Shipment one' });
  expect(
    within(details).getByRole('link', { name: nativeCompany.name }),
  ).toHaveAttribute('href', `/companies/${nativeCompany.id}`);
  const renamed = 'Alpine Logistics GmbH';
  rows = rows.map((row) =>
    row.native ? { ...row, native: { ...row.native, name: renamed } } : row,
  );
  await act(async () => {
    await client.invalidateQueries({
      predicate: ({ queryKey }) =>
        queryKey.some(
          (key) =>
            typeof key === 'string' &&
            key.startsWith(recordPath) &&
            key.includes('tableId='),
        ),
    });
  });
  expect(await screen.findByRole('link', { name: renamed })).toHaveAttribute(
    'href',
    `/companies/${nativeCompany.id}`,
  );
  const refreshed = screen.getByRole('region', { name: 'Shipment one' });
  await user.click(within(refreshed).getByRole('button', { name: 'Close' }));

  await openShipment(user, 'Edit');
  const selected = screen.getByRole('combobox', {
    name: 'Original CRM record',
  });
  expect(selected).toHaveValue(renamed);
  await chooseTransferValue(
    user,
    screen.getByLabelText('Original CRM record type'),
    'contacts',
  );
  await saveRecord();
  expect(postCalls(recordPath)[1].json).not.toHaveProperty('native');

  await openShipment(user, 'Edit');
  await user.click(screen.getByRole('button', { name: 'Remove CRM link' }));
  await saveRecord();
  expect(postCalls(recordPath)[2].json).toHaveProperty('native', null);
  await openShipment(user, 'View');
  expect(screen.queryByRole('link', { name: renamed })).toBeNull();
});

it.each([nativeTask, nativeApproval])(
  'links a CRM $entity row to its original route',
  async ({ entity, id, name }) => {
    const user = userEvent.setup();
    openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
    await openShipment(user, 'Edit');
    await chooseTransferValue(
      user,
      screen.getByLabelText('Original CRM record type'),
      entity,
    );
    await user.type(
      screen.getByRole('combobox', { name: 'Original CRM record' }),
      name.slice(0, 5),
    );
    await user.click(await screen.findByRole('option', { name }));
    await user.click(
      within(screen.getByRole('form', { name: 'Edit' })).getByRole('button', {
        name: 'Save',
      }),
    );
    expect(await screen.findByText('Record saved.')).toBeVisible();
    expect(postCalls(recordPath)[0].json).toMatchObject({
      recordId: first,
      native: { entity, id },
    });

    await openShipment(user, 'View');
    expect(screen.getByRole('link', { name })).toHaveAttribute(
      'href',
      `/${entity}/${id}`,
    );
  },
);

it('discards the open CRM picker and unsaved selection when its access revision changes', async () => {
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openShipment(user, 'Edit');
  await chooseTransferValue(
    user,
    screen.getByLabelText('Original CRM record type'),
    'tasks',
  );
  const picker = screen.getByRole('combobox', { name: 'Original CRM record' });
  await user.type(picker, 'Check');
  await user.click(
    await screen.findByRole('option', { name: nativeTask.name }),
  );
  expect(picker).toHaveValue(nativeTask.name);
  await user.click(picker);

  originals = originals.filter(({ id }) => id !== nativeTask.id);
  accessRevision = 'access-without-task';
  await act(async () => {
    await client.invalidateQueries({
      predicate: ({ queryKey }) => queryKey.includes('accessRevision'),
    });
  });
  await waitFor(() => expect(picker).not.toBeInTheDocument());
  expect(screen.queryByRole('option', { name: nativeTask.name })).toBeNull();
  expect(postCalls(recordPath)).toHaveLength(0);

  await openShipment(user, 'Edit');
  await chooseTransferValue(
    user,
    screen.getByLabelText('Original CRM record type'),
    'tasks',
  );
  await user.type(
    screen.getByRole('combobox', { name: 'Original CRM record' }),
    'Check',
  );
  expect(await screen.findByText('No matching records.')).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: nativeTask.name })).toBeNull();
});

it('pages blocked rows without offering a schema write', async () => {
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Ganzzahl',
  );

  conflicts = 11;
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  expect(await screen.findByRole('link', { name: 'Blocked 10' })).toBeVisible();
  expect(
    screen.getByRole('list', { name: /Review affected records/ }),
  ).toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(postCalls(schemaPath)[1].json).toMatchObject({
    page: { index: 1, token: 'a'.repeat(64) },
  });
  await user.click(screen.getByRole('button', { name: 'Previous' }));
  expect(await screen.findByRole('link', { name: 'Blocked 0' })).toBeVisible();
});

it('requires a complete dated rate, invalidates a reopened draft and reconfirms the original amounts on undo', async () => {
  const user = userEvent.setup();
  quantityType = 'Währung';
  quantityUnit = undefined;
  quantityCurrency = 'USD';
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  const selectAmount = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Change field structure' }),
    );
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Field' }),
      quantityId,
    );
  };
  await selectAmount();
  const preview = () => screen.getByRole('button', { name: 'Preview impact' });
  expect(preview()).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Set exchange rate' }));
  expect(
    screen.getByRole('combobox', { name: 'Source currency' }),
  ).toHaveAttribute('data-value', 'USD');
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Target currency' }),
    'EUR',
  );
  await user.type(screen.getByLabelText('Rate per unit'), '0.913');
  await user.type(screen.getByLabelText('Rate source'), 'Synthetic reference');
  const confirmRate = screen.getByRole('button', {
    name: 'Confirm exchange rate',
    exact: true,
  });
  expect(confirmRate).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Rate date' }));
  const today = document.querySelector<HTMLElement>(
    `button[data-day="${new Date().toLocaleDateString()}"]`,
  );
  expect(today).not.toBeNull();
  await user.click(today!);
  await user.click(confirmRate);
  await user.click(preview());
  expect(await screen.findByText('5 USD → 4.57 EUR')).toBeVisible();
  expect(screen.getByText('1 record amounts will be rounded.')).toBeVisible();
  const field = screen.getByLabelText('Rate source');
  await user.type(field, ' amended');
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(preview()).toBeDisabled();
  await user.click(confirmRate);
  await user.click(preview());
  await user.click(
    await screen.findByRole('button', { name: 'Confirm change' }),
  );
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  await selectAmount();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(preview());
  expect(await screen.findByText('4.57 EUR → 5 USD')).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'Confirm undo' }));
  await waitFor(() =>
    expect(postCalls(schemaPath).at(-1)?.json).toMatchObject({
      action: 'undo',
      proof: 'preview-proof',
    }),
  );
});

it('lets the user review the exact numeric correction and rejects unrecognized formatting', async () => {
  const user = userEvent.setup();
  quantityType = 'Text';
  quantityUnit = undefined;
  scalarLegacyValue = '1 000,00';
  conflicts = 1;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Zahl',
  );
  const preview = screen.getByRole('button', { name: 'Preview impact' });
  await user.click(preview);
  const correction = await screen.findByRole('textbox', {
    name: 'Confirmed value for Shipment one',
  });
  await user.type(correction, '1 000,00');
  expect(correction).toHaveAttribute('aria-invalid', 'true');
  expect(preview).toBeDisabled();
  await user.clear(correction);
  await user.type(correction, '1000,00');
  expect(preview).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  await user.click(preview);
  expect(
    await screen.findByText('Confirmed value corrections · 1'),
  ).toBeVisible();
  expect(postCalls(schemaPath)[1].json).toMatchObject({
    action: 'preview',
    change: {
      kind: 'type',
      type: 'Zahl',
      fixes: [
        { id: first, value: '1000,00', reference: 'f'.repeat(64), revision: 1 },
      ],
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Review corrections · 1' }),
  );
  expect(screen.getByText('Shipment one → 1000,00')).toBeVisible();
});

it('records a deliberately chosen false value and makes the correction reviewable before writing', async () => {
  const user = userEvent.setup();
  quantityType = 'Text';
  quantityUnit = undefined;
  booleanLegacyValue = ' früher abgelehnt ';
  conflicts = 1;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Ja/Nein',
  );
  const preview = screen.getByRole('button', { name: 'Preview impact' });
  await user.click(preview);
  await chooseTransferValue(
    user,
    await screen.findByRole('combobox', {
      name: 'Confirmed yes/no value for Shipment one',
    }),
    'false',
  );
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  await user.click(preview);
  expect(
    await screen.findByText('Confirmed yes/no corrections · 1'),
  ).toBeVisible();
  expect(postCalls(schemaPath)[1].json).toMatchObject({
    action: 'preview',
    change: {
      kind: 'type',
      type: 'Ja/Nein',
      fixes: [
        { id: first, value: false, reference: 'e'.repeat(64), revision: 1 },
      ],
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Review corrections · 1' }),
  );
  expect(screen.getByText('Shipment one → No')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Confirm change' }));
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  expect(postCalls(schemaPath).at(-1)?.json).toMatchObject({
    action: 'apply',
    change: { fixes: [{ id: first, value: false }] },
  });
});

it('explains why changed earlier values block undo and distinguishes later records', async () => {
  const user = userEvent.setup();
  quantityType = 'Text';
  quantityUnit = undefined;
  previousQuantityType = 'Zahl';
  conflicts = 2;
  exactUndo = { changedRecords: 1, newRecords: 1, changedDefaults: true };
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByText(
      /changed or removed in one previously migrated record/u,
    ),
  ).toBeVisible();
  expect(
    screen.getByText('Field defaults have changed since the migration.'),
  ).toBeVisible();
  expect(
    screen.getByText(/One record gained a value after the migration/u),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm undo' })).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(1);
});

it('offers a separate reviewed path for legacy choices and exact restoration', async () => {
  const user = userEvent.setup();
  quantityType = 'Mehrfachauswahl';
  quantityUnit = undefined;
  legacySelection = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  const select = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Change field structure' }),
    );
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Field' }),
      quantityId,
    );
  };
  await select();
  expect(screen.queryByRole('combobox', { name: 'New field type' })).toBeNull();
  expect(screen.getByText(/linked to their existing choices/)).toBeVisible();
  conflicts = 1;
  const preview = () => screen.getByRole('button', { name: 'Preview impact' });
  await user.click(preview());
  expect(await screen.findByText('Choices to link · 3')).toBeVisible();
  expect(screen.getByText('Profile defaults affected · 2')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  conflicts = 0;
  await user.click(preview());
  await user.click(
    await screen.findByRole('button', { name: 'Confirm change' }),
  );
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  await select();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(preview());
  expect(
    await screen.findByText(
      'The previous selection values will be restored exactly.',
    ),
  ).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'Confirm undo' }));
  expect(postCalls(schemaPath).at(-1)?.json).toMatchObject({
    action: 'undo',
    proof: 'preview-proof',
  });
});

it('requires explicit distinct option labels before proposing a text selection', async () => {
  const user = userEvent.setup();
  quantityType = 'Text';
  quantityUnit = undefined;
  textChoiceEnabled = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  const select = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Change field structure' }),
    );
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Field' }),
      quantityId,
    );
  };
  await select();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Auswahlliste',
  );
  const draft = screen.getByRole('textbox', { name: 'Selection options' });
  const preview = () => screen.getByRole('button', { name: 'Preview impact' });
  await user.type(draft, 'North{enter}north');
  expect(preview()).toBeDisabled();
  await user.clear(draft);
  await user.type(draft, 'North{enter}South');
  await user.click(preview());
  expect(
    await screen.findByText('Field type · Text → Single select'),
  ).toBeVisible();
  await user.type(draft, '{enter}West');
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  await user.clear(draft);
  await user.type(draft, 'North{enter}South');
  await user.click(preview());
  await user.click(
    await screen.findByRole('button', { name: 'Confirm change' }),
  );
  expect(postCalls(schemaPath).at(-1)?.json).toMatchObject({
    action: 'apply',
    change: {
      kind: 'textSelection',
      type: 'Auswahlliste',
      labels: ['North', 'South'],
    },
  });
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  await select();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(preview());
  expect(
    await screen.findByText('New selections will be kept as text · 1'),
  ).toBeVisible();
});

it('offers a reviewed conversion to text for a bound selection and restores its saved type', async () => {
  const user = userEvent.setup();
  quantityType = 'Auswahlliste';
  quantityUnit = undefined;
  stableChoice = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  const select = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Change field structure' }),
    );
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Field' }),
      quantityId,
    );
  };
  await select();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Text',
  );
  expect(screen.getByText(/up to 500 characters/u)).toBeVisible();
  const preview = () => screen.getByRole('button', { name: 'Preview impact' });
  await user.click(preview());
  expect(
    await screen.findByText('Field type · Single select → Text'),
  ).toBeVisible();
  await user.click(
    await screen.findByRole('button', { name: 'Confirm change' }),
  );
  expect(postCalls(schemaPath).at(-1)?.json).toMatchObject({
    action: 'apply',
    change: { kind: 'selectionText', type: 'Text' },
  });
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  await select();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(preview());
  expect(
    await screen.findByText('Field type · Text → Single select'),
  ).toBeVisible();
  expect(
    screen.getByText('The saved choices and their order will be restored.'),
  ).toBeVisible();
});

it('requires a conflict-free schema preview before a confirmed change and undo', async () => {
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Ganzzahl',
  );
  conflicts = 1;
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(await screen.findByText('Conflicts · 1')).toBeVisible();
  const blocked = screen.getByRole('list', { name: /Review affected records/ });
  expect(
    within(blocked)
      .getByRole('link', { name: 'Shipment one' })
      .getAttribute('href'),
  ).toContain('formulaRecord=' + first);
  expect(screen.getByText('Field type · Number → Integer')).toBeVisible();
  expect(screen.getByText(/incompatible with the target type/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  await user.click(within(blocked).getByRole('link', { name: 'Shipment one' }));
  await user.click(
    await screen.findByRole('link', { name: 'All records in this table' }),
  );
  const resumed = await screen.findByRole('button', {
    name: 'Change field structure',
  });
  expect(resumed).toHaveFocus();
  expect(resumed).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByText('Conflicts · 1')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  conflicts = 0;
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  await user.click(
    await screen.findByRole('button', { name: 'Confirm change' }),
  );
  expect(await screen.findByText('Field structure saved.')).toBeVisible();
  expect(postCalls(schemaPath)[2]).toMatchObject({
    headers: { 'Idempotency-Key': expect.stringMatching(/^\d{13}\./u) },
    json: {
      profileId,
      tableId,
      fieldId: quantityId,
      schemaRevision: 3,
      action: 'apply',
      change: { kind: 'type', type: 'Ganzzahl' },
      proof: 'preview-proof',
    },
  });

  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Action' }),
    'undo',
  );
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByText('Field type · Integer → Number'),
  ).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'Confirm undo' }));
  await waitFor(() => expect(postCalls(schemaPath)).toHaveLength(5));
  expect(postCalls(schemaPath)[4].json).toMatchObject({
    profileId,
    tableId,
    fieldId: quantityId,
    schemaRevision: 4,
    action: 'undo',
    proof: 'preview-proof',
  });
});

it.each([
  [
    'Text',
    [
      'Ganzzahl',
      'Dezimalzahl',
      'Zahl',
      'Datum',
      'Datum und Uhrzeit',
      'Ja/Nein',
    ],
    'Datum',
    'Text',
    'Date',
  ],
  ['Datum und Uhrzeit', ['Datum', 'Text'], 'Text', 'Date and time', 'Text'],
  ['Ja / Nein', ['Ja/Nein', 'Text'], 'Text', 'Yes/No (legacy type)', 'Text'],
  [
    'Ja / Nein',
    ['Ja/Nein', 'Text'],
    'Ja/Nein',
    'Yes/No (legacy type)',
    'Yes/No',
  ],
  [
    'Mehrfachauswahl',
    ['Auswahlliste'],
    'Auswahlliste',
    'Multiple select',
    'Single select',
  ],
] as const)(
  'previews a lossless change from %s and offers its exact undo',
  async (source, allowed, target, fromLabel, toLabel) => {
    quantityType = source;
    quantityUnit = undefined;
    const user = userEvent.setup();
    openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
    const openSchema = async () => {
      await user.click(
        await screen.findByRole('button', { name: 'Change field structure' }),
      );
      const field = screen.getByRole('combobox', { name: 'Field' });
      const fields = await openTransferSelect(user, field);
      expect(fields.queryByRole('option', { name: 'Total weight' })).toBeNull();
      await user.keyboard('{Escape}');
      await chooseTransferValue(user, field, quantityId);
    };
    await openSchema();
    const types = screen.getByRole('combobox', { name: 'New field type' });
    const options = await openTransferSelect(user, types);
    expect(
      new Set(
        options
          .getAllByRole('option')
          .map(({ dataset }) => dataset.value)
          .filter(Boolean),
      ),
    ).toEqual(new Set(allowed));
    expect(
      screen.getByText(/every existing value can be preserved/),
    ).toBeVisible();
    await user.keyboard('{Escape}');
    await chooseTransferValue(user, types, target);
    if (source === 'Ja / Nein') {
      const hint = screen.queryByText(/corresponding text values are exactly/);
      if (target === 'Text') expect(hint).toBeVisible();
      else expect(hint).toBeNull();
    }
    expect(postCalls(schemaPath)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Preview impact' }));
    expect(
      await screen.findByText(`Field type · ${fromLabel} → ${toLabel}`),
    ).toBeVisible();
    expect(postCalls(schemaPath)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Confirm change' }));
    expect(await screen.findByText('Field structure saved.')).toBeVisible();
    expect(postCalls(schemaPath)[1].json).toMatchObject({
      action: 'apply',
      change: { kind: 'type', type: target },
      proof: 'preview-proof',
    });
    await openSchema();
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Action' }),
      'undo',
    );
    expect(
      screen.getByText(
        'The preview checks the undo against the field as it stands now.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Preview impact' }));
    expect(
      await screen.findByText(`Field type · ${toLabel} → ${fromLabel}`),
    ).toBeVisible();
    expect(postCalls(schemaPath)[2].json).toMatchObject({
      action: 'undoPreview',
    });
    await user.click(screen.getByRole('button', { name: 'Confirm undo' }));
    await waitFor(() => expect(postCalls(schemaPath)).toHaveLength(4));
    expect(postCalls(schemaPath)[3].json).toMatchObject({
      action: 'undo',
      proof: 'preview-proof',
    });
  },
);

it('preserves measurement units and clears the previous field selection and review when switching fields', async () => {
  const user = userEvent.setup();
  activeType = 'Text';
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  const field = screen.getByRole('combobox', { name: 'Field' });
  await chooseTransferValue(user, field, quantityId);
  const target = () => screen.getByRole('combobox', { name: 'New field type' });
  const numericTargets = await openTransferSelect(user, target());
  expect(numericTargets.queryByRole('option', { name: 'Text' })).toBeNull();
  await user.keyboard('{Escape}');
  expect(
    screen.getByText(
      'The unit kg is preserved when changing between numeric types.',
    ),
  ).toBeVisible();
  await chooseTransferValue(user, target(), 'Ganzzahl');
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByText('Field type · Number → Integer'),
  ).toBeVisible();
  const action = screen.getByRole('combobox', { name: 'Action' });
  await chooseTransferValue(user, action, 'undo');
  await chooseTransferValue(user, field, activeId);
  expect(action).toHaveAttribute('data-value', 'change');
  expect(target()).toHaveAttribute('data-value', '');
  const textTargets = await openTransferSelect(user, target());
  expect(textTargets.getByRole('option', { name: 'Date' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByText('Field type · Number → Integer')).toBeNull();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(1);
});

it('requires a local time and clears the review when that time changes', async () => {
  quantityType = 'Datum';
  const user = userEvent.setup();
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    quantityId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New field type' }),
    'Datum und Uhrzeit',
  );
  const preview = screen.getByRole('button', { name: 'Preview impact' });
  expect(preview).toBeDisabled();
  const time = screen.getByLabelText('Local time');
  fireEvent.change(time, { target: { value: '06:20' } });
  await user.click(preview);
  expect(
    await screen.findByText('Local time for conversion · 06:20'),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Confirm change' })).toBeVisible();
  fireEvent.change(time, { target: { value: '07:20' } });
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(1);
});

it('hides write actions for readers and removes report data when access is withdrawn', async () => {
  canWrite = false;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  expect(await screen.findAllByText('Total weight')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Create record' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Change field structure' }),
  ).toBeNull();
  profileAvailable = false;
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(await screen.findByText('No profile is available.')).toBeVisible();
  expect(screen.queryByText('Total weight')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
});

async function openRelationChange(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: 'Change field structure' }),
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Field' }),
    relationId,
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New target table' }),
    newTableId,
  );
}

async function pickRelationRecord(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  search: string,
  name: RegExp,
) {
  const input = await screen.findByRole('combobox', { name: label });
  await user.click(input);
  await user.clear(input);
  await user.type(input, search);
  await user.click(await screen.findByRole('option', { name }));
}

it('explains why an older relation cannot be undone and returns to deliberate mapping', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  legacyRelation = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  const action = screen.getByRole('combobox', { name: 'Action' });
  await chooseTransferValue(user, action, 'undo');
  await user.keyboard('{Tab}');
  const preview = screen.getByRole('button', { name: 'Preview impact' });
  expect(preview).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(
    await screen.findByText(/original links were not recorded/),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm undo' })).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(1);
  await chooseTransferValue(user, action, 'change');
  expect(screen.queryByText(/original links were not recorded/)).toBeNull();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New target table' }),
    newTableId,
  );
  expect(await screen.findByText('Mappings · 0 of 2')).toBeVisible();
  expect(preview).toBeDisabled();
});

it('explains why a legacy relationship default must be reviewed in the profile', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  legacyRelationDefault = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  expect(
    await screen.findByText(/profile default has no exact record ID/u),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  expect(screen.queryByRole('combobox', { name: 'New record' })).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(0);
});

it('lets the preview identify unresolved legacy relationships without suggesting a name match', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  unresolvedRelationRecords = 1;
  relationSourceRows = [];
  conflicts = 1;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  expect(
    await screen.findByText(/One record has no exact target ID/u),
  ).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'New record' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    within(
      await screen.findByRole('list', { name: 'Review affected records' }),
    ).getByRole('link', { name: 'Shipment one' }),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(postCalls(schemaPath)[0].json).toMatchObject({
    action: 'preview',
    change: { kind: 'relation', mapping: [] },
  });
  await pickRelationRecord(
    user,
    'Confirmed target for the legacy value',
    'north',
    /North Depot/u,
  );
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByText('Explicitly confirmed corrections · 1'),
  ).toBeVisible();
  expect(postCalls(schemaPath)[1].json).toMatchObject({
    action: 'preview',
    change: {
      kind: 'relation',
      fixes: [
        {
          id: first,
          to: nativeCompany.id,
          reference: 'd'.repeat(64),
          revision: 1,
        },
      ],
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Review corrections · 1' }),
  );
  expect(screen.getByText('Shipment one → North Depot')).toBeVisible();
  const confirm = screen.getByRole('button', { name: 'Confirm change' });
  expect(confirm).toBeEnabled();
  await user.click(
    screen.getByRole('button', { name: 'Remove correction for Shipment one' }),
  );
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
});

it('gives a relation used only by profile defaults an explicit selectable mapping', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  relationSourceRows = [{ ...relationSources[0], count: 0, defaults: 2 }];
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  const preview = screen.getByRole('button', { name: 'Preview impact' });
  expect(preview).toBeDisabled();
  await pickRelationRecord(
    user,
    'Current records',
    'Hamburg',
    /Old Hamburg.*Profile defaults · 2/u,
  );
  await pickRelationRecord(user, 'New record', 'North', /North Depot/u);
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  await user.click(preview);
  expect(await screen.findByText('Profile defaults · 2')).toBeVisible();
  expect(screen.getByText('Affected records · 0')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Confirm change' })).toBeVisible();
});

it('maps named records explicitly, prevents duplicate targets, and previews only a complete mapping', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  expect(await screen.findByText('Mappings · 0 of 2')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  expect(postCalls(schemaPath)).toHaveLength(0);
  expect(
    request.mock.calls.some(
      ([call]: [Call]) =>
        call.path ===
        `${relationOptionsPath}?${new URLSearchParams({
          profileId,
          tableId,
          fieldId: relationId,
          schemaRevision: '3',
          targetTableId: newTableId,
        })}`,
    ),
  ).toBe(true);
  await pickRelationRecord(
    user,
    'Current records',
    'hamb',
    /Old Hamburg.*References · 3/,
  );
  await pickRelationRecord(user, 'New record', 'north', /North Depot/);
  expect(screen.getByText('Mappings · 0 of 2')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  expect(screen.getByText('Mappings · 1 of 2')).toBeVisible();
  await pickRelationRecord(user, 'Current records', 'Berl', /Old Berlin/);
  await user.click(screen.getByRole('combobox', { name: 'New record' }));
  const mapped = await screen.findByRole('option', {
    name: /North Depot.*Already mapped/,
  });
  expect(mapped).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Escape}');
  await pickRelationRecord(user, 'New record', 'south', /South Depot/);
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  expect(screen.getByText('Mappings · 2 of 2')).toBeVisible();
  await pickRelationRecord(user, 'New record', 'west', /West Depot/);
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Discard selection' }));
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByRole('button', { name: 'Confirm change' }),
  ).toBeVisible();
  expect(postCalls(schemaPath)[0].json).toMatchObject({
    action: 'preview',
    change: {
      kind: 'relation',
      targetTableId: newTableId,
      mapping: [
        { from: first, to: nativeCompany.id },
        { from: second, to: nativeTask.id },
      ],
    },
  });
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'New target table' }),
    alternativeTableId,
  );
  expect(await screen.findByText('Mappings · 0 of 2')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
});

it('withdraws relation names and confirmed mappings when access changes and an options read fails', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  relationSourceRows = [relationSources[0]];
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  await pickRelationRecord(user, 'Current records', 'hamb', /Old Hamburg/);
  await pickRelationRecord(user, 'New record', 'north', /North Depot/);
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByRole('button', { name: 'Confirm change' }),
  ).toBeVisible();

  relationOptionsAvailable = false;
  accessRevision = 'relation-access-changed';
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('office-r14-access-change', { detail: profileId }),
    );
  });
  await waitFor(() => {
    expect(
      screen.queryByRole('combobox', { name: 'Current records' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
  });
  await openRelationChange(user);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The records for this mapping are currently unavailable.',
  );
  expect(screen.queryByRole('combobox', { name: 'New record' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  relationOptionsAvailable = true;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Mappings · 0 of 1')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Preview impact' })).toBeDisabled();
  expect(postCalls(schemaPath)).toHaveLength(1);
});

it('previews an empty relation only after the options read confirms it is empty', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  relationSourceRows = [];
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  expect(await screen.findByText('Mappings · 0 of 0')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Preview impact' }));
  expect(
    await screen.findByRole('button', { name: 'Confirm change' }),
  ).toBeVisible();
  expect(postCalls(schemaPath)[0].json).toMatchObject({
    action: 'preview',
    change: { kind: 'relation', targetTableId: newTableId, mapping: [] },
  });
});

it('reaches and reviews relation choices beyond the first page, including identical names and an exact ID', async () => {
  const user = userEvent.setup();
  hasRelationField = true;
  const duplicates = Array.from({ length: 82 }, (_, index) => ({
    id: `47564b70-bb2f-4dc5-9dba-${String(index + 1).padStart(12, '0')}`,
    name: 'Central Depot',
  }));
  relationTargetRows = [...duplicates, ...relationTargets];
  const lastDuplicate = duplicates.at(-1)!;
  openReports(`&formulaView=records&formulaBusinessTable=${tableId}`);
  await openRelationChange(user);
  await user.click(
    await screen.findByRole('button', { name: 'Next unmapped source' }),
  );
  expect(screen.getByRole('combobox', { name: 'Current records' })).toHaveValue(
    'Old Hamburg',
  );
  const target = screen.getByRole('combobox', { name: 'New record' });
  await user.type(target, 'central');
  expect(screen.getByText('1–40 of 82')).toBeVisible();
  expect(
    screen.queryByRole('option', {
      name: `Central Depot · ${lastDuplicate.id}`,
    }),
  ).toBeNull();
  await user.keyboard('{PageDown}');
  expect(screen.getByText('41–80 of 82')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Next', exact: true }));
  expect(screen.getByText('81–82 of 82')).toBeVisible();
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  const apply = screen.getByRole('button', { name: 'Apply mapping' });
  expect(apply).toBeEnabled();
  expect(target).toHaveValue(`Central Depot · ${lastDuplicate.id}`);
  await user.click(apply);

  await user.click(
    screen.getByRole('button', { name: 'Next unmapped source' }),
  );
  expect(screen.getByRole('combobox', { name: 'Current records' })).toHaveValue(
    'Old Berlin',
  );
  const nextTarget = screen.getByRole('combobox', { name: 'New record' });
  await waitFor(() => expect(nextTarget).toHaveFocus());
  await user.type(nextTarget, nativeTask.id);
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('{ArrowDown}{Enter}');
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  await user.click(
    screen.getByRole('button', { name: 'Applied mappings · 2' }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Search applied mappings' }),
    'hamburg',
  );
  expect(screen.getByText(`Central Depot · ${lastDuplicate.id}`)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Edit mapping · Old Berlin' }),
  ).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Edit mapping · Old Hamburg' }),
  );
  const editTarget = screen.getByRole('combobox', { name: 'New record' });
  await waitFor(() => expect(editTarget).toHaveFocus());
  expect(editTarget).toHaveValue(`Central Depot · ${lastDuplicate.id}`);
  await pickRelationRecord(user, 'New record', 'north', /North Depot/);
  await user.click(screen.getByRole('button', { name: 'Apply mapping' }));
  expect(screen.getByText('North Depot')).toBeVisible();
  expect(screen.queryByText(`Central Depot · ${lastDuplicate.id}`)).toBeNull();
  expect(postCalls(schemaPath)).toHaveLength(0);
});

it.each([
  '/companies',
  '/opportunities/parent/tasks',
  '/inbox',
  '/agent-chat/thread-one',
  '/whatsapp/thread-two',
])('returns to the exact drawer, filters and anchor on %s', async (path) => {
  const user = userEvent.setup();
  const source = path + '?q=abc&' + exactTaskOpen + '#position';
  openOriginal(source, nativeTask);
  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  const link = await screen.findByRole('link', { name: nativeTask.name });
  expect(link).toHaveAttribute('href', source);
  await user.click(link);
  expect((await screen.findByLabelText('CRM location')).textContent).toBe(
    source,
  );
});
it.each([
  '/settings/general?' + exactTaskOpen,
  '/companies?' + exactTaskOpen + '&open=tasks%2Fother',
  '/mail?' + exactTaskOpen + '&openTab=mail',
  '/mail?' + exactTaskOpen + '&event=first&event=second',
  '/mail?' + exactTaskOpen + '&openTab=attachments&openTab=general',
])(
  'keeps the original and discards an unrelated or ambiguous host %s',
  async (source) => {
    const user = userEvent.setup();
    openOriginal(source, nativeTask);
    await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
    expect(
      await screen.findByRole('link', { name: nativeTask.name }),
    ).toHaveAttribute('href', taskOriginal);
  },
);
it('withdraws a revoked tab, then the original link, without disclosing a new route', async () => {
  const user = userEvent.setup();
  const update = openOriginal(taskPost(exactTaskOpen), nativeTask);
  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  const link = await screen.findByRole('link', { name: nativeTask.name });
  expect(link).toHaveAttribute('href', taskPost(exactTaskOpen));
  update(registered.filter((r) => r.path === '/tasks/:id/attachments'));
  expect(link).toHaveAttribute('href', taskOriginal);
  update(registered.filter((r) => r.path === '/tasks/:id'));
  expect(screen.queryByRole('link', { name: nativeTask.name })).toBeNull();
});

it.each([
  ['2', '2'],
  ['2&formulaPage=3', '1'],
  ['1000001', '1'],
  ['-4', '1'],
])(
  'restores a bounded list page %s and anchor after opening a report',
  async (value, expected) => {
    const user = userEvent.setup();
    openReports(
      '&formulaView=records&formulaBusinessTable=' +
        tableId +
        '&formulaPage=' +
        value +
        '#shipment',
    );
    const link = await screen.findByRole('link', { name: 'Shipment one' });
    expect(link.getAttribute('href')).toMatch(/#shipment$/u);
    await user.click(link);
    const all = await screen.findByRole('link', {
      name: 'All records in this table',
    });
    expect(all.getAttribute('href')).toMatch(/#shipment$/u);
    await user.click(all);
    await screen.findByRole('link', { name: 'Shipment one' });
    const pages = request.mock.calls
      .map(([call]) => call.path as string)
      .filter((path) => path.startsWith(recordPath + '?'))
      .map((path) => new URLSearchParams(path.split('?')[1]))
      .filter((p) => p.has('page') && p.has('tableId'));
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.map((page) => page.get('page'))).toEqual(
      pages.map(() => expected),
    );
  },
);

it('picks an identically named CRM record beyond page one by its own key and returns to the first result on search', async () => {
  const user = userEvent.setup();
  originals = Array.from({ length: 26 }, (_, i) => ({
    ...nativeCompany,
    id: '4710747c-c753-4bd0-9da2-' + String(i + 1).padStart(12, '0'),
  }));
  openReports('&formulaView=records&formulaBusinessTable=' + tableId);
  await openShipment(user, 'Edit');
  await chooseTransferValue(
    user,
    screen.getByLabelText('Original CRM record type'),
    'companies',
  );
  const picker = screen.getByRole('combobox', { name: 'Original CRM record' });
  await user.click(picker);
  await screen.findByRole('option', { name: /000000000001/u });
  await user.keyboard('{PageDown}');
  await screen.findByRole('option', { name: /000000000026/u });
  await user.type(picker, 'Alpine');
  await screen.findByRole('option', { name: /000000000001/u });
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  await user.click(
    await screen.findByRole('option', { name: /000000000026/u }),
  );
  await user.click(
    within(screen.getByRole('form', { name: 'Edit' })).getByRole('button', {
      name: 'Save',
    }),
  );
  await screen.findByText('Record saved.');
  expect(postCalls(recordPath)[0].json).toMatchObject({
    native: { entity: 'companies', id: originals[25].id },
  });
});
it('keeps table search and anchor on a round trip and removes the filter explicitly', async () => {
  const user = userEvent.setup();
  openReports(
    '&formulaView=records&formulaBusinessTable=' +
      tableId +
      '&formulaPage=2#return',
  );
  const find = await screen.findByRole('searchbox', {
    name: 'Search this table',
  });
  await user.type(find, 'Shipment one{Enter}');
  await waitFor(() =>
    expect(
      request.mock.calls.some(([call]) => {
        const params = new URLSearchParams((call as Call).path.split('?')[1]);
        return (
          params.get('search') === 'Shipment one' && params.get('page') === '1'
        );
      }),
    ).toBe(true),
  );
  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  const back = await screen.findByRole('link', {
    name: 'All records in this table',
  });
  expect(back.getAttribute('href')).toContain(
    'formulaListSearch=Shipment+one#return',
  );
  await user.click(back);
  expect(
    await screen.findByRole('searchbox', { name: 'Search this table' }),
  ).toHaveValue('Shipment one');
  await user.click(screen.getByRole('button', { name: 'Clear search' }));
  await waitFor(() =>
    expect(
      screen.getByRole('searchbox', { name: 'Search this table' }),
    ).toHaveValue(''),
  );
});

it('restores applied report filters after a detail without copying thresholds into its link', async () => {
  const user = userEvent.setup();
  openReports('&formulaView=records&formulaBusinessTable=' + tableId);
  await screen.findByRole('link', { name: 'Shipment one' });
  await chooseTransferValue(user, screen.getByLabelText('Result unit'), 'kg');
  await user.type(screen.getByLabelText('Threshold'), '6.75');
  await user.click(screen.getByRole('button', { name: 'Run report' }));
  const detail = await screen.findByRole('link', { name: 'Shipment one' });
  expect(detail.getAttribute('href')).not.toContain('6.75');
  await user.click(detail);
  await user.click(
    await screen.findByRole('link', { name: 'All records in this table' }),
  );
  await screen.findByRole('link', { name: 'Shipment one' });
  expect(screen.getByLabelText('Threshold')).toHaveValue('6.75');
  const reports = request.mock.calls
    .map(([call]) => (call as Call).path)
    .filter((path) => path.startsWith(reportPath));
  const last = new URLSearchParams(reports.at(-1)?.split('?')[1]);
  expect(last.get('unit')).toBe('kg');
  expect(last.get('threshold')).toBe('6.75');
});

it.each([
  '&formulaRecord=' + first,
  '&formulaField=' + formulaId,
  '&formulaView=records',
  '&formulaBusinessTable=' + tableId,
  '&formulaTable=' + tableId,
  '&formulaRecord=',
  '&formulaField=%20',
  '&formulaPage=1&formulaPage=2',
  '&formulaSearch=weight&formulaSearch=total',
])('does not widen invalid cross-table link %s', async (bad) => {
  openReports('&formulaView=allRecords' + bad);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This selection is unavailable',
  );
  expect(
    request.mock.calls.some(([call]) =>
      (call as Call).path.startsWith(reportPath),
    ),
  ).toBe(false);
});

it('uses the cross-table report to open an exact formula and return to the same hit', async () => {
  const user = userEvent.setup();
  openReports('&formulaView=allRecords&formulaSearch=weight');
  const link = await screen.findByRole('link', {
    name: 'Shipments · Shipment two',
  });
  expect(link.getAttribute('href')).toContain(
    'formulaBusinessTable=' + tableId,
  );
  await user.click(link);
  await user.click(
    await screen.findByRole('link', { name: 'Back to the cross-table report' }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('link', { name: 'Shipments · Shipment two' }),
    ).toHaveFocus(),
  );
  expect(screen.getByRole('searchbox')).toHaveValue('weight');
});

it('returns to the exact formula result after reordering across pages', async () => {
  const user = userEvent.setup();
  rows = Array.from({ length: 27 }, (_, i) => ({
    ...rows[0],
    id: '97646189-6a4e-4e16-9990-4577accd03' + String(i).padStart(2, '0'),
    name: 'Record ' + i,
  }));
  openReports('&formulaView=records&formulaBusinessTable=' + tableId);
  await screen.findByRole('link', { name: 'Record 0' });
  await user.click(screen.getAllByRole('button', { name: 'Next' }).at(-1)!);
  const detail = await screen.findByRole('link', { name: 'Record 26' });
  expect(detail.getAttribute('href')).toContain('formulaField=' + formulaId);
  await user.click(detail);
  const back = await screen.findByRole('link', {
    name: 'All records in this table',
  });
  rows.reverse();
  await user.click(back);
  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Record 26' })).toHaveFocus(),
  );
  expect(screen.queryByRole('link', { name: 'Record 0' })).toBeNull();
});

it('keeps the matched formula within its own record and restores the list search', async () => {
  const user = userEvent.setup();
  openReports(
    `&formulaView=records&formulaBusinessTable=${tableId}&formulaRecord=${rows[0].id}&formulaField=${formulaId}&formulaSearch=weight#detail`,
  );
  const latest = () =>
    new URLSearchParams(
      request.mock.calls
        .map(([call]) => (call as Call).path)
        .filter((path) => path.startsWith(reportPath))
        .at(-1)
        ?.split('?')[1],
    );
  await screen.findByText('Total weight');
  expect(latest().get('fieldId')).toBe(formulaId);
  expect(latest().has('search')).toBe(false);
  const all = screen.getByRole('link', {
    name: 'All formulas for this record',
  });
  expect(all.getAttribute('href')).toMatch(/#detail$/u);
  await user.click(all);
  await waitFor(() => expect(latest().has('fieldId')).toBe(false));
  expect(latest().get('recordId')).toBe(rows[0].id);
  await user.click(
    await screen.findByRole('link', { name: 'All records in this table' }),
  );
  await screen.findByRole('link', { name: 'Shipment one' });
  expect(latest().get('search')).toBe('weight');
  expect(latest().has('recordId')).toBe(false);
});

it('finds business links across profiles and restores the original key on a moved page', async () => {
  const user = userEvent.setup();
  openOriginal('/companies/' + nativeCompany.id);
  await user.click(await screen.findByRole('link', { name: 'Shipment one' }));
  const others = Array.from({ length: 22 }, (_, i) => ({
    profileId,
    profileName: 'Other office',
    tableId,
    tableName: 'Other table',
    recordId: '4710747c-c753-4bd0-9da2-' + String(i + 1).padStart(12, '0'),
    recordName: 'Parcel ' + i,
  }));
  pendingNativeLinks = Promise.resolve({
    data: {
      rows: [
        ...others,
        {
          profileId,
          profileName: 'Logistics',
          tableId,
          tableName: 'Shipments',
          recordId: first,
          recordName: 'Renamed shipment',
        },
      ],
    },
  });
  await user.click(
    await screen.findByRole('link', { name: nativeCompany.name }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('link', { name: 'Renamed shipment' }),
    ).toHaveFocus(),
  );
  const filter = screen.getByRole('searchbox', {
    name: 'Search profiles, tables or records',
  });
  await user.type(filter, 'other office');
  expect(screen.queryByText('Renamed shipment')).toBeNull();
  expect(screen.getByText('Parcel 0')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Parcel 10')).toBeVisible();
  await user.clear(filter);
  await user.type(filter, 'shipments');
  expect(screen.getByText('Renamed shipment')).toBeVisible();
  expect(screen.queryByText('Parcel 0')).toBeNull();
});

it('restores a renamed source link by ID on the original incoming page', async () => {
  showIncoming = true;
  const user = userEvent.setup();
  openReports(
    '&formulaView=records&formulaBusinessTable=' +
      tableId +
      '&formulaRecord=' +
      first +
      '&formulaIncomingPage=2',
  );
  await user.click(await screen.findByRole('link', { name: 'Shipment two' }));
  const back = await screen.findByRole('link', {
    name: 'Back to source record',
  });
  expect(back.getAttribute('href')).toContain('formulaIncomingPage=2');
  rows[1].name = 'Updated shipment';
  await user.click(back);
  expect(
    await screen.findByRole('link', { name: 'Updated shipment' }),
  ).toHaveFocus();
});
