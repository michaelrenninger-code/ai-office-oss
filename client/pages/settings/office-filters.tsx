import {Button} from '#components/ui/button';
import {OfficeDialog} from '#components/office/office-dialog';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Input} from '#components/ui/input';
import {Checkbox} from '#components/ui/checkbox';
import { useState } from 'react';
import type { Row } from './office-sales-data.js';
import type { Columns } from './office-sales-data.js';
import { matches } from './office-sales-data.js';
export function Filters({
  heads,
  rows,
  cols,
  apply,
}: {
  heads: string[];
  rows: Row[];
  cols: Columns;
  apply: (c: Columns) => void;
}) {
  const [showing,setShowing]=useState(false);
  const [index, setIndex] = useState(0),
    [search, setSearch] = useState(''),
    [draft, setDraft] = useState<Columns>({});
  const counts = new Map<string, number>();
  for (const r of rows) {
    const v = r.cells[index];
    counts.set(v, (counts.get(v) ?? 0) + Number(matches(r, draft, index)));
  }
  for (const v of draft[index] ?? []) if (!counts.has(v)) counts.set(v, 0);
  const choose = (i: number) => {
    setIndex(i);
    setSearch('');
  };
  const open = (i: number) => {
    choose(i);
    setDraft(cols);
    setShowing(true);
  };
  const active = (i: number) =>
    cols[i]?.length ? ' (' + cols[i].length + ')' : '';
  const selected = draft[index] ?? [];
  return (
    <>
      <div className='sx-columns'>
        {heads.map((h, i) => (
          <Button variant='ghost' type='button' data-office-action=''
            key={h}
            aria-pressed={!!cols[i]?.length}
            onClick={() => open(i)}
          >
            {h}
            {active(i)}
          </Button>
        ))}
      </div>
      <Button variant='ghost' type='button' data-office-action='' className='sx-filter-all' onClick={() => open(0)}>
        Alle Filter ({Object.values(cols).flat().length})
      </Button>
      <OfficeDialog open={showing} close={()=>setShowing(false)} aria-label='Spaltenfilter' className='sx-filter' >
        <h3>Spaltenfilter</h3>
        <OfficeSelect
          label='Spalte'
          placeholder='—'
          value={String(index)}
          options={heads.map((name, i) => ({ id: String(i), name }))}
          onChange={(id) => choose(Number(id))}
          required
          hideLabel
        />
        <Input
          type='search'
          aria-label='Werte suchen'
          placeholder='Werte suchen'
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div>
          {Array.from(counts)
            .filter(([v]) =>
              (v || 'Leer').toLowerCase().includes(search.toLowerCase()),
            )
            .sort(([a], [b]) => a.localeCompare(b, 'de'))
            .map(([v, n]) => (
              <label key={v}>
                <Checkbox

                  checked={selected.includes(v)}
                  onCheckedChange={(checkedNow) =>
                    setDraft({
                      ...draft,
                      [index]: checkedNow
                        ? [...selected, v]
                        : selected.filter((x) => x !== v),
                    })
                  }
                />
                {v || 'Leer'} ({n})
              </label>
            ))}
        </div>
        <footer>
          <Button variant='ghost' type='button' data-office-action='' onClick={() => setDraft({ ...draft, [index]: [] })}>
            Feld löschen
          </Button>
          <Button variant='ghost' type='button' data-office-action='' onClick={() => setShowing(false)}>Abbrechen</Button>
          <Button variant='ghost' type='button' data-office-action=''
            className='sx-action'
            onClick={() => {
              apply(draft);
              setShowing(false);
            }}
          >
            Anwenden
          </Button>
        </footer>
      </OfficeDialog>
    </>
  );
}
