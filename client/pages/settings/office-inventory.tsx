import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { useState } from 'react';
import { ChevronRight, Copy, Layers, PencilLine, Plus } from 'lucide-react';
import { kinds, type Kind, type Version } from './office-draft.js';
import { templates } from './office-templates.js';

export function Inventory({
  kind,
  records,
  group,
  select,
  create,
  show,
  profileName,
}: {
  kind: Kind;
  records: Version[];
  group?: number;
  select: (group: number | undefined) => void;
  create: () => void;
  show: (v: Version, copy: boolean) => void;
  profileName: string;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('Alle');
  const [limit, setLimit] = useState(12);
  const [selection, setSelection] = useState<{ v: Version; copy: boolean }>();
  const groups = templates[kinds.indexOf(kind)].groups;
  const titles = [...groups.map((g) => g.title), 'Weitere Abläufe'];
  const category = (v: Version) => {
    const at = groups.findIndex((g) =>
      g.entries.some((e) => e.id === v.definition.recipe?.id),
    );
    if (at >= 0) return at;
    const context = v.definition.sourceSettings?.origin ?? v.definition.event;
    const byTitle = groups.findIndex((g) => context?.startsWith(g.title));
    return byTitle < 0 ? groups.length : byTitle;
  };
  const state = (v: Version) =>
    v.knowledgeReview
      ? 'Prüfung offen'
      : v.active
        ? 'Aktiv'
        : v.sequence
          ? 'Inaktiv'
          : 'Entwurf';
  const results = records.filter(
    (v) =>
      (status === 'Alle' || state(v) === status) &&
      [
        v.definition.name,
        titles[category(v)],
        v.definition.recipe?.values.account,
        state(v),
      ]
        .join(' ')
        .toLocaleLowerCase('de')
        .includes(query.trim().toLocaleLowerCase('de')),
  );
  const rows = results.filter(
    (v) => group === undefined || category(v) === group,
  );
  function reset() {
    setQuery('');
    setStatus('Alle');
    setLimit(12);
  }
  return (
    <>
      <p className='lead'>
        {profileName} · {records.length} gespeicherte Beispiele
      </p>
      {group === undefined && records.length > 0 && (
        <Disclosure>
          <CollapsibleTrigger>Zuletzt gespeichert</CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            {records.slice(0, 5).map((v) => (
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                key={v.flowId}
                data-control-id='logEntry'
                onClick={() => {
                  select(category(v));
                  reset();
                  setLimit(records.length);
                  setSelection({ v, copy: false });
                }}
              >
                {v.definition.name} · V{v.revision}
              </Button>
            ))}
          </CollapsibleContent>
        </Disclosure>
      )}
      <div className='line'>
        <Input
          type='search'
          className='grow'
          data-control-id='filter'
          aria-label='Abläufe filtern'
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(12);
          }}
        />
        <OfficeSelect
          clearable={false}
          options={['Alle', 'Aktiv', 'Entwurf', 'Inaktiv', 'Prüfung offen'].map(
            (id) => ({ id, name: id }),
          )}
          placeholder={''}
          hideLabel
          label='Status'
          data-control-id='status'
          value={status}
          onChange={(next) => {
            setStatus(next);
            setLimit(12);
          }}
        />
      </div>
      {group !== undefined && (
        <div className='line'>
          <OfficeSelect
            clearable={false}
            options={titles.map((name, i) => ({ id: String(i), name }))}
            placeholder={''}
            hideLabel
            label='Kategorie'
            data-control-id='category'
            value={String(group)}
            onChange={(next) => {
              select(Number(next));
              setLimit(12);
            }}
          />
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-inventory-back=''
            onClick={() => {
              select(undefined);
              reset();
            }}
          >
            Alle Gruppen
          </Button>
        </div>
      )}
      {group === undefined && !query ? (
        <div className={'shelves w' + kinds.indexOf(kind)}>
          {titles.map((title, i) => {
            const items = results.filter((v) => category(v) === i);
            if (i === groups.length && !items.length) return null;
            return (
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                key={title}
                className='shelf'
                data-control-id='group'
                data-id={i}
                onClick={() => {
                  select(i);
                  setLimit(12);
                }}
              >
                <span className='scene'>
                  <Layers />
                </span>
                <span className='topic'>
                  <b>{title}</b>
                  <small>
                    {items
                      .slice(0, 2)
                      .map((v) => v.definition.name)
                      .join(' · ') || 'Keine passenden Einträge'}
                  </small>
                </span>
                <span className='totals'>{items.length}</span>
                <ChevronRight />
              </Button>
            );
          })}
        </div>
      ) : !rows.length ? (
        <div className='emptyBox'>
          <h3>Keine Treffer</h3>
          <div className='line'>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-control-id='clearSearch'
              onClick={reset}
            >
              Filter zurücksetzen
            </Button>
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-control-id='newHere'
              className='tint'
              onClick={create}
            >
              <Plus />
              Neu erstellen
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className='lead'>Kopien starten als eigener Entwurf.</p>
          {rows.slice(0, limit).map((v) => (
            <section className='taskRow' key={v.flowId} data-flow={v.flowId}>
              <div className='taskMain'>
                <span className='scene'>
                  <Layers />
                </span>
                <div className='grow'>
                  <div className='taskName'>
                    <h3>
                      <Button
                        variant='ghost'
                        type='button'
                        data-office-action=''
                        data-control-id='jump'
                        onClick={() => show(v, false)}
                      >
                        {v.definition.name}
                      </Button>
                    </h3>
                    <span className={'badge' + (v.active ? ' on' : '')}>
                      {state(v)} · R{v.revision}
                    </span>
                  </div>
                  <p>
                    {titles[category(v)]} · {v.definition.goals.join(' · ')}
                  </p>
                </div>
                <div className='taskActions'>
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    className='editBtn'
                    data-control-id='edit'
                    onClick={() => setSelection({ v, copy: false })}
                  >
                    <PencilLine />
                    Bearbeiten
                  </Button>
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    className='plain'
                    data-control-id='copy'
                    onClick={() => setSelection({ v, copy: true })}
                  >
                    <Copy />
                    Kopieren
                  </Button>
                </div>
              </div>
              {selection?.v.flowId === v.flowId && (
                <div className='line'>
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    data-control-id='original'
                    aria-pressed={!selection.copy}
                    onClick={() => show(v, false)}
                  >
                    Original öffnen
                  </Button>
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    data-control-id='copyMode'
                    aria-pressed={selection.copy}
                    onClick={() => show(v, true)}
                  >
                    Als Kopie öffnen
                  </Button>
                  <Button
                    variant='ghost'
                    type='button'
                    data-office-action=''
                    data-control-id='close'
                    onClick={() => setSelection(undefined)}
                  >
                    Schließen
                  </Button>
                </div>
              )}
            </section>
          ))}
          {rows.length > limit && (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              data-control-id='more'
              onClick={() => setLimit(limit + 12)}
            >
              Weitere anzeigen
            </Button>
          )}
        </>
      )}
    </>
  );
}
