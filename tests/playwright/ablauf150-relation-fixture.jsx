import '../../client/styles.css';
import { useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { BusinessRecords } from '../../client/pages/settings/office-business-records.js';
import de from '../../client/locales/de-DE.ts';

const id = (number) =>
  '52564b70-bb2f-4dc5-9dba-' + String(number).padStart(12, '0');
const profileId = id(1);
const [tableId, oldId, targetId, fieldId] = [2, 3, 4, 5].map(id);
const table = {
  id: tableId,
  name: 'Lieferübersicht',
  canWrite: true,
  fields: [
    {
      id: fieldId,
      name: 'Versandlager',
      type: 'Beziehung',
      writable: true,
      targetTableId: oldId,
    },
  ],
};
const noteId = id(8);
const depotTable = {
  id: oldId,
  name: 'Bisherige Lager',
  canWrite: false,
  fields: [
    {
      id: noteId,
      type: 'Text',
      writable: false,
      name: 'SehrLangeFachlicheLagerbezeichnungOhneLeerstellen',
    },
  ],
};
const tables = [table, depotTable, { id: targetId, name: 'Neue Lager' }];
const oldDepot = { id: id(6), name: 'Bisherige Nordrampe', count: 1 };
const newDepots = Array.from({ length: 42 }, (_, index) => ({
  id: id(10 + index),
  name: new URLSearchParams(location.search).has('long')
    ? 'Zentrallager der regionalen Lieferkooperation Nord · ' +
      (index < 2 ? 'Eingang Ost' : 'Eingang West')
    : 'Neues Zentrallager',
}));
const delivery = {
  id: id(100),
  name: 'Lieferung A',
  revision: 1,
  values: { [fieldId]: oldDepot.id },
};
const depot = {
  id: oldDepot.id,
  name: oldDepot.name,
  revision: 1,
  values: {
    [noteId]:
      'SynthetischeQuellenbezeichnungMitBewusstLangemZusammenhängendemWert'.repeat(
        2,
      ),
  },
};
const scenario = new URLSearchParams(location.search).get('scenario');
window.writes = [];

export function Fixture() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(search);
  const selectedTable = params.get('formulaBusinessTable') ?? tableId;
  const recordId = params.get('formulaRecord') ?? undefined;
  const link = (record, nextTable = selectedTable) => {
    const next = new URLSearchParams(search);
    next.set('formulaBusinessTable', nextTable);
    if (record) next.set('formulaRecord', record);
    else next.delete('formulaRecord');
    return '?' + next.toString();
  };
  const accessGeneration = useRef(0);
  return (
    <div className='mx-auto grid max-w-6xl min-w-0 gap-4 p-4'>
      <BusinessRecords
        profileId={profileId}
        user='local'
        locale='de-DE'
        accessGeneration={accessGeneration}
        tableId={selectedTable}
        recordId={recordId}
        selectTable={(nextTable) => navigate(link(undefined, nextTable))}
        recordLink={link}
        renderReport={() => null}
      />
    </div>
  );
}

const session = () => ({
  data: { user: { id: 'local' }, session: { id: 'local' } },
});
await renderWithApp(
  <AuthenticationProvider>
    <Fixture />
  </AuthenticationProvider>,
  {
    route: location.pathname + location.search,
    locale: 'de-DE',
    namespace: 'crm',
    application: { namespace: 'crm', resources: de },
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
    fetch: answerApi(({ method, path, query, json }) => {
      const endpoint = 'systemSettings/officeProfile/';
      if (method === 'GET') {
        if (path === 'workspace/accessRevision') return { data: 'local' };
        if (path === endpoint + 'businessRecords') {
          const picked = tables.find(({ id }) => id === query?.tableId);
          if (
            (scenario === 'record-denied' && picked) ||
            (scenario === 'lookup-denied' && picked?.id === oldId)
          )
            return Response.json(
              { error: { message: 'Synthetic access withdrawn' } },
              { status: 403 },
            );
          const rows =
            !picked || scenario === 'empty'
              ? []
              : (picked.id === oldId
                  ? scenario === 'twins'
                    ? [depot, { ...depot, id: id(113) }]
                    : [depot]
                  : [delivery]
                ).filter(
                  (row) =>
                    (!query?.recordId || row.id === query.recordId) &&
                    (!query?.search || row.name.includes(query.search)),
                );
          return {
            data: {
              profileId,
              schemaRevision: 3,
              page: 1,
              count: rows.length,
              table: picked,
              tables,
              rows,
              related:
                query?.recordId === delivery.id
                  ? [
                      {
                        id: depot.id,
                        name: depot.name,
                        tableId: oldId,
                        fieldId,
                      },
                    ]
                  : [],
              incoming:
                query?.recordId === depot.id
                  ? {
                      rows: [
                        {
                          id: delivery.id,
                          tableId,
                          name: delivery.name,
                          fields: [{ id: fieldId, name: 'Versandlager' }],
                        },
                      ],
                      page: 1,
                      more: false,
                    }
                  : undefined,
            },
          };
        }
        if (path === endpoint + 'businessRelationOptions') {
          if (scenario === 'denied')
            return Response.json(
              { error: { message: 'Synthetic access withdrawn' } },
              { status: 403 },
            );
          return {
            data: {
              sources: scenario === 'filled' ? [oldDepot] : [],
              targets: newDepots,
              unresolvedRecords: scenario === 'legacy' ? 1 : undefined,
            },
          };
        }
      }
      if (
        method === 'POST' &&
        path === endpoint + 'businessRecordSchema' &&
        json.action === 'preview'
      ) {
        const remaining =
          scenario === 'legacy' && !json.change.fixes?.length ? 1 : 0;
        return {
          data: {
            schemaRevision: 3,
            affected: scenario === 'empty' ? 0 : 1,
            conflicts: remaining,
            relationRecords:
              scenario === 'legacy'
                ? {
                    unresolved: remaining,
                    corrected: remaining ? undefined : 1,
                    normalized: 0,
                    changed: 0,
                    added: 0,
                  }
                : undefined,
            blockedRows: remaining
              ? [
                  {
                    id: delivery.id,
                    name: delivery.name,
                    relation: { reference: 'd'.repeat(64), revision: 1 },
                  },
                ]
              : undefined,
            proof: remaining ? undefined : 'a'.repeat(64),
          },
        };
      }
      if (method === 'POST') window.writes.push({ path, json });
      throw Error(method + ' ' + path);
    }),
  },
);
