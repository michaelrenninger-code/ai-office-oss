import {Checkbox} from '#components/ui/checkbox';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import { useRef, useState } from 'react';
import { topics } from './office-topics.js';
import { fieldError, specFor } from './office-field-data.js';
type Row = Record<string, string>;
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
function inspect(file: unknown, profile: string) {
  if (
    !record(file) ||
    file.version !== 1 ||
    file.profile !== profile ||
    !record(file.settings) ||
    Object.keys(file).some(
      (k) => !['version', 'profile', 'settings'].includes(k),
    )
  )
    throw Error();
  const rows: { area: number; values: Row }[] = [];
  for (const [key, data] of Object.entries(file.settings)) {
    if (!/^[1-8]\.[01](?:\.[a-f0-9]{12})?$/u.test(key) || !record(data))
      throw Error();
    const area = Number(key[0]);
    const allowed = area !== 6 && key[2] === '1';
    const fields = allowed
      ? topics[area][1].groups.flatMap(([, ...items]) =>
          items.map((item) => item.split('|')[0]),
        )
      : [];
    const values: Row = {};
    for (const [field, value] of Object.entries(data)) {
      if (
        typeof value !== 'string' ||
        value.length > 8000 ||
        /^(constructor|prototype|__proto__)$/iu.test(field) ||
        /schlüssel|token|password|passwort|secret|credential|zugangsdaten/iu.test(
          field,
        ) ||
        /system\.settings\.(?:auditor|designer)/iu.test(value)
      )
        throw Error();
      if (!allowed || !fields.includes(field)) continue;
      if (
        ![3, 4].includes(area) &&
        ![
          'Name des Eintrags',
          'Anbieter',
          'Beschreibung',
          'Schwelle in Prozent',
          'Kontoname',
        ].includes(field)
      )
        continue;
      const options = specFor(area, field)?.choices;
      if (
        value &&
        ((options?.length && !options.includes(value)) ||
          fieldError(field, value))
      )
        throw Error();
      if (value) values[field] = value;
    }
    if (allowed && Object.keys(values).length) rows.push({ area, values });
  }
  if (!rows.length || rows.length > 80) throw Error();
  return rows;
}
export function ImportSettings({
  profile,
  apply,
}: {
  profile: string;
  apply: (rows: ReturnType<typeof inspect>) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [rows, setRows] = useState<ReturnType<typeof inspect>>([]);
  const [message, setMessage] = useState('');
  const sequence = useRef(0);
  async function read(file?: File) {
    const request = ++sequence.current;
    setRows([]);
    setMessage('');
    if (!file) return;
    try {
      if (file.size > 3000000) throw Error();
      const data = inspect(JSON.parse(await file.text()), profile);
      if (sequence.current === request) setRows(data);
    } catch {
      if (sequence.current === request)
        setMessage(
          'Datei, Profil oder Werte ungültig. Keine Entwürfe übernommen.',
        );
    }
  }
  return (
    <>
      <label>
        <Checkbox

          checked={enabled}
          onCheckedChange={(checkedNow) => {
            setEnabled(checkedNow);
            void read();
          }}
        />
        Eigene Sicherung als neue Entwürfe laden
      </label>
      <Input
        type='file'
        aria-label='Sicherungsdatei'
        disabled={!enabled}
        data-control-id='import'
        data-r9-control='import'
        accept='.json'
        onChange={(e) => {
          void read(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {rows.length > 0 && (
        <div className='note'>
          <p>
            Neue Entwürfe für {profile}. Bestehende Einträge bleiben erhalten.
            Zugänge, Berechtigungen, Abläufe und Freigaben werden nicht
            übertragen.
          </p>
          {rows.map(({ area, values }, i) => (
            <Disclosure key={area + '-' + String(i + 1)}>
              <CollapsibleTrigger>
                {topics[area][1].title} ·{' '}
                {values['Name des Eintrags'] || 'Entwurf'}
              </CollapsibleTrigger><CollapsibleContent keepMounted>
              {Object.entries(values).map(([field, v]) => (
                <p key={field}>
                  {field} · {v}
                </p>
              ))}
            </CollapsibleContent></Disclosure>
          ))}
          <Button variant='ghost' type='button' data-office-action=''
            data-control-id='confirmImport'
            onClick={() => {
              apply(rows);
              setMessage(
                rows.length + ' Entwürfe unter Alle Einträge hinzugefügt.',
              );
              setRows([]);
            }}
          >
            Als Entwürfe übernehmen
          </Button>
          <Button variant='ghost' type='button' data-office-action='' onClick={() => setRows([])}>Abbrechen</Button>
        </div>
      )}
      {message && <p role='status'>{message}</p>}
    </>
  );
}
