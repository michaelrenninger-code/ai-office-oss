import { mappingLabel } from './office-mapping-label.js';
import { mappingOptions } from './office-mapping-options.js';
import { MappingChoiceCard, MappingPath } from './office-mapping-path.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { OfficeDialog } from '#components/office/office-dialog';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import type { useOfficeProfile } from './use-office-profile.js';
import { useRef, useState } from 'react';
import { createUuid } from '@nocobase/app-client';
import type { Definition } from './office-draft.js';
import type { TableChoice } from './office-flows.js';
import type { Table } from './use-office-profile.js';
export function Mapping({
  d,
  patch,
  tables,
  custom,
  proof,
}: {
  d: Definition;
  patch: (p: Partial<Definition>) => void;
  tables: TableChoice[];
  custom: Table[];
  proof: boolean;
}) {
  const { text, language } = useCrmText();
  const copy = (german: string, english: string) =>
    !language || language.startsWith('de') ? german : english;
  const [ids, setIds] = useState(() => d.mapping.map(() => createUuid()));
  const [tableIds, setTableIds] = useState<Record<string, string>>({});
  const menu = mappingOptions(tables, custom, proof);
  const first = d.mapping[0] ?? { table: '', field: '', source: '' };
  const selectedTable = menu.choice('table', first, tableIds[ids[0]]);
  const target = selectedTable?.value ?? '';
  const current = custom.find((t) => t.id === selectedTable?.tableId);
  function row(index: number, change: Partial<Definition['mapping'][number]>) {
    patch({
      mapping: d.mapping.map((m, i) => (i === index ? { ...m, ...change } : m)),
    });
  }
  return (
    <div className='r-advice' data-dev-mapping=''>
      <OfficeSelect
        label={copy(
          'Zieltabelle für alle Zuordnungen',
          'Target table for all mappings',
        )}
        placeholder='Bitte wählen'
        value={selectedTable?.id ?? ''}
        options={menu
          .options('table', first)
          .map(({ id, value }) => ({ id, name: value }))}
        onChange={(id) => {
          const change = menu.change('table', id, first);
          if (change) {
            setTableIds(Object.fromEntries(ids.map((rowId) => [rowId, id])));
            patch({ mapping: d.mapping.map((m) => ({ ...m, ...change })) });
          }
        }}
        data-r9-control='Dev12.field.target'
        data-dfield='target'
      />
      {current && (
        <p>
          Schlüssel ·{' '}
          {current.fields
            .filter((f) => current.key?.includes(f.id))
            .map((f) => f.name)
            .join(' + ') || 'Kein Schlüssel'}{' '}
          · Konflikt · {current.conflict ?? 'Rückfrage'}
        </p>
      )}
      {d.mapping.map((m, i) => {
        const rowId = ids[i];
        const tableId = tableIds[rowId];
        return (
          <fieldset key={rowId}>
            <legend>Zuordnung {i + 1}</legend>
            <MappingPath>
              {(['source', 'table', 'field'] as const).map((side) => {
                const label = {
                  source: copy('Quellspalte', 'Source column'),
                  table: copy('Zieltabelle', 'Target table'),
                  field: copy('Zielspalte', 'Target column'),
                }[side];
                const selected = menu.choice(side, m, tableId);
                const control =
                  'mapping.' + i + (side === 'source' ? '.from' : '.id');
                function select(value: string) {
                  const change = menu.change(side, value, m, tableId);
                  if (!change) return;
                  if (side === 'table')
                    setTableIds({ ...tableIds, [rowId]: value });
                  row(i, change);
                }
                return (
                  <MappingChoiceCard
                    key={side}
                    side={side}
                    label={label}
                    row={m}
                    tableId={tableId}
                    menu={menu}
                    tables={tables}
                    copy={copy}
                    onChange={select}
                  >
                    {side !== 'table' && (
                      <OfficeSelect
                        className='office-mapping-native'
                        label={label + ' · ' + copy('Liste', 'List')}
                        placeholder='Bitte wählen'
                        value={selected?.id ?? ''}
                        options={menu
                          .options(side, m, tableId)
                          .map((option) => ({
                            id: option.id,
                            name: option.ref
                              ? option.value
                              : mappingLabel(
                                  tables,
                                  text,
                                  side,
                                  option.value,
                                  m.table,
                                ),
                          }))}
                        onChange={select}
                        hideLabel
                        data-dfield={control}
                        data-r9-control={'Dev12.field.' + control}
                      />
                    )}
                    {side === 'source' &&
                      proof &&
                      m.source === 'Musterbeleg A-9.Wunschposition 02' && (
                        <MappingProof
                          key={d.profileId}
                          profileId={d.profileId}
                        />
                      )}
                  </MappingChoiceCard>
                );
              })}
            </MappingPath>
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              disabled={d.mapping.length === 1}
              data-dev='unmap'
              data-r9-control='Dev12.unmap'
              onClick={() => {
                setIds(ids.filter((_, j) => j !== i));
                patch({ mapping: d.mapping.filter((_, j) => j !== i) });
              }}
            >
              Zuordnung entfernen
            </Button>
          </fieldset>
        );
      })}
      <Button
        variant='ghost'
        data-office-action=''
        type='button'
        data-dev='map'
        data-r9-control='Dev12.map'
        disabled={d.mapping.length >= 100}
        onClick={() => {
          const id = createUuid();
          setIds([...ids, id]);
          if (selectedTable)
            setTableIds({ ...tableIds, [id]: selectedTable.id });
          patch({
            mapping: [...d.mapping, { source: '', table: target, field: '' }],
          });
        }}
      >
        Zuordnung ergänzen
      </Button>
    </div>
  );
}

function MappingProof({ profileId }: { profileId: string }) {
  type Profile = NonNullable<ReturnType<typeof useOfficeProfile>['data']>;
  const api = useCrmApi();
  const [showing, setShowing] = useState(false);
  function closeProof() {
    ++sequence.current;
    setShowing(false);
    setDetail(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  const trigger = useRef<HTMLButtonElement>(null);
  const [detail, setDetail] = useState<Profile['proof'] | null>();
  const sequence = useRef(0);
  async function show() {
    const token = ++sequence.current;
    setDetail(undefined);
    setShowing(true);
    try {
      const { data } = await api<{ data: Profile }>(
        'systemSettings/officeProfile?profileId=' +
          encodeURIComponent(profileId),
        'GET',
      );
      if (token === sequence.current)
        setDetail(
          data.profileId === profileId &&
            data.proof?.kind === 'proposal' &&
            data.proof.original.documentId === 'A-9'
            ? data.proof
            : null,
        );
    } catch {
      if (token === sequence.current) setDetail(null);
    }
  }
  return (
    <>
      <Button
        variant='ghost'
        data-office-action=''
        ref={trigger}
        type='button'
        onClick={() => void show()}
      >
        Beleg ansehen
      </Button>
      <OfficeDialog
        open={showing}
        close={closeProof}
        aria-label='Wunschposition 02'
      >
        {detail ? (
          <>
            <strong>
              {detail.original.documentId} · {detail.original.location}
            </strong>
            <p>
              {detail.original.messageId} · {detail.orderId}
            </p>
            <p>
              Wunsch · {detail.target.value} · Bestätigung ·{' '}
              {detail.confirmedDate}
            </p>
          </>
        ) : (
          <p role='status'>
            {detail === null
              ? 'Beleg nicht verfügbar. Zugriff prüfen.'
              : 'Beleg wird geprüft …'}
          </p>
        )}
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          onClick={() => closeProof()}
        >
          Zurück zur Zuordnung
        </Button>
      </OfficeDialog>
    </>
  );
}
