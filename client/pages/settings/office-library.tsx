import { Scene } from '../profile-preview/EditorScene.js';
import { Sparkles, Check, ArrowRight } from 'lucide-react';
import {Button} from '#components/ui/button';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Textarea} from '#components/ui/textarea';
import {Input} from '#components/ui/input';
import {OfficeDialog} from '#components/office/office-dialog';
import { evidenceFields } from './office-editor-settings.js';
import { allowedFields } from './office-recipe.js';
import { EditorChat, CollisionPanel } from './office-editor-dialogs.js';
import { RecipeProbe } from './office-recipe-probe.js';
import { AddressGroups, Storage } from './office-recipe-groups.js';
import { Sources, PromptTools } from './office-recipe-sources.js';
import { Inventory } from './office-inventory.js';
import { CalendarPicker, ClockPicker } from './office-calendar.js';
import { Pattern } from './office-pattern.js';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ChevronRight,
  Mail,
  CalendarDays,
  Folder,
  MessagesSquare,
  ClipboardList,
  Clock,
  Database,
} from 'lucide-react';
import { fresh, kinds, type Kind, type Version } from './office-draft.js';
import { templates, fields, contexts } from './office-templates.js';
import {
  collisions,
  begin,
  update,
  sections,
  inspect,
  scheduleIssue,
  prepare,
  type Recipe,
  type Entry,
} from './office-recipe.js';
type Mode = 'new' | 'saved' | 'example';
function questionOrder(keys: string[]) {
  return [
    ...keys.filter((key) => fields[key].values.length),
    ...keys.filter((key) => !fields[key].values.length),
  ];
}

