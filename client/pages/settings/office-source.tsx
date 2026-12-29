import { officeEvents } from './office-b-walk.js';
import { companyProposalText } from '../../locales/office-company-proposal.js';
import { triggerText } from '../../locales/office-trigger.js';
import { officeOfferText } from '../../locales/office-offer.js';
import { OfferReminderSettings } from './office-offer-settings.js';
import { readyFormula } from './office-formula-model.js';
import { OfficeFormulaRecord } from './office-formula-record.js';
import { readableFieldLabel } from './office-mapping-label.js';
import { useCrmText } from '../../components/crm/api.js';
import {expandSection} from '#components/office/expand-section';
import {ValidatedInput} from '#components/office/validated-input';
import {Button} from '#components/ui/button';
import {Switch} from '#components/ui/switch';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Input} from '#components/ui/input';
import { TimeChoices } from './office-calendar.js';
import { useRef, useLayoutEffect, useState } from 'react';
import {
  ChevronDown,
  SlidersHorizontal,
  FileText,
  Database,
  ListChecks,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { sourceDefaults, type Definition } from './office-draft.js';
import { TriggerSettings, type TriggerSource } from './office-trigger-settings.js';
import type { TableChoice } from './office-flows.js';
import type { ReadableTable } from './use-office-profile.js';
export function OfficeSource({
  d,
  patch,
  tables,
  custom,
  designer = false,
  onOfferPending,
}: {
  d: Definition;
  patch: (change: Partial<Definition>) => void;
  tables: TableChoice[];
  custom: ReadableTable[];
  designer?: boolean;
  onOfferPending?: (pending: boolean) => void;
}) {
  const attr = (k: string) => ({
    'data-r9-control': (designer ? 'Dev12.' : 'F7.') + 'field.' + k,
    ...(designer ? { 'data-dfield': k } : { 'data-k': k }),
  });
  const { text: fieldText, language } = useCrmText();
  const eventMode = triggerText(language)('eventMode');
  const offerText = officeOfferText(language);
  const [offerPending, setOfferPending] = useState(false);
  const [offerSwitchBlocked, setOfferSwitchBlocked] = useState(false);
  const [formulasOpen, setFormulasOpen] = useState(false);
  const [pendingFormula, setPendingFormula] = useState<string>();
  const config: TriggerSource = d.sourceSettings ?? sourceDefaults;
  const change = (value: Partial<typeof config>) =>
    patch({ sourceSettings: { ...config, ...value } });
  const configureEvent = (event: string, start = d.start) => {
    if (
      d.event === 'Antwort fehlt' &&
      (offerPending || config.offerMinimumCents !== undefined) &&
      (event !== d.event || (start !== d.start && start !== 'event'))
    ) {
      setOfferSwitchBlocked(true);
      return;
    }
    const sourceSettings: TriggerSource = {
      ...config,
      ...(event === 'Datei' && { origin: 'Dokument' }),
      trigger: event === d.event ? config.trigger : undefined,
    };
    patch({
      start,
      event,
      ...((designer || d.sourceSettings || event) && { sourceSettings }),
    });
  };
  const sources = [
    ...custom.map((t) => ({
      id: 'profile:' + t.id,
      name: t.name,
      read: t.fields.filter((f) => f.read && !f.archived).map((f) => f.name),
    })),
    ...tables.map((t) => ({ ...t, id: 'crm:' + t.name })),
  ].filter((t) => t.read.length);
  const event = d.event;
  const chat = d.kind === 'chat';
  const offer = d.kind === 'automation' && event === 'Antwort fehlt' ? (
    <>
      <OfferReminderSettings
        data-office-cluster='field'
        d={d}
        language={language}
        onPending={(pending) => {
          setOfferPending(pending);
          onOfferPending?.(pending);
        }}
        change={(offerMinimumCents) => {
          if (offerMinimumCents === undefined) setOfferSwitchBlocked(false);
          change({ offerMinimumCents });
        }}
      />
      {offerSwitchBlocked && (offerPending || config.offerMinimumCents !== undefined) && (
        <p role='alert'>{offerText('turnOff')}</p>
      )}
    </>
  ) : null;
  const waitLabel = config.offerMinimumCents !== undefined
    ? offerText('wait')
    : offerText('legacyWait');
  const proposalText = companyProposalText(language || 'de');
  const formulaFields = config.formulaFields ?? [];
  const manualCompanyFormula = d.kind === 'automation' && d.start === 'manual';
  const chatCompanyFormula = chat && d.start === 'dialog' && config.akChat;
  const formulaOutput =
    !d.event && d.goals.length === 1 && d.goals[0] === 'O1' && !d.mapping.length;
  const trialFormulaSource =
    ((d.kind === 'workflow' && d.start === 'manual') ||
      (chat && d.start === 'dialog')) &&
    formulaOutput &&
    !d.businessCheck &&
    d.steps?.some(
      (step) =>
        step.type === 'Agent' &&
        step.action === 'Lesen' &&
        step.scope.includes('Wert'),
    );
  const companyFormulaSource =
    (manualCompanyFormula || chatCompanyFormula) &&
    formulaOutput &&
    !d.recipe &&
    !d.agent &&
    !d.agentSlot &&
    !d.agentStamp &&
    !d.steps &&
    !d.documentSkill &&
    !d.ruleIds?.length &&
    !d.ruleStamp &&
    !d.knowledgeStamp &&
    config.akView === '9' &&
    config.view === 'Auswahl' &&
    ['Kunde', 'Tabelle', 'Bericht'].includes(config.origin) &&
    !config.trigger &&
    !config.filter &&
    !config.except &&
    config.conditions.every((condition) => condition === 'Profil passt') &&
    !config.secondary &&
    config.depth === 1 &&
    !config.parts.length &&
    !config.fileSource &&
    config.readTables.includes('crm:crmCompanies') &&
    config.readTables.every((table) =>
      ['crm:crmCompanies', 'crm:crmContacts'].includes(table),
    );
  const formulaChoices = companyFormulaSource || trialFormulaSource
    ? custom.flatMap((table) =>
        table.fields
          .filter(
            (field) =>
              (manualCompanyFormula || table.kind === 'Eigene Tabelle') &&
              field.type === 'Formel' &&
              readyFormula(field, table.fields, table.formulaNativeOperands),
          )
          .map((field) => ({
            reference: { tableId: table.id, fieldId: field.id },
            label: table.name + ' · ' + field.name,
            business: table.kind === 'Eigene Tabelle',
          })),
      )
    : [];
  type FormulaReference = (typeof formulaFields)[number];
  const matchesFormula = (a: FormulaReference, b: FormulaReference) =>
    a.tableId === b.tableId && a.fieldId === b.fieldId;
  const availableFormulas = formulaFields.filter((reference) =>
    formulaChoices.some((choice) => matchesFormula(reference, choice.reference)),
  );
  const unavailableFormulas = availableFormulas.length !== formulaFields.length;
  const formulaTitle = proposalText(
    trialFormulaSource || d.kind === 'workflow' ? 'formulaTrialFields' : 'formulaFields',
  );
  const formulaPicker =
    formulaChoices.length || formulaFields.length ? (
      <Disclosure
        className='picker8 multiple8'
        open={formulasOpen}
        onOpenChange={setFormulasOpen}
        {...attr('formulaFields')}
      >
        <CollapsibleTrigger>
          <Database className='s8' />
          <span>{formulaTitle}</span>
          <b>{formulaFields.length}</b>
          <ChevronDown className='s8' />
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          {formulaChoices.length > 0 && (
            <p className='text-sm text-muted-foreground'>
              {proposalText(trialFormulaSource ? 'formulaTrialLimit' : 'formulaLimit')}
            </p>
          )}
          <div
            className='picks8'
            role='group'
            aria-label={formulaTitle}
          >
            {formulaChoices.map(({ reference, label, business }) => {
              const identity = JSON.stringify([reference.tableId, reference.fieldId]);
              const selected = formulaFields.find((value) =>
                matchesFormula(value, reference),
              );
              const pending = business && pendingFormula === identity;
              const disabled =
                unavailableFormulas || (!selected && formulaFields.length >= 16);
              return (
                <div className='grid min-w-0 content-start gap-2' key={identity}>
                  <Button
                    type='button'
                    variant='ghost'
                    data-office-action=''
                    className='min-w-0 whitespace-normal wrap-anywhere'
                    aria-pressed={Boolean(selected || pending)}
                    disabled={disabled}
                    onClick={() => {
                      if (business && !selected) {
                        setPendingFormula(pending ? undefined : identity);
                        return;
                      }
                      change({
                        formulaFields: selected
                          ? formulaFields.filter(
                              (value) => !matchesFormula(value, reference),
                            )
                          : [...formulaFields, reference],
                      });
                    }}
                  >
                    {label}
                  </Button>
                  {formulasOpen && business && !disabled && (selected || pending) && (
                    <OfficeFormulaRecord
                      key={d.profileId}
                      profileId={d.profileId}
                      tableId={reference.tableId}
                      fieldId={reference.fieldId}
                      label={label}
                      recordId={selected?.recordId}
                      legacy={Boolean(selected && !selected.recordId)}
                      text={proposalText}
                      onChoose={(recordId) => {
                        const next = { ...reference, recordId };
                        change({
                          formulaFields: selected
                            ? formulaFields.map((value) =>
                                matchesFormula(value, reference) ? next : value,
                              )
                            : [...formulaFields, next],
                        });
                        setPendingFormula(undefined);
                      }}
                    />
                  )}
                </div>
              );
            })}
            {unavailableFormulas && (
              <Button
                type='button'
                variant='ghost'
                data-office-action=''
                className='min-w-0 whitespace-normal wrap-anywhere'
                onClick={() => change({ formulaFields: availableFormulas })}
              >
                {proposalText('removeUnavailableFormulas')}
              </Button>
            )}
          </div>
        </CollapsibleContent>
      </Disclosure>
    ) : null;
  // Offer a deliberate shortcut for unfiltered, single-company text drafts.
  // Never remove a filter, another binding or a file source as a side effect.
  const proposalPreset =
    ((d.kind === 'automation' && d.start === 'manual') ||
      (chat && d.start === 'dialog')) &&
    !config.trigger &&
    !d.event &&
    d.goals.length === 1 &&
    d.goals[0] === 'O1' &&
    !d.mapping.length &&
    !d.recipe &&
    !d.agent &&
    !d.steps &&
    !d.documentSkill &&
    !d.ruleIds?.length &&
    !config.filter &&
    !config.except &&
    !config.fileSource &&
    config.conditions.every((c) => c === 'Profil passt') &&
    config.readTables.every((table) => table === 'crm:crmCompanies') &&
    tables.some(
      (table) => table.name === 'crmCompanies' && table.read.includes('name'),
    ) ? (
      <div className='space-y-1'>
        <Button
          type='button'
          variant='outline'
          data-office-action=''
          onClick={() =>
            change({
              akView: '9',
              akChat: chat,
              origin: 'Kunde',
              view: 'Auswahl',
              secondary: false,
              depth: 1,
              parts: [],
              readTables: ['crm:crmCompanies'],
            })
          }
        >
          {proposalText('preset')}
        </Button>
        <p className='text-sm text-muted-foreground'>
          {proposalText('presetHint')}
        </p>
      </div>
    ) : null;
  function text(
    k:
      | 'name'
      | 'akLabel'
      | 'fileSource'
      | 'before'
      | 'after'
      | 'filter'
      | 'except'
      | 'time'
      | 'wait',
    label: string,
  ) {
    const type = k === 'time' ? 'time' : k === 'wait' ? 'number' : 'text';
    const Icon = type === 'text' ? FileText : Clock;
    return (
      <label className={'row7 ' + type} data-setting-field={'source.' + k}>
        <Icon className='s8' />
        <span>{label}</span>
        <ValidatedInput
          {...attr(k)}
          id={
            k === 'name'
              ? 'flow-name'
              : k === 'except' && !designer
                ? 'flow-except'
                : undefined
          }
          type={type}
          lower={k === 'wait' ? 1 : undefined}
          upper={k === 'wait' ? 3650 : undefined}
          maxLength={140}
          value={k === 'name' ? d.name : config[k] || ''}
          onChange={(e) =>
            k === 'name'
              ? patch({ name: e.target.value })
              : change({
                  [k]: k === 'wait' ? Number(e.target.value) : e.target.value,
                  ...(k === 'fileSource' && config.trigger?.event === 'Datei' && {
                    trigger: { ...config.trigger, sourceId: e.target.value },
                  }),
                })
          }
        />
      </label>
    );
  }
  function checkbox(k: 'akChat' | 'secondary', label: string) {
    if (designer)
      return (
        <div {...attr(k)}>
          <strong>{label}</strong>
          <div className='ddChoices'>
            {[true, false].map((v) => (
              <Button variant='ghost' data-office-action=''
                type='button'
                key={String(v)}
                data-dev='choice'
                aria-pressed={config[k] === v}
                onClick={() => change({ [k]: v })}
              >
                {v ? 'Ja' : 'Nein'}
              </Button>
            ))}
          </div>
        </div>
      );
    return (
      <label className='row7 checkbox'>
        <ShieldCheck className='s8' />
        <span>{label}</span>
        <Switch
          {...attr(k)}


          checked={config[k]}
          onCheckedChange={(checkedNow) => change({ [k]: checkedNow })}
        />
      </label>
    );
  }
  function pick(
    k: Exclude<keyof typeof config, 'trigger' | 'formulaFields'> | 'source',
    label: string,
    options: (string | string[])[],
  ) {
    const pairs = options.map((o) => (typeof o === 'string' ? [o, k==='source' && o==='Datei' ? fieldText('trialFile') : o] : o));
    const val = k === 'source' ? event : config[k];
    const multi = Array.isArray(val);
    const selected = multi ? val : [String(val)];
    if (designer) {
      if (multi)
        return (
          <div {...attr(k)}>
            <strong>{label}</strong>
            <div className='ddChoices'>
              {pairs.map(([id, title]) => (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  key={id}
                  data-dev='choice'
                  aria-pressed={selected.includes(id)}
                  onClick={() =>
                    change({
                      [k]: selected.includes(id)
                        ? selected.filter((v) => v !== id)
                        : [...selected, id],
                    })
                  }
                >
                  {title}
                </Button>
              ))}
            </div>
          </div>
        );
      return (
        <OfficeSelect
          label={label}
          placeholder='Bitte wählen'
          value={String(val)}
          options={pairs.map(([id, name]) => ({ id, name }))}
          onChange={(id) => {
            if (k === 'source') configureEvent(id);
            else change({ [k]: k === 'depth' ? Number(id) : id });
          }}
          clearable={!val}
          {...attr(k)}
        />
      );
    }
    const names = pairs
      .filter(([id]) => selected.includes(id))
      .map(([, name]) => name);
    const Icon = k === 'readTables' ? Database : SlidersHorizontal;
    return (
      <Disclosure
        className={'picker8' + (multi ? ' multiple8' : '')}
        data-field8={k}
        {...attr(k)}
        id={k === 'readTables' ? 'readTables' : undefined}
      >
        <CollapsibleTrigger>
          <Icon className='s8' />
          <span>{label}</span>
          <b>
            {names.length > 1
              ? names[0] + ' + ' + (names.length - 1)
              : names[0] || 'Bitte wählen'}
          </b>
          <ChevronDown className='s8' />
        </CollapsibleTrigger><CollapsibleContent keepMounted>
        <div
          className={
            'picks8' +
            (pairs.length <= 6 && pairs.length % 2 === 0 ? ' pair8' : '')
          }
          role='group'
          aria-label={label}
        >
          {pairs.map(([id, name]) => {
            const on = selected.includes(id);
            return (
              <Button variant='ghost' data-office-action=''
                type='button'
                key={id}
                aria-pressed={on}
                data-f7={multi ? 'multi' : 'choose'}
                data-v={k + '|' + id}
                onClick={(e) => {
                  if (multi)
                    change({
                      [k]: on
                        ? selected.filter((v) => v !== id)
                        : [...selected, id],
                    });
                  else {
                    const p = e.currentTarget.closest('[data-slot=collapsible]');
                    if (p) {
                      expandSection(p,false);
                      p.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]')?.focus();
                    }
                    if (k === 'source') configureEvent(id);
                    else change({ [k]: k === 'depth' ? Number(id) : id });
                  }
                }}
              >
                {name}
              </Button>
            );
          })}
        </div>
      </CollapsibleContent></Disclosure>
    );
  }
  if (designer)
    return (
      <div className='office-source' data-dev-source=''>
        {proposalPreset}
        {!chat && (
          <>
            <strong>Startart</strong>
            <div className='ddChoices' {...attr('akMode')}>
              {['manual', 'event', 'both'].map((start, i) => (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  key={start}
                  data-dev='choice'
                  aria-pressed={d.start === start}
                  onClick={() =>
                    configureEvent(
                      start === 'manual' ? '' : d.event || 'E-Mail eingegangen',
                      start,
                    )
                  }
                >
                  {['Nur manuell', eventMode, 'Beides'][i]}
                </Button>
              ))}
            </div>
            {d.start !== 'manual' &&
              pick('source', 'Auslöser', [
                ...new Set(
                  [
                    'E-Mail eingegangen',
                    'E-Mail gesendet',
                    'Datei',
                    'CRM-Änderung',
                    'Zeitplan',
                    'Antwort fehlt',
                    'Auswahl',
                    event,
                  ].filter(Boolean),
                ),
              ])}
          </>
        )}
        {pick('origin', 'Hauptquelle', [
          'E-Mail',
          'Kunde',
          'Tabelle',
          'Termin',
          'Aufgabe',
          'Bericht',
          'Dokument',
        ])}
        {!chat && d.start !== 'event' && (
          <>
            {text('akLabel', 'Kacheltitel')}
            {pick('akView', 'Startort', [
              ['4', 'Postfach'],
              ['5', 'Lesebereich'],
              ['9', 'Unternehmen'],
              ['11', 'Aufgaben'],
              ['12', 'Kalender'],
              ['17', 'Eigene Listen'],
              ['18', 'Dateien'],
            ])}
            {checkbox('akChat', 'Auch im Fachchat starten')}
          </>
        )}
        {event === 'Zeitplan' && (
          <>
            {text('time', 'Uhrzeit · HH:MM')}
            {pick('repeat', 'Wiederholung', [
              'Einmalig',
              'Werktags',
              'Wöchentlich',
              'Täglich',
              'Monatlich',
            ])}
          </>
        )}
        {event === 'Datei' && text('fileSource',fieldText('trialFileSource'))}
        {event === 'Antwort fehlt' && text('wait', waitLabel)}
        {offer}
        {event === 'CRM-Änderung' && (
          <>
            {text('before', 'Vorher')}
            {text('after', 'Nachher')}
          </>
        )}
        {(config.origin === 'E-Mail' || /Mail|Antwort/.test(event)) &&
          pick('parts', 'Verwenden', ['Mailtext', 'Anhänge'])}
        {(config.offerMinimumCents === undefined || config.trigger) && (
          <TriggerSettings event={event} source={config} onChange={change} language={language} />
        )}
        <Disclosure>
          <CollapsibleTrigger>Ansicht und lesbare Tabellen</CollapsibleTrigger><CollapsibleContent keepMounted>
          {pick('view', 'Ansicht', [
            'Auswahl',
            'Gefilterte Liste',
            'Aktueller Verlauf',
          ])}
          {checkbox('secondary', 'Erlaubte Daten ergänzen')}
          {config.secondary && pick('depth', 'Beziehungstiefe', ['1', '2'])}
          {pick(
            'readTables',
            'Lesen',
            sources.map((t) => [t.id, t.name]),
          )}
          {formulaPicker}
        </CollapsibleContent></Disclosure>
        <Disclosure>
          <CollapsibleTrigger>Bedingungen &amp; Ausnahmen</CollapsibleTrigger><CollapsibleContent keepMounted>
          {pick('logic', 'Treffer', ['Alle', 'Mindestens eine'])}
          {pick('conditions', 'Bedingungen', [
            'Profil passt',
            'Anhang vorhanden',
            'Wert geändert',
            'Antwort erhalten',
          ])}
          {text('filter', 'Enthält')}
          {text('except', 'Außer bei')}
        </CollapsibleContent></Disclosure>
      </div>
    );
  return (
    <div className='office-source'>
      {proposalPreset}
      {!chat && (
        <>
          <div className='start9'>
            <strong>Wie soll der Ablauf starten?</strong>
            <div className='bar7'>
              {['manual', 'event', 'both'].map((start, i) => (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  key={start}
                  data-f7='mode9'
                  data-r9-control='F7.mode9'
                  data-v={i}
                  aria-pressed={d.start === start}
                  onClick={() =>
                    configureEvent(
                      start === 'manual' ? '' : d.event || 'E-Mail eingegangen',
                      start,
                    )
                  }
                >
                  {['Nur manuell', eventMode, 'Beides'][i]}
                </Button>
              ))}
            </div>
          </div>
          {d.start !== 'event' && (
            <Disclosure>
              <CollapsibleTrigger>
                <ListChecks className='s8' />
                <span>
                  Manuell · {config.akLabel || d.name || 'Mini-Kachel'}
                </span>
                <ChevronDown className='s8' />
              </CollapsibleTrigger><CollapsibleContent keepMounted>
              {text('akLabel', 'Kacheltitel')}
              {pick('akView', 'Startort', [
                ['4', 'Postfach'],
                ['5', 'Lesebereich'],
                ['9', 'Unternehmen'],
                ['11', 'Aufgaben'],
                ['12', 'Kalender'],
                ['17', 'Eigene Listen'],
                ['18', 'Dateien'],
              ])}
              {checkbox('akChat', 'Start per Fachchat')}
            </CollapsibleContent></Disclosure>
          )}
        </>
      )}
      <section className='band13' aria-label='Datenzugriff'>
        <h3>Datenzugriff</h3>
        <div className='inside13'>
          {text('name', 'Bezeichnung')}
          {pick(
            'readTables',
            'Tabellen lesen',
            sources.map((t) => [t.id, t.name]),
          )}
          {config.readTables.length > 0 && (
            <Disclosure>
              <CollapsibleTrigger>
                <Database className='s8' />
                <span>Lesbare Felder · {config.readTables.length}</span>
                <ChevronDown className='s8' />
              </CollapsibleTrigger><CollapsibleContent keepMounted>
              {config.readTables.map((id) => {
                const t = sources.find((s) => s.id === id);
                const native = tables.find((table) => 'crm:' + table.name === id);
                return (
                  <div className='detail7' key={id}>
                    {t ? (
                      <>
                        <span>{t.name}</span>
                        <b>{t.read.map((field) => native ? readableFieldLabel(native, field, fieldText) : field).join(', ')}</b>
                      </>
                    ) : (
                      'Quelle gesperrt oder entfernt.'
                    )}
                  </div>
                );
              })}
              {config.readTables.some(
                (id) => !sources.some((t) => t.id === id),
              ) && (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  data-f7='prune9'
                  data-r9-control='F7.prune9'
                  onClick={() =>
                    change({
                      readTables: config.readTables.filter((id) =>
                        sources.some((t) => t.id === id),
                      ),
                    })
                  }
                >
                  Gesperrte Quellen aus der Auswahl entfernen
                </Button>
              )}
            </CollapsibleContent></Disclosure>
          )}
          {formulaPicker}
        </div>
      </section>
      {!chat && d.start !== 'manual' && (
        <>
          {pick('source', 'Auslöser', officeEvents(event))}
          <Disclosure>
            <CollapsibleTrigger>
              <SlidersHorizontal className='s8' />
              <span>Eigenes Ereignis</span>
              <ChevronDown className='s8' />
            </CollapsibleTrigger><CollapsibleContent keepMounted>
            <label className='row7 text'>
              <FileText className='s8' />
              <span>Auslöser</span>
              <Input
                id='flow-trigger'
                maxLength={250}
                value={event}
                onChange={(e) => configureEvent(e.target.value)}
              />
            </label>
          </CollapsibleContent></Disclosure>
        </>
      )}
      {(chat || event === 'Auswahl') && (
        <>
          {pick('origin', 'Hauptquelle', [
            'E-Mail',
            'Kunde',
            'Tabelle',
            'Termin',
            'Aufgabe',
            'Bericht',
            'Dokument',
          ])}
          {pick('view', 'Ansicht', [
            'Auswahl',
            'Gefilterte Liste',
            'Aktueller Verlauf',
          ])}
          {checkbox('secondary', 'Erlaubte Daten ergänzen')}
          {config.secondary && pick('depth', 'Beziehungstiefe', ['1', '2'])}
        </>
      )}
      {(/Mail|Antwort/.test(event) || (chat && config.origin === 'E-Mail')) &&
        pick('parts', 'Getrennt auswerten', ['Mailtext', 'Anhänge'])}
      {event === 'CRM-Änderung' && (
        <>
          {text('before', 'Vorher')}
          {text('after', 'Nachher')}
        </>
      )}
      {event === 'Zeitplan' && (
        <>
          <ScheduleClock
            time={config.time}
            update={(time) => change({ time })}
          />
          {pick('repeat', 'Wiederholung', [
            'Einmalig',
            'Werktags',
            'Wöchentlich',
            'Täglich',
            'Monatlich',
          ])}
        </>
      )}
      {event === 'Datei' && text('fileSource',fieldText('trialFileSource'))}
      {event === 'Antwort fehlt' && text('wait', waitLabel)}
      {offer}
      {(config.offerMinimumCents === undefined || config.trigger) && (
        <TriggerSettings event={event} source={config} onChange={change} language={language} />
      )}
      <Disclosure data-conditions=''>
        <CollapsibleTrigger>
          <ListChecks className='s8' />
          <span>Bedingungen &amp; Ausnahmen</span>
          <ChevronDown className='s8' />
        </CollapsibleTrigger><CollapsibleContent keepMounted>
        {pick('logic', 'Treffer', ['Alle', 'Mindestens eine'])}
        {pick('conditions', 'Bedingungen', [
          'Profil passt',
          'Anhang vorhanden',
          'Wert geändert',
          'Antwort erhalten',
        ])}
        {text('filter', 'Enthält')}
        {text('except', 'Außer bei')}
        {config.filter.trim() &&
          config.filter.trim().toLocaleLowerCase('de') ===
            config.except.trim().toLocaleLowerCase('de') && (
            <div role='alert'>
              Die Ausnahme schließt alle Treffer aus.
              <Button variant='ghost' data-office-action='' type='button' onClick={() => change({ except: '' })}>
                Ausnahme entfernen
              </Button>
            </div>
          )}
      </CollapsibleContent></Disclosure>
    </div>
  );
}

