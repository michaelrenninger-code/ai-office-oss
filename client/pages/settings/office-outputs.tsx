import {expandSection} from '#components/office/expand-section';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { ChevronDown, Target, FileText, SlidersHorizontal } from 'lucide-react';
import { outputDefaults, type Definition } from './office-draft.js';
const names = [
  'Anzeigen',
  'Tabelle ändern',
  'Dokumentieren',
  'Kommunizieren',
  'Nachverfolgen',
  'Weitergeben',
];
export function OfficeOutputs({
  d,
  patch,
  agents,
  slots,
  designer = false,
}: {
  d: Definition;
  patch: (p: Partial<Definition>) => void;
  agents: string[];
  slots?: ReadonlyMap<string, string>;
  designer?: boolean;
}) {
  const options: NonNullable<Definition['outputSettings']> =
    d.outputSettings ?? outputDefaults;
  function change(p: Partial<typeof options>) {
    patch({ outputSettings: { ...options, ...p } });
  }
  const data = (k: string) => ({
    'data-r9-control': (designer ? 'Dev12.' : 'F7.') + 'field.' + k,
    ...(designer ? { 'data-dfield': k } : { 'data-k': k }),
  });
  function pick(
    k: Exclude<keyof typeof options, 'transferSlot'> | 'outputs',
    label: string,
    list: string[],
  ) {
    const val = k === 'outputs' ? d.goals : options[k];
    const transfer = k === 'transfer';
    const targetSlot = transfer ? options.transferSlot : undefined;
    const targetName = targetSlot ? slots?.get(targetSlot) : undefined;
    const choices = list.map((name, i) => ({
      value: k === 'outputs' ? 'O' + (i + 1) : name,
      name,
    }));
    if (transfer && slots) {
      const counts = new Map<string, number>();
      for (const name of slots.values())
        counts.set(name, (counts.get(name) ?? 0) + 1);
      choices.splice(0, choices.length,
        ...[...slots].map(([value, name]) => ({
          value,
          name: counts.get(name) === 1 ? name : name + ' · ' + value,
        })),
        ...choices.filter(({ name }) => !counts.has(name)),
      );
    }
    const multi = Array.isArray(val);
    const selected = multi ? val : [val];
    const display =
      selected.length > 1
        ? selected[0] + ' + ' + (selected.length - 1)
        : targetName || selected[0];
    return (
      <Disclosure
        className={'picker8' + (multi ? ' multiple8' : '')}
        data-field8={k}
        {...data(k)}
      >
        <CollapsibleTrigger>
          <SlidersHorizontal className='s8' />
          <span>{label}</span>
          <b>{display || 'Bitte wählen'}</b>
          <ChevronDown className='s8' />
        </CollapsibleTrigger><CollapsibleContent keepMounted>
        <div
          className={'picks8' + (choices.length % 2 === 0 ? ' pair8' : '')}
          role='group'
          aria-label={label}
        >
          {choices.map(({ name, value }) => {
            const on = targetSlot
              ? targetSlot === value
              : selected.includes(value);
            return (
              <Button variant='ghost' data-office-action=''
                type='button'
                key={value}
                data-v={k + '|' + value}
                data-f7={multi ? 'multi' : 'choose'}
                aria-pressed={on}
                onClick={(e) => {
                  const updated = on
                    ? selected.filter((s) => s !== value)
                    : [...selected, value];
                  if (k === 'outputs')
                    patch({
                      goals: updated,
                      ...(value === 'O2'
                        ? {
                            mapping: on
                              ? []
                              : [{ source: '', table: '', field: '' }],
                          }
                        : {}),
                    });
                  else if (multi) change({ [k]: updated });
                  else {
                    const el = e.currentTarget.closest('[data-slot=collapsible]');
                    if (el) {
                      expandSection(el,false);
                      el.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]')?.focus();
                    }
                    if (transfer) {
                      if (!slots && value === options.transfer) return;
                      const caption = slots?.get(value);
                      change({
                        transfer: caption ?? value,
                        transferSlot: caption ? value : undefined,
                      });
                    } else change({ [k]: value });
                  }
                }}
              >
                {k === 'outputs' ? value + ' · ' : ''}
                {name}
              </Button>
            );
          })}
        </div>
      </CollapsibleContent></Disclosure>
    );
  }
  function text(k: 'recipient' | 'folder' | 'task', label: string) {
    return (
      <label className='row7 text'>
        <FileText className='s8' />
        <span>{label}</span>
        <Input
          type='text'
          maxLength={140}
          {...data(k)}
          value={options[k]}
          onChange={(e) => change({ [k]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <section className='office-sequence office-outputs'>
      <h3>Ergebnisziele</h3>
      <p>Ein Ziel oder mehrere kombinieren.</p>
      {pick('outputs', 'Ziele', names)}
      {d.goals.map((goal) => (
        <Disclosure
          key={goal}
          data-goal={goal}
          defaultOpen={d.goals.length === 1 || goal === 'O2'}
        >
          <CollapsibleTrigger>
            <Target className='s8' />
            <span>
              {goal} · {names[Number(goal.slice(1)) - 1]}
            </span>
            <ChevronDown className='s8' />
          </CollapsibleTrigger><CollapsibleContent keepMounted>
          {goal === 'O1' &&
            pick('format', 'Anzeige', [
              'Kurz mit Belegen',
              'Detailansicht',
              'Bericht',
            ])}
          {goal === 'O2' && (
            <>
              {pick('write', 'Schreibweise', [
                'Ergänzen',
                'Änderung vorschlagen',
              ])}
              <p>
                Quellfeld und Ziel werden im Editor je Zeile geprüft. Die
                Änderung benötigt eine eigene Freigabe.
              </p>
            </>
          )}
          {goal === 'O3' && (
            <>
              {pick('file', 'Art', [
                'Original',
                'Arbeitsfassung',
                'Bericht',
                'Abschnitt ergänzen',
              ])}
              {text('folder', 'Zielordner')}
              <p>Die PDF-Probe verwendet das private Testarchiv.</p>
            </>
          )}
          {goal === 'O4' && (
            <>
              {pick('communication', 'Wirkung', [
                'Textvorschlag',
                'Postfachentwurf',
                'Einzelmail · Probe',
                'Serie · Probe',
              ])}
              {text('recipient', 'Empfänger')}
              <p>Kein Versand. Der Musterentwurf bleibt ohne Empfänger.</p>
            </>
          )}
          {goal === 'O5' && (
            <>
              {text('task', 'Aufgabe')}
              {pick('owner', 'Zuständig', ['Ich', 'Team', 'Prüfdienst'])}
            </>
          )}
          {goal === 'O6' && (
            <>
              {pick('transfer', 'An Agent', agents)}
              {pick('subset', 'Umfang', ['Nur Abweichung', 'Auswahl'])}
              {pick('payload', 'Nur diese Felder', [
                'Schlüssel',
                'Wert',
                'Beleg',
              ])}
              <p>Ohne bestätigten Empfänger bleibt die Übergabe gesperrt.</p>
            </>
          )}
        </CollapsibleContent></Disclosure>
      ))}
      {pick('review', 'Prüfen', ['Einzeln', 'Zusammen'])}
    </section>
  );
}