export function Library({
  kind,
  select,
  permissions,
  mode,
  history,
  profileId,
  profileName,
  close,
  edit,
}: {
  kind: Kind;
  select: (kind: Kind) => void;
  mode: Mode;
  permissions: Record<string, Record<string, string>>;
  history: Version[];
  profileId: string;
  profileName: string;
  close: () => void;
  edit: (v: Version, mode?: 'copy') => void;
}) {
  const { i18n } = useTranslation();
  const de = i18n.language.startsWith('de');
  const [guided, setGuided] = useState(false);
  const [group, setGroup] = useState<number>();
  const [draft, setDraft] = useState<Recipe | undefined>(() =>
    mode === 'example'
      ? begin(templates[kinds.indexOf(kind)].groups[0].entries[0])
      : undefined,
  );
  const [pendingKind, setPendingKind] = useState<Kind>();
  const [startChoice, setStartChoice] = useState('');
  const [rename, setRename] = useState<string>();
  const [offer, setOffer] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  const [patterns, setPatterns] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [active, setActive] = useState('name');
  const [probe, setProbe] = useState<ReturnType<typeof inspect>>();
  const [pendingList, setPendingList] = useState<number>();
  const [returnTest, setReturnTest] = useState(false);
  const [side, setSide] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState(mode === 'saved');
  const data = templates[kinds.indexOf(kind)];
  const groups = group === undefined ? data.groups : [data.groups[group]];
  const records = history.filter(
    (v) =>
      v.definition.kind === kind &&
      v.definition.profileId === profileId &&
      !history.some((w) => w.flowId === v.flowId && w.revision > v.revision),
  );
  const [ack, setAck] = useState<{ probe: typeof probe; key: string }>();
  const overlaps =
    draft && probe?.ok && kind === 'automation'
      ? collisions(draft, records)
      : [];
  const overlapKey = JSON.stringify(overlaps);
  const allowed =
    !overlaps.length || (ack?.probe === probe && ack?.key === overlapKey);
  const availableGroups = new Map<
    string,
    NonNullable<Recipe['groups']>[number]
  >();
  for (const v of history)
    if (
      v.definition.profileId === profileId &&
      !history.some((w) => w.flowId === v.flowId && w.revision > v.revision)
    ) {
      for (const g of v.definition.recipe?.groups ?? [])
        if (g.shared && !availableGroups.has(g.name))
          availableGroups.set(g.name, g);
    }
  function choose(entry: Entry, r?: Recipe) {
    setGuided(false);
    setSide(false);
    setReturnTest(false);
    setPatterns([]);
    setMessage('');
    setOffer(false);
    setCopied(false);
    setRename(undefined);
    setStartChoice('');
    setDraft(r ?? begin(entry));
    setStep(0);
    setActive('name');
    setProbe(undefined);
  }
  function revise(next: Recipe) {
    setProbe(undefined);
    setMessage('');
    setDraft(next);
  }
  function change(key: string, value: string) {
    if (!draft) return;
    setProbe(undefined);
    setMessage('');
    if (key === 'pattern')
      setPatterns([...patterns.slice(-19), String(draft.values.pattern)]);
    const next = update(draft, key, value);
    if (key === 'prompt' && !draft.prompts?.length)
      next.prompts = [String(draft.values.prompt)];
    setDraft(next);
  }
  function back() {
    if (draft) {
      setConfirm(true);
      return;
    }
    if (group !== undefined) {
      setGroup(undefined);
      return;
    }
    close();
  }
  function open() {
    if (!draft || !probe?.ok || !allowed) return;
    const v = fresh(kind);
    if (profileId !== 'personal')
      Object.assign(v.definition, { profileId, profileName });
    edit({ ...v, definition: prepare(v.definition, draft) });
  }
  function replaceValues(values: Recipe['values']) {
    if (!draft) return;
    setProbe(undefined);
    setMessage('');
    setDraft({ ...draft, values: { ...draft.values, ...values } });
  }
  function focusField(key: string) {
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-library] [data-field-key="' + key + '"]')
        ?.focus(),
    );
  }
  function toggleGuide() {
    if (!current) return;
    const key = guided ? question : questionOrder(current[1])[0];
    setSide(false);
    setActive(key);
    setGuided(!guided);
    focusField(key);
  }
  function moveQuestion(offset: number) {
    const next = questions[questionIndex + offset];
    if (next) move(next.stage, next.key);
  }
  function move(n: number, questionKey?: string) {
    const target = stages[n];
    if (!target) return;
    if (n > step && !String(draft?.values.name ?? '').trim()) {
      setMessage('Name fehlt.');
      return;
    }
    if (n > step && draft && current[0] === 'Auslöser') {
      const issue = scheduleIssue(draft.values);
      if (issue) {
        setActive(issue);
        if (guided) focusField(issue);
        setMessage(
          issue === 'time'
            ? 'Bitte eine Uhrzeit zwischen 00:00 und 23:59 eingeben.'
            : 'Datum und Zeitraum prüfen.',
        );
        return;
      }
    }
    setSide(false);
    setStep(n);
    const key =
      questionKey ?? (guided ? questionOrder(target[1])[0] : target[1][0]);
    setActive(key);
    if (guided) focusField(key);
    setMessage('');
  }
  function correct(key: string) {
    const index = stages.findIndex(([, keys]) => keys.includes(key));
    if (index < 0) return;
    setSide(false);
    setReturnTest(true);
    setStep(index);
    setActive(key);
    setProbe(undefined);
    focusField(key);
  }
  function show(v: Version, copy: boolean) {
    const recipe = v.definition.recipe;
    if (copy && recipe?.id === 'file') {
      const entry = data.groups
        .flatMap((g) => g.entries)
        .find((e) => e.id === recipe.id);
      if (entry) {
        const stored = structuredClone(recipe);
        const copyRecipe = {
          ...stored,
          values: { ...begin(entry).values, ...stored.values },
        };
        if (copyRecipe.groups)
          copyRecipe.groups = copyRecipe.groups.map((g) => ({
            ...g,
            shared: false,
          }));
        copyRecipe.values.name = v.definition.name.slice(0, 132) + ' · Kopie';
        choose(entry, copyRecipe);
        setCopied(true);
        return;
      }
    }
    edit(v, copy ? 'copy' : undefined);
  }
  function switchKind(k: Kind) {
    if (draft) {
      setPendingKind(k);
      setConfirm(true);
      return;
    }
    setGroup(undefined);
    select(k);
  }
  const stages = draft ? sections(kind, draft) : [];
  const current = stages[step] ?? stages[0];
  const questions = guided
    ? stages.flatMap(([, keys], stage) =>
        questionOrder(keys).map((key) => ({ stage, key })),
      )
    : [];
  const currentStage = stages[step] ? step : 0;
  const question =
    guided && current && !current[1].includes(active)
      ? questionOrder(current[1])[0]
      : active;
  const questionIndex = questions.findIndex(
    ({ stage, key }) => stage === currentStage && key === question,
  );
  const icons = [Mail, CalendarDays, ClipboardList, Database, Folder, Clock];
  const icon = (i: number) => {
    const Icon = kind === 'chat' ? MessagesSquare : (icons[i] ?? Folder);
    return (
      <span className='scene'>
        <Icon className='icon' />
      </span>
    );
  };
  return (
    <main
      id='main'
      className={kind === 'automation' ? '' : 'ai'}
      data-view-id={
        draft
          ? 'editor'
          : saved
            ? group === undefined
              ? 'groups'
              : 'list'
            : 'new'
      }
      data-area='0'
      data-library=''
    >
      {!draft && (
        <div className='grid' id='types'>
          {kinds.map((k, i) => (
            <Button variant='ghost' type='button' data-office-action=''
              key={k}
              className={i ? 'ai' : ''}
              data-control-id='switch'
              aria-pressed={kind === k}
              onClick={() => {
                setGroup(undefined);
                select(k);
              }}
            >
              <span
                className='hero'
                style={{ backgroundPosition: i * 50 + '% 0%' }}
              />
              {['Automatisierung', 'Workflow mit KI', 'Chat'][i]}
            </Button>
          ))}
        </div>
      )}
      <div className='identity' id='identity'>
        <Button variant='ghost' type='button' data-office-action=''
          data-control-id='back'
          className='plain'
          aria-label='Zurück'
          onClick={back}
        >
          <ArrowLeft />
        </Button>
        {draft && (
          <Disclosure>
            <CollapsibleTrigger data-control-id='switchType8'>Art wechseln</CollapsibleTrigger><CollapsibleContent keepMounted>
            <div className='recipe-picks'>
              {kinds.map((k, i) => (
                <Button variant='ghost' type='button' data-office-action=''
                  key={k}
                  data-control-id='kind'
                  aria-pressed={kind === k}
                  onClick={() => switchKind(k)}
                >
                  {['Automatisierung', 'Workflow mit KI', 'Chat'][i]}
                </Button>
              ))}
              {data.groups.map((g, i) => (
                <Button variant='ghost' type='button' data-office-action=''
                  key={g.title}
                  data-control-id='goList'
                  onClick={() => {
                    setPendingList(i);
                    setConfirm(true);
                  }}
                >
                  {g.title} · Liste
                </Button>
              ))}
            </div>
          </CollapsibleContent></Disclosure>
        )}
        <h1 className='grow'>
          {draft
            ? String(draft.values.name) || 'Neuer Ablauf'
            : saved
              ? 'Gespeicherte Beispiele'
              : data.title}
        </h1>
        {draft && (
          <Button variant='ghost' type='button' data-office-action=''
            className='plain'
            data-control-id='rename'
            onClick={() => setRename(String(draft.values.name))}
          >
            Umbenennen
          </Button>
        )}
      </div>
      {!draft ? (
        <div id='content'>
          {saved ? (
            <>
              <Inventory
                key={kind}
                kind={kind}
                records={records}
                profileName={profileName}
                group={group}
                select={setGroup}
                create={() => {
                  if (group !== undefined && !data.groups[group])
                    setGroup(undefined);
                  setSaved(false);
                }}
                show={show}
              />
              <Button variant='ghost' type='button' data-office-action='' onClick={() => setSaved(false)}>
                Vorlagen durchsuchen
              </Button>
            </>
          ) : kind === 'workflow' || group !== undefined ? (
            <>
              <p className='lead'>
                Wähle eine Vorlage. Du kannst jeden Schritt im neuen Entwurf
                ändern.
              </p>
              {groups.map((g, i) => (
                <div className='templateGroup' key={g.title}>
                  <h3>{g.title}</h3>
                  <div>
                    {g.entries.map((e) => (
                      <Button variant='ghost' type='button' data-office-action=''
                        className='templateItem'
                        key={e.id}
                        data-control-id='create'
                        data-id={e.id}
                        onClick={() => choose(e)}
                      >
                        {icon(i)}
                        <span className='grow'>
                          <b>{e.name}</b>
                          <small>{e.description}</small>
                        </span>
                        <ChevronRight />
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          ) : (
            <>
              <p className='lead'>
                Wähle den Anlass. Du kannst alle Vorgaben vor dem Speichern
                anpassen.
              </p>
              <div className='shelves'>
                {groups.map((g, i) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={g.title}
                    data-control-id='newGroup'
                    data-id={i}
                    className='shelf'
                    onClick={() =>
                      g.entries.length === 1
                        ? choose(g.entries[0])
                        : setGroup(i)
                    }
                  >
                    {icon(i)}
                    <span className='topic'>
                      <span className='grow'>
                        <b>{g.title}</b>
                        <small>{g.description}</small>
                      </span>
                    </span>
                    <span className='totals'>{g.count}</span>
                    <ChevronRight />
                  </Button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <nav id='steps'>
            {stages.map(([title], i) => (
              <Button variant='ghost' type='button' data-office-action=''
                key={title}
                aria-pressed={step === i}
                data-control-id='step'
                data-id={i}
                onClick={() => move(i)}
              >
                {i + 1} · {title}
              </Button>
            ))}
          </nav>
          <div className='recipe-tools'>
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-control-id='guide'
            aria-pressed={guided}
            onClick={toggleGuide}
          >
            <Sparkles aria-hidden='true'/> {guided
              ? de ? 'Zum Formular' : 'Back to form'
              : de ? 'Geführt bearbeiten' : 'Guided editing'}
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            data-control-id='toggle'
            aria-pressed={side}
            onClick={() => {
              setSide(!side);
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(
                    side
                      ? '[data-library] [data-slot=collapsible][data-open] [data-slot=collapsible-trigger]'
                      : '[data-library] .recipe-check',
                  )
                  ?.focus(),
              );
            }}
          >
            {side ? 'Zur Eingabe' : 'Zusammenfassung'}
          </Button>
          </div>
          <div className='recipe-body' data-side={side} data-guided={guided}>
            <div className='recipe-fields' key={current[0]}>
              {current[1].map((k) => {
                const f = fields[k],
                  value = draft.values[k];
                const id = (f.values.length ? 'pick.' : 'value.') + k;
                const options =
                  k === 'senders' && draft.groups
                    ? draft.groups.map((g) => g.name)
                    : k === 'folder'
                      ? [
                          ...f.values,
                          ...(Array.isArray(draft.values.folders)
                            ? draft.values.folders
                            : []),
                        ].filter((n) =>
                          n
                            .toLowerCase()
                            .includes(
                              String(
                                draft.values.folderSearch ?? '',
                              ).toLowerCase(),
                            ),
                        )
                      : k === 'scope'
                        ? (contexts[
                            fields.context.values.indexOf(
                              String(draft.values.context),
                            )
                          ] ?? [])
                        : f.values;
                const props = {
                  'data-control-id': id,
                  'data-r9-control': id,
                  'aria-label': f.label,
                  value: String(value),
                  maxLength: [
                    'name',
                    'subject',
                    'exclude',
                    'pattern',
                    'task',
                  ].includes(k)
                    ? 140
                    : 2000,
                };
                return (
                  <Disclosure
                    key={k}
                    hidden={guided && question !== k}
                    open={question === k}
                  >
                    <CollapsibleTrigger
                      data-control-id='field'
                      data-field-key={k}
                      onClick={(e) => {
                        e.preventDefault();
                        if (!guided) setActive(active === k ? '' : k);
                      }}
                    >
                      <span>{f.label}</span>
                      <b>{Array.isArray(value) ? value.join(', ') : value}</b>
                    </CollapsibleTrigger><CollapsibleContent keepMounted>
                    {guided && question===k ? <div className='profile-desk recipe-prompt'>
                      <div className='guide-hero'>
                        <span className='desk-art' aria-hidden='true'><Scene n={0}/></span>
                        <span className='guide-kicker'><Sparkles aria-hidden='true'/>{de?'Entwickleragent':'Developer agent'}</span>
                        <strong>{f.title}</strong>
                      </div>
                    </div>:<p>{f.title}</p>}
                    {f.values.length ? (
                      <div className='recipe-picks'>
                        {options.map((option) => (
                          <Button variant='ghost' type='button' data-office-action=''
                            key={option}
                            data-id={option}
                            data-control-id={id}
                            data-r9-control={id}
                            aria-pressed={
                              Array.isArray(value)
                                ? value.includes(option)
                                : value === option
                            }
                            onClick={() =>
                              k === 'startKind' && value !== option
                                ? setStartChoice(option)
                                : change(k, option)
                            }
                          >
                            {option}
                            {guided && ((Array.isArray(value)?value.includes(option):value===option)?<Check aria-hidden='true'/>:<ChevronRight aria-hidden='true'/>)}
                          </Button>
                        ))}
                      </div>
                    ) : f.type === 'textarea' ? (
                      <Textarea
                        {...props}
                        onChange={(e) => change(k, e.target.value)}
                      />
                    ) : (
                      <Input
                        {...props}
                        type={f.type === 'time' ? 'time' : 'text'}
                        onChange={(e) => change(k, e.target.value)}
                      />
                    )}
                    {k === 'actions' && (
                      <Button variant='ghost' type='button' data-office-action=''
                        data-control-id='rotate'
                        onClick={() => {
                          if (!Array.isArray(value) || value.length < 2) {
                            setMessage('Zuerst mehrere Aktionen auswählen.');
                            return;
                          }
                          replaceValues({
                            actions: [...value.slice(1), value[0]],
                          });
                        }}
                      >
                        Reihenfolge ändern
                      </Button>
                    )}
                    {k === 'date' && (
                      <CalendarPicker
                        value={String(value)}
                        zone={String(draft.values.zone)}
                        clearProbe={() => setProbe(undefined)}
                        change={(v) => change(k, v)}
                      />
                    )}
                    {k === 'time' && (
                      <>
                        {scheduleIssue(draft.values) === 'time' && (
                          <Button variant='ghost' type='button' data-office-action=''
                            data-repair-clock=''
                            onClick={() => change('time', '09:00')}
                          >
                            09:00 vorschlagen und übernehmen
                          </Button>
                        )}
                        <ClockPicker
                          value={String(value)}
                          change={(v) => change(k, v)}
                        />
                      </>
                    )}
                    {k === 'pattern' && (
                      <Pattern
                        value={String(value)}
                        values={draft.values}
                        folder={String(draft.values.folder)}
                        change={(v) => change(k, v)}
                        history={patterns}
                        undo={() => {
                          setProbe(undefined);
                          setDraft(update(draft, k, patterns.at(-1) ?? ''));
                          setPatterns(patterns.slice(0, -1));
                        }}
                      />
                    )}
                    {k === 'senders' && (
                      <AddressGroups
                        draft={draft}
                        update={revise}
                        shared={[...availableGroups.values()]}
                      />
                    )}
                    {(k === 'folder' || k === 'segment') && (
                      <Storage
                        draft={draft}
                        update={revise}
                        segment={k === 'segment'}
                      />
                    )}
                    {k === 'knowledgeText' && (
                      <Sources draft={draft} update={revise} />
                    )}
                    {k === 'prompt' && (
                      <div className='recipe-picks'>
                        {['**', '_', '- '].map((token, i) => (
                          <Button variant='ghost' type='button' data-office-action=''
                            key={token}
                            data-control-id='insert'
                            data-id={token}
                            onClick={(e) => {
                              const area = e.currentTarget
                                .closest('[data-slot=collapsible]')
                                ?.querySelector('textarea');
                              if (!area) return;
                              const {
                                selectionStart: a,
                                selectionEnd: b,
                                value: raw,
                              } = area;
                              const next =
                                raw.slice(0, a) +
                                token +
                                raw.slice(a, b) +
                                (i === 2 ? '' : token) +
                                raw.slice(b);
                              change(k, next.slice(0, 2000));
                              requestAnimationFrame(() => {
                                area.focus();
                                area.setSelectionRange(
                                  a + token.length,
                                  b + token.length,
                                );
                              });
                            }}
                          >
                            {['Fett', 'Kursiv', 'Liste'][i]}
                          </Button>
                        ))}
                        <Button variant='ghost' type='button' data-office-action=''
                          data-control-id='resetPrompt'
                          onClick={() => change(k, String(f.def))}
                        >
                          Zurücksetzen
                        </Button>
                        <PromptTools
                          draft={draft}
                          kind={kind}
                          update={revise}
                        />
                      </div>
                    )}
                  </CollapsibleContent></Disclosure>
                );
              })}
            </div>
            <aside tabIndex={-1} className='recipe-check'>
              {guided ? (
                <small role='status' data-recipe-progress=''>
                  {de
                    ? `Frage ${questionIndex + 1} von ${questions.length}`
                    : `Question ${questionIndex + 1} of ${questions.length}`}
                </small>
              ) : (
                <small>Schritt {step + 1} von {stages.length} · Neu</small>
              )}
              <h2>{current[0]}</h2>
              <p>{String(draft.values.name)}</p>
              {returnTest && (
                <Button variant='ghost' type='button' data-office-action=''
                  data-control-id='restoreProbe'
                  onClick={() => {
                    setStep(stages.length - 1);
                    const keys = stages[stages.length - 1][1];
                    const key = guided ? questionOrder(keys)[0] : keys[0];
                    setActive(key);
                    if (guided) focusField(key);
                    setReturnTest(false);
                    setSide(false);
                    setMessage('');
                    setProbe(inspect(kind, draft));
                  }}
                >
                  Zum Test zurückkehren
                </Button>
              )}
              {message && <p role='status'>{message}</p>}
              {copied && draft.values.offerApplied !== 'yes' && (
                <Button variant='ghost' type='button' data-office-action='' data-control-id='offer' onClick={() => setOffer(true)}>
                  Angebotsvariante wählen
                </Button>
              )}
              <div className='line'>
                <Button variant='ghost' type='button' data-office-action=''
                  data-control-id='prev'
                  disabled={guided ? questionIndex <= 0 : !step}
                  onClick={() => guided ? moveQuestion(-1) : move(step - 1)}
                >
                  {guided ? (de ? 'Vorige Frage' : 'Previous question') : 'Zurück'}
                </Button>
                <Button variant='ghost' type='button' data-office-action=''
                  data-control-id='next'
                  disabled={guided ? questionIndex >= questions.length - 1 : step === stages.length - 1}
                  onClick={() => guided ? moveQuestion(1) : move(step + 1)}
                >
                  {guided ? (de ? 'Nächste Frage' : 'Next question') : 'Weiter'}{guided && <ArrowRight aria-hidden='true'/>}
                </Button>
              </div>
              {kind === 'chat' && current[0] === 'Zugriff' && (
                <EditorChat
                  draft={draft}
                  permitted={evidenceFields(
                    draft.values,
                    allowedFields(draft.values),
                    profileId,
                    permissions,
                  )}
                  apply={replaceValues}
                  invalidate={() => setProbe(undefined)}
                />
              )}
              {!!overlaps.length && (
                <CollisionPanel
                  draft={draft}
                  items={overlaps}
                  accepted={allowed}
                  accept={() => setAck({ probe, key: overlapKey })}
                />
              )}
              {current[0] === 'Test' && (
                <RecipeProbe
                  draft={draft}
                  kind={kind}
                  apply={replaceValues}
                  probe={probe}
                  correct={correct}
                />
              )}
              <Button variant='ghost' type='button' data-office-action=''
                data-recipe-check=''
                onClick={() => setProbe(inspect(kind, draft))}
              >
                Mit Musterdaten testen
              </Button>
              {probe && (
                <div role='status' data-recipe-result=''>
                  <strong>
                    {probe.ok ? 'Muster passt' : 'Probe angehalten'}
                  </strong>
                  <p>{probe.message}</p>
                  {'field' in probe && probe.field && (
                    <Button variant='ghost' type='button' data-office-action=''
                      data-control-id='correct'
                      onClick={() => correct(probe.field)}
                    >
                      Zurück zu {fields[probe.field].label}
                    </Button>
                  )}
                </div>
              )}
              <Button variant='ghost' type='button' data-office-action=''
                disabled={!probe?.ok || !allowed}
                data-recipe-open=''
                onClick={open}
              >
                Im Editor öffnen
              </Button>
              <small>
                Lokale Filterprobe · Die Vorlage bleibt im Entwurf. Start und
                Ziele vor der Aktivierung im Editor prüfen.
              </small>
            </aside>
          </div>
          {rename !== undefined && (
            <OfficeDialog close={() => setRename(undefined)}
              className='recipe-confirm'

              aria-label='Umbenennen'
            >
              <Input
                aria-label='Neuer Name'
                maxLength={140}
                value={rename}
                onChange={(e) => setRename(e.target.value)}
              />
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='named'
                disabled={!rename.trim()}
                onClick={() => {
                  change('name', rename.trim());
                  setRename(undefined);
                }}
              >
                Übernehmen
              </Button>
              <Button variant='ghost' type='button' data-office-action='' onClick={() => setRename(undefined)}>Abbrechen</Button>
            </OfficeDialog>
          )}
          {offer && (
            <OfficeDialog close={() => setOffer(false)}
              className='recipe-confirm'

              aria-label='Angebotsvariante für die Kopie'
            >
              <p>
                Gruppen Einkauf und Kunden Nord, Betreff Angebot, Ordner
                Angebote, Dateiname mit Datum und Originalname.
              </p>
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='useOffer'
                onClick={() => {
                  const name = 'Angebote im Kundenordner ablegen';
                  let next = name;
                  let n = 2;
                  while (history.some((v) => v.definition.name === next))
                    next = name + ' ' + n++;
                  replaceValues({
                    name: next,
                    senders: ['Einkauf', 'Kunden Nord'],
                    subject: 'Angebot',
                    folder: 'Kunden/{kunde}/Angebote',
                    pattern: '{datum}_{datei}',
                    offerApplied: 'yes',
                  });
                  setOffer(false);
                  move(2);
                }}
              >
                Übernehmen
              </Button>
              <Button variant='ghost' type='button' data-office-action='' onClick={() => setOffer(false)}>Abbrechen</Button>
            </OfficeDialog>
          )}
          {startChoice && (
            <div
              className='recipe-confirm'
              role='alertdialog'
              aria-label='Start ändern?'
            >
              <p>
                {String(draft.values.startKind)} → {startChoice} · Eine
                bisherige Probe verfällt. Nicht passende Filter werden
                ausgeblendet.
              </p>
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='confirmStart'
                onClick={() => {
                  change('startKind', startChoice);
                  setStartChoice('');
                }}
              >
                Start ändern
              </Button>
              <Button variant='ghost' type='button' data-office-action='' onClick={() => setStartChoice('')}>Abbrechen</Button>
            </div>
          )}
          {confirm && (
            <div
              className='recipe-confirm'
              role='alertdialog'
              aria-label='Entwurf verwerfen'
            >
              <p>Ungespeicherten Entwurf verwerfen?</p>
              <Button variant='ghost' type='button' data-office-action=''
                onClick={() => {
                  setPendingKind(undefined);
                  setPendingList(undefined);
                  setConfirm(false);
                }}
              >
                Weiterarbeiten
              </Button>
              <Button variant='ghost' type='button' data-office-action=''
                data-control-id='discard'
                onClick={() => {
                  if (pendingKind) {
                    select(pendingKind);
                    setPendingKind(undefined);
                    setGroup(undefined);
                  }
                  if (pendingList !== undefined) {
                    setGroup(pendingList);
                    setSaved(true);
                    setPendingList(undefined);
                  }
                  setDraft(undefined);
                  setConfirm(false);
                  setProbe(undefined);
                }}
              >
                Verwerfen
              </Button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