function ScheduleClock({
  time,
  update,
}: {
  time: string;
  update: (time: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  function choose(column: number, value: number) {
    const pair = (valid ? time : '08:00').split(':');
    pair[column] = String(value).padStart(2, '0');
    const result = pair.join(':');
    if (result !== time) update(result);
  }
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const media = window.matchMedia('(max-width:650px)');
    const align = () => {
      if (!el.hasAttribute('data-open') || !media.matches) return;
      for (const group of el.querySelectorAll<HTMLElement>('.hours8')) {
        const selected = group.querySelector<HTMLElement>(
          '[aria-pressed=true]',
        );
        if (selected && group.clientHeight)
          group.scrollTop =
            selected.offsetTop -
            (group.clientHeight - selected.offsetHeight) / 2;
      }
    };
    align();
    media.addEventListener('change', align);
    const observer=new MutationObserver(align);observer.observe(el,{attributes:true,attributeFilter:['data-open']});
    return () => {
      media.removeEventListener('change', align);
      observer.disconnect();
    };
  }, [time]);
  return (
    <Disclosure ref={root} className='picker8' data-field8='time'>
      <CollapsibleTrigger>
        <Clock className='s8' />
        <span>Uhrzeit</span>
        <b>{valid ? time : 'Uhrzeit wählen'}</b>
        <ChevronDown className='s8' />
      </CollapsibleTrigger><CollapsibleContent keepMounted>
      <div className='clock8'>
        <label>
          Uhrzeit · 24 Stunden{' '}
          <Input
            type='time'
            data-k='time'
            data-r9-control='F7.field.time'
            value={time}
            onChange={(event) => update(event.target.value)}
          />
        </label>
        <TimeChoices value={time} change={update} />
        <div className='timeGrid8'>
          {['Stunden', 'Minuten'].map((label, col) => (
            <div key={label} className='numbers8'>
              <span>{label}</span>
              <div
                className='hours8'
                aria-label={label}
                role='group'
                onScrollEnd={(e) => {
                  const group = e.currentTarget;
                  if (
                    !window.matchMedia('(max-width:650px)').matches ||
                    !group.clientHeight ||
                    !root.current?.hasAttribute('data-open')
                  )
                    return;
                  const height =
                    group.firstElementChild?.getBoundingClientRect().height;
                  if (!height) return;
                  const n = Math.round(group.scrollTop / height);
                  if (group.children[n]) choose(col, n);
                }}
              >
                {Array.from({ length: col ? 60 : 24 }, (_, n) => {
                  const digits = String(n).padStart(2, '0');
                  return (
                    <Button variant='ghost' data-office-action=''
                      key={digits}
                      type='button'
                      className={col && n % 5 ? 'fine8' : ''}
                      data-f7='clock'
                      data-r9-control='F7.clock'
                      data-v={col + '|' + n}
                      aria-pressed={valid && digits === time.split(':')[col]}
                      onClick={() => choose(col, n)}
                    >
                      <span>{digits}</span>
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </CollapsibleContent></Disclosure>
  );
}
