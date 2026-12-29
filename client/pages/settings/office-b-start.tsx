import { officeHover } from './office-b-editor.js';
import { Scene } from '../profile-preview/EditorScene.js';
import { Button, buttonVariants } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Disclosure } from '#components/office/disclosure';
import { OfficeDate } from '#components/office/office-date';
import {
  ArrowLeft,
  BarChart3,
  History,
  Mail,
  Play,
  Star,
  Workflow,
} from 'lucide-react';
import { useCallback, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  toText,
  useCrmApi,
  useCrmText,
  useEvidenceQuery,
  type CrmRecord,
  type Metadata,
} from '../../components/crm/api.js';
import { flowPath, goalLabels, launchIssue } from './office-start-options.js';
import { StartHistory, StartTrial } from './office-b-start-trial.js';
import { useTrialAccess } from './office-trial-access.js';
import type { Version } from './office-draft.js';
import type { Summary } from '../../../server/providers/crm/summary.js';

type Translate = (de: string, en: string) => string;

const examples = {
  offers: [BarChart3, 'Offene Angebote zusammenstellen', 'Compile open offers'],
  changes: [
    History,
    'Was hat sich seit der letzten Besprechung geändert?',
    'What changed since the last meeting?',
  ],
  mail: [Mail, 'Statusbericht vorbereiten', 'Prepare a status report'],
} as const;
type Example = keyof typeof examples;

export function OfficeBStartCatalog() {
  const { language } = useCrmText();
  const officeText: Translate = (de, en) => (language.startsWith('de') ? de : en);
  const [open, setOpen] = useState(false);
  return (
    <Disclosure open={open} onOpenChange={setOpen} className='min-w-0'>
      <CollapsibleTrigger
        render={<Button type='button' variant='outline' size='sm' />}
      >
        <Workflow />
        {officeText('Aufträge starten', 'Start jobs')}
      </CollapsibleTrigger>
      <CollapsibleContent>{open && <Catalog t={officeText} />}</CollapsibleContent>
    </Disclosure>
  );
}

function Catalog({ t: officeText }: { t: Translate }) {
  const workspace =
    useEvidenceQuery<Pick<Metadata, 'sampleRound' | 'settingsAccess'>>(
      'workspace',
    );
  if (workspace.isPending)
    return (
      <p role='status'>{officeText('Aufträge werden geladen.', 'Loading jobs.')}</p>
    );
  if (!workspace.data)
    return (
      <p role='alert'>
        {officeText(
          'Zugriff auf Aufträge konnte nicht bestätigt werden.',
          'Could not verify access to jobs.',
        )}
      </p>
    );
  if (!workspace.data.settingsAccess)
    return (
      <p>
        {officeText(
          'Keine freigegebenen Aufträge verfügbar.',
          'No approved jobs available.',
        )}
      </p>
    );
  return (
    <AvailableJobs
      key={workspace.accessScope}
      t={officeText}
      sample={workspace.data.sampleRound === true}
      accessRevision={workspace.accessRevision}
    />
  );
}

function AvailableJobs({
  t: officeText,
  sample,
  accessRevision,
}: {
  t: Translate;
  sample: boolean;
  accessRevision?: string;
}) {
  const flows = useEvidenceQuery<Version[]>(flowPath);
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [details, setDetails] = useState<string>();
  const [latest, setLatest] = useState<Record<string, string>>({});
  const closeDetails = useCallback(() => setDetails(undefined), []);
  const [example, setExample] = useState<Example>();
  const [recentOnly, setRecentOnly] = useState(false);
  const [history, setHistory] = useState<string>();
  const closeHistory = useCallback(() => setHistory(undefined), []);
  const catalog = (flows.data ?? []).filter(
    (v) =>
      v.active &&
      !v.archived &&
      !v.launchBlocked &&
      !v.knowledgeReview &&
      v.definition.kind !== 'chat' &&
      ['manual', 'both'].includes(v.definition.start),
  );
  const profiles = new Map(
    catalog.map(({ definition: d }) => [d.profileId, d.profileName]),
  );
  const matches = (id: string, text: string) =>
    (!onlyFavorites || favorites.includes(id)) &&
    (!recentOnly || recent.includes(id)) &&
    text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const selected = catalog.filter(
    ({ flowId, definition: d }) =>
      (!profile || profile === d.profileId) &&
      matches(flowId, d.name + ' ' + d.profileName),
  );
  if (recentOnly) {
    selected.sort(
      (left, right) =>
        recent.indexOf(left.flowId) - recent.indexOf(right.flowId),
    );
  }
  const sampleJobs =
    sample && !profile
      ? (Object.keys(examples) as Example[]).filter((kind) =>
          matches(kind, officeText(examples[kind][1], examples[kind][2])),
        )
      : [];
  function used(id: string) {
    setRecent((previous) => [id, ...previous.filter((other) => other !== id)]);
  }
  function star(id: string, label: string) {
    const marked = favorites.includes(id);
    return (
      <Button
        type='button'
        size='icon-sm'
        variant='ghost'
        aria-pressed={marked}
        aria-label={officeText('Favorit', 'Favorite') + ' · ' + label}
        onClick={() =>
          setFavorites((previous) =>
            marked ? previous.filter((item) => item !== id) : [...previous, id],
          )
        }
      >
        <Star className={marked ? 'fill-primary text-primary' : undefined} />
      </Button>
    );
  }
  if (flows.isPending)
    return (
      <p role='status'>
        {officeText('Freigaben werden geladen.', 'Loading approvals.')}
      </p>
    );
  if (!flows.data)
    return (
      <p role='alert'>
        {officeText(
          'Freigaben konnten nicht geladen werden.',
          'Could not load approvals.',
        )}
      </p>
    );
  return (
    <div
      onPointerMove={officeHover}
      className='profile-desk guide-start grid min-w-0 gap-3 p-3 text-sm'
    >
      <div className='guide-hero office-catalog-heading'>
        <span className='desk-art'>
          <Scene n={2} />
        </span>
        <div className='guide-kicker'>
          <Workflow aria-hidden='true' />
          {officeText('Einzelstart', 'Single run')}
        </div>
        <h2>
          {officeText('Was möchtest du starten?', 'What would you like to start?')}
        </h2>
      </div>
      <div className='flex flex-wrap items-end gap-2'>
        <label className='grid gap-1'>
          {officeText('Aufträge suchen', 'Search jobs')}
          <Input
            type='search'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <OfficeSelect
          label={officeText('Fachprofil', 'Work profile')}
          placeholder={officeText('Alle Fachprofile', 'All work profiles')}
          value={profile}
          options={[...profiles].map(([id, name]) => ({ id, name }))}
          onChange={setProfile}
        />
        <Button
          type='button'
          variant='outline'
          aria-pressed={onlyFavorites}
          onClick={() => setOnlyFavorites(!onlyFavorites)}
        >
          {officeText('Favoriten', 'Favorites')}
        </Button>
        <Button
          type='button'
          variant='outline'
          aria-pressed={recentOnly}
          onClick={() => setRecentOnly(!recentOnly)}
        >
          {officeText('Zuletzt verwendet', 'Recently used')}
        </Button>
      </div>
      {!selected.length && !sampleJobs.length && (
        <p>{officeText('Keine passenden Aufträge.', 'No matching jobs.')}</p>
      )}
      {selected.map((version) => {
        const { flowId, definition, revision } = version;
        const key = [flowId, revision, version.sequence].join(':');
        const blocked = launchIssue(version, officeText);
        return (
          <Card key={key} size='sm' className='office-single-card'>
            <CardHeader>
              <CardTitle className='flex items-center gap-2 break-all'>
                <Workflow size={16} />
                {definition.name}
              </CardTitle>
              <p>
                {definition.profileName} · V{revision}
              </p>
            </CardHeader>
            <CardContent className='grid gap-2'>
              <p className='break-words'>{definition.instructions}</p>
              {!blocked && (
                <p className='text-muted-foreground [overflow-wrap:anywhere]'>
                  {definition.sourceSettings?.origin ??
                    officeText('Mailauswahl', 'Mail selection')}{' '}
                  · {officeText('Testeingabe', 'Test input')}
                  {definition.kind !== 'automation' &&
                    ' · ' +
                      officeText('Simulierte Modellantwort', 'Simulated model reply')}
                  {goalLabels(version, officeText).length > 0 &&
                    ' → ' + goalLabels(version, officeText).join(' · ')}
                </p>
              )}
              {blocked && <p className='text-muted-foreground'>{blocked}</p>}
              {latest[key] && (
                <p className='text-muted-foreground'>
                  {officeText(
                    'Letzter Test in dieser Ansicht',
                    'Last test in this view',
                  )}{' '}
                  ·{' '}
                  <time dateTime={latest[key]}>
                    {new Date(latest[key]).toLocaleString()}
                  </time>
                </p>
              )}
              <div className='flex flex-wrap gap-2'>
                {!blocked && (
                  <Button
                    type='button'
                    variant='outline'
                    className='office-single-select'
                    disabled={!accessRevision}
                    aria-haspopup='dialog'
                    onClick={() => setDetails(key)}
                  >
                    <Play />
                    {officeText('Jetzt ausführen', 'Run now')}
                  </Button>
                )}
                <Link
                  className={buttonVariants({ variant: 'ghost' })}
                  to={
                    '/settings?' +
                    new URLSearchParams({
                      area: '0',
                      profile: definition.profileId,
                    }).toString()
                  }
                >
                  {officeText('Bearbeiten', 'Edit')}
                </Link>
                <Button
                  type='button'
                  variant='ghost'
                  aria-haspopup='dialog'
                  onClick={() => setHistory(key)}
                >
                  {officeText('Verlauf', 'History')}
                </Button>
                {star(flowId, definition.name)}
              </div>
              {details === key && accessRevision && (
                <StartTrial
                  version={version}
                  accessRevision={accessRevision}
                  close={closeDetails}
                  onReceipt={(entry) => {
                    used(flowId);
                    setLatest((previous) => ({ ...previous, [key]: entry.at }));
                  }}
                  t={officeText}
                />
              )}
              {history === key && (
                <StartHistory version={version} close={closeHistory} t={officeText} />
              )}
            </CardContent>
          </Card>
        );
      })}
      {sampleJobs.map((kind) => {
        const [Icon, de, en] = examples[kind];
        const label = officeText(de, en);
        return (
          <Card key={kind} size='sm' className='office-single-card'>
            <CardHeader>
              <CardTitle className='flex items-center gap-2'>
                <Icon size={16} />
                {label}
              </CardTitle>
              <p className='text-muted-foreground'>
                {officeText('Isolierter Prüfbestand', 'Isolated test data')}
              </p>
            </CardHeader>
            <CardContent className='grid gap-2'>
              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  className='office-single-select'
                  aria-expanded={example === kind}
                  onClick={() =>
                    setExample(example === kind ? undefined : kind)
                  }
                >
                  <Play />
                  {officeText('Jetzt ausführen', 'Run now')}
                </Button>
                {star(kind, label)}
              </div>
              {example === kind && (
                <ExampleRun
                  kind={kind}
                  t={officeText}
                  accessRevision={accessRevision}
                  confirm={() => used(kind)}
                  close={() => setExample(undefined)}
                />
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

type Page<T> = { data: T[]; meta: { total: number } };
type HistoryEvent = { id: string; action: string; createdAt: string };
type Period = { from: string; to: string };
type ExampleReceipt = {
  at: string;
  period: Period;
  label?: string;
  summary?: Summary;
  offers?: CrmRecord[];
  events?: HistoryEvent[];
  followUps?: CrmRecord[];
  source?: string;
  recipient?: { id: string; address: string };
  partial?: boolean;
};

function presets(today: string, range: string): Period {
  const day = new Date(today + 'T12:00:00Z');
  if (range === 'month') {
    const monthStart = new Date(
      Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 1, 1),
    );
    day.setUTCDate(0);
    return {
      from: monthStart.toISOString().slice(0, 10),
      to: day.toISOString().slice(0, 10),
    };
  }
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  const from = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 6);
  return { from, to: day.toISOString().slice(0, 10) };
}

function RecordChoices({
  path,
  value,
  select,
  label,
  empty,
  email = false,
}: {
  path: string;
  value: string;
  select: (id: string) => void;
  label: string;
  empty: string;
  email?: boolean;
}) {
  const records = useEvidenceQuery<CrmRecord[]>(path);
  return (
    <div className='grid min-w-0 gap-1'>
      <OfficeSelect
        label={label}
        placeholder={empty}
        value={value}
        options={(records.data ?? [])
          .filter((row) => row.name && (!email || row.email))
          .map((row) => ({
            id: row.id,
            name: toText(row.name) + (email ? ' · ' + toText(row.email) : ''),
          }))}
        onChange={select}
      />
      {records.isError && <span role='alert'>{empty}</span>}
    </div>
  );
}

async function exampleReceipt(
  api: ReturnType<typeof useCrmApi>,
  kind: Example,
  period: Period,
  entity: 'companies' | 'opportunities',
  record: string,
  contact: string,
): Promise<ExampleReceipt> {
  const at = new Date().toISOString();
  if (kind === 'offers') {
    const query = new URLSearchParams({
      status: 'proposal',
      closeFrom: period.from,
      closeTo: period.to,
    });
    const [summary, page] = await Promise.all([
      api<{ data: Summary }>(
        'opportunities/summary?' + query.toString() + '&measures=amount',
      ),
      api<Page<CrmRecord>>(
        'opportunities?' + query.toString() + '&pageSize=100',
      ),
    ]);
    if (summary.data.total !== page.meta.total)
      throw new Error('inconsistent offer snapshot');
    return {
      at,
      period,
      summary: summary.data,
      offers: page.data,
      partial: page.data.length !== page.meta.total || summary.data.truncated,
    };
  }
  const recordId = encodeURIComponent(record);
  const path = entity + '/' + recordId;
  const filter = new URLSearchParams({
    [entity === 'companies' ? 'companyId' : 'opportunityId']: record,
    status: 'open',
    pageSize: '100',
  });
  const [target, history, tasks] = await Promise.all([
    api<{ data: { record: CrmRecord } }>(path),
    api<Page<HistoryEvent>>(path + '/history?pageSize=100'),
    api<Page<CrmRecord>>('tasks?' + filter.toString()),
  ]);
  const selected = target.data.record;
  if (selected.id !== record || !selected.name)
    throw new Error('unreadable record');
  let recipient: ExampleReceipt['recipient'];
  if (kind === 'mail') {
    const company = toText(selected.companyId);
    if (!company) throw new Error('unreadable project company');
    const contacts = await api<Page<CrmRecord>>(
      'contacts?' +
        new URLSearchParams({
          companyId: company,
          employed: 'true',
          pageSize: '100',
        }).toString(),
    );
    const person = contacts.data.find((item) => item.id === contact);
    const address = toText(person?.email);
    if (
      !person?.name ||
      !address ||
      contacts.data.filter(
        (item) =>
          toText(item.name).trim().toLocaleLowerCase() ===
          person.name.trim().toLocaleLowerCase(),
      ).length !== 1 ||
      contacts.data.length !== contacts.meta.total
    )
      throw new Error('recipient could not be verified');
    recipient = { id: contact, address };
  }
  const events = history.data.filter((row) => {
    const day = row.createdAt.slice(0, 10);
    return day >= period.from && day <= period.to;
  });
  return {
    at,
    period,
    label: toText(selected.name),
    source: '/' + path,
    events,
    recipient,
    followUps: tasks.data,
    partial:
      history.data.length !== history.meta.total ||
      tasks.data.length !== tasks.meta.total,
  };
}

function ExampleRun({
  kind,
  t: officeText,
  confirm,
  close,
  accessRevision,
}: {
  kind: Example;
  t: Translate;
  confirm: () => void;
  close: () => void;
  accessRevision?: string;
}) {
  const api = useCrmApi();
  const id = useId();
  const [today, setToday] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [range, setRange] = useState('week');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [entity, setEntity] = useState<'companies' | 'opportunities'>(
    kind === 'mail' ? 'opportunities' : 'companies',
  );
  const [record, setRecord] = useState('');
  const [contact, setContact] = useState('');
  const [preview, setPreview] = useState<ExampleReceipt>();
  const [result, setResult] = useState<ExampleReceipt>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const access = useTrialAccess(
    '',
    useCallback(() => {
      setRecord('');
      setContact('');
      setPreview(undefined);
      setResult(undefined);
      setBusy(false);
      setError(false);
      lock.current = false;
    }, []),
  );
  const project = useEvidenceQuery<{ record: CrmRecord }>(
    'opportunities/' + encodeURIComponent(record),
    Boolean(kind === 'mail' && record),
  );
  const company =
    kind === 'mail' && record && project.data?.record.id === record
      ? toText(project.data.record.companyId)
      : '';
  const period =
    kind === 'changes'
      ? { from, to: today }
      : range === 'custom'
        ? { from, to }
        : presets(today, range);
  const valid =
    accessRevision &&
    period.from &&
    period.to &&
    period.from <= period.to &&
    (kind === 'offers' || record) &&
    (kind !== 'mail' || contact);
  function reset() {
    setPreview(undefined);
    setResult(undefined);
    setError(false);
  }
  async function check(accept: boolean) {
    if (!valid || lock.current || (accept && !preview)) return;
    const generation = access.current;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      const before = await api<{ data: string }>('workspace/accessRevision');
      if (before.data !== accessRevision) throw new Error('access changed');
      if (access.current !== generation) return;
      const current = await exampleReceipt(
        api,
        kind,
        period,
        entity,
        record,
        contact,
      );
      const after = await api<{ data: string }>('workspace/accessRevision');
      if (after.data !== accessRevision) throw new Error('access changed');
      if (access.current !== generation) return;
      if (accept && preview) {
        const same =
          JSON.stringify({ ...preview, at: '' }) ===
          JSON.stringify({ ...current, at: '' });
        if (!same) {
          setPreview(undefined);
          setError(true);
          return;
        }
        setPreview(undefined);
        setResult(current);
        confirm();
      } else {
        setPreview(current);
      }
    } catch {
      if (access.current === generation) {
        setPreview(undefined);
        setError(true);
      }
    } finally {
      if (access.current === generation) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <div className='office-single-preview grid gap-2' aria-busy={busy}>
      {result ? (
        <>
          <Receipt value={result} kind={kind} t={officeText} />
          <p role='status'>
            {result.partial
              ? officeText('Teilweise abgeschlossen', 'Partially completed')
              : officeText('Abgeschlossen', 'Completed')}{' '}
            · {result.at} ·{' '}
            {kind === 'mail'
              ? officeText('Lokaler Entwurf erstellt.', 'Local draft prepared.')
              : officeText('Lesender Abruf abgeschlossen.', 'Read completed.')}
          </p>
          <div>
            <Button type='button' variant='outline' onClick={reset}>
              {officeText('Erneut ausführen', 'Run again')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <fieldset disabled={busy || Boolean(preview)} className='grid gap-2'>
            {kind !== 'offers' && (
              <div className='grid gap-2 sm:grid-cols-2'>
                {kind === 'changes' && (
                  <OfficeSelect
                    label={officeText('Bezug', 'Subject')}
                    placeholder='—'
                    value={entity}
                    options={(
                      [
                        ['companies', officeText('Kunde', 'Customer')],
                        [
                          'opportunities',
                          officeText('CRM-Projekt', 'CRM opportunity'),
                        ],
                      ] as const
                    ).map(([id, name]) => ({ id, name }))}
                    onChange={(id) => {
                      setEntity(
                        id === 'companies' ? 'companies' : 'opportunities',
                      );
                      setRecord('');
                      reset();
                    }}
                    required
                  />
                )}
                <RecordChoices
                  key={entity}
                  path={entity + '?pageSize=100'}
                  value={record}
                  select={(value) => {
                    setRecord(value);
                    setContact('');
                    reset();
                  }}
                  label={
                    entity === 'companies'
                      ? officeText('Kunde', 'Customer')
                      : officeText('CRM-Projekt', 'CRM opportunity')
                  }
                  empty={officeText(
                    'Lesbaren Datensatz auswählen',
                    'Select a readable record',
                  )}
                />
                {company && (
                  <RecordChoices
                    key={company}
                    path={
                      'contacts?' +
                      new URLSearchParams({
                        companyId: company,
                        employed: 'true',
                        pageSize: '100',
                      }).toString()
                    }
                    value={contact}
                    select={(value) => {
                      setContact(value);
                      reset();
                    }}
                    label={officeText('Empfänger', 'Recipient')}
                    empty={officeText(
                      'Lesbaren Kontakt auswählen',
                      'Select a readable contact',
                    )}
                    email
                  />
                )}
              </div>
            )}
            {kind !== 'changes' && (
              <OfficeSelect
                label={officeText('Welcher Zeitraum?', 'Which period?')}
                placeholder='—'
                value={range}
                options={(
                  [
                    ['week', officeText('Diese Woche', 'This week')],
                    ['month', officeText('Letzter Monat', 'Last month')],
                    ['custom', officeText('Eigener Zeitraum', 'Custom period')],
                  ] as const
                ).map(([id, name]) => ({ id, name }))}
                onChange={(value) => {
                  setToday(new Date().toISOString().slice(0, 10));
                  setRange(value);
                  reset();
                }}
                required
                id={id}
              />
            )}
            {(range === 'custom' || kind === 'changes') && (
              <div className='flex flex-wrap gap-2'>
                <OfficeDate
                  value={from}
                  onChange={(value) => {
                    setToday(new Date().toISOString().slice(0, 10));
                    setFrom(value);
                    reset();
                  }}
                  upper={kind === 'changes' ? today : to || undefined}
                  aria-label={
                    kind === 'changes'
                      ? officeText('Stichtag der Besprechung', 'Meeting date')
                      : officeText('Zeitraum von', 'Period start')
                  }
                />
                {kind !== 'changes' && (
                  <OfficeDate
                    value={to}
                    onChange={(value) => {
                      setTo(value);
                      reset();
                    }}
                    lower={from}
                    aria-label={officeText('Zeitraum bis', 'Period end')}
                  />
                )}
              </div>
            )}
          </fieldset>
          <p>
            {period.from || '…'} – {period.to || '…'} UTC ·{' '}
            {officeText('Kostenrahmen: kein Modellaufruf.', 'Budget: no model calls.')}
          </p>
          {kind === 'offers' && (
            <p>
              {officeText(
                'Quelle: CRM-Angebote · Phase Angebot · erwarteter Abschluss im Zeitraum.',
                'Source: CRM opportunities · proposal stage · expected close during period.',
              )}
            </p>
          )}
          {preview && <Receipt value={preview} kind={kind} t={officeText} />}
          {error && (
            <p role='alert'>
              {officeText(
                'Vorschau nicht bestätigt. Bitte prüfe Rechte, Datenstand und Empfängerauswahl.',
                'Preview could not be confirmed. Check access, data and recipient selection.',
              )}
            </p>
          )}
          <div className='flex flex-wrap gap-2'>
            {preview ? (
              <>
                <Button
                  type='button'
                  disabled={busy}
                  onClick={() => void check(true)}
                >
                  {kind === 'mail'
                    ? officeText('Lokalen Entwurf bestätigen', 'Confirm local draft')
                    : officeText('Abruf bestätigen', 'Confirm read')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy}
                  onClick={reset}
                >
                  {officeText('Eingaben ändern', 'Change inputs')}
                </Button>
              </>
            ) : (
              <Button
                type='button'
                disabled={!valid || busy}
                onClick={() => void check(false)}
              >
                {officeText('Vorschau prüfen', 'Review preview')}
              </Button>
            )}
          </div>
        </>
      )}
      <div>
        <Button type='button' variant='ghost' disabled={busy} onClick={close}>
          <ArrowLeft /> {officeText('Zurück zur Auswahl', 'Back to selection')}
        </Button>
      </div>
    </div>
  );
}

function Receipt({
  value,
  kind,
  t: officeText,
}: {
  value: ExampleReceipt;
  kind: Example;
  t: Translate;
}) {
  const { language } = useCrmText();
  const linkStyle = 'underline underline-offset-2';
  return (
    <div className='grid min-w-0 gap-2 rounded-md bg-muted/50 p-3'>
      <p>
        {officeText('Zeitraum', 'Period')} · {value.period.from} – {value.period.to} ·{' '}
        {officeText('Stichtag', 'As of')} {value.at.slice(0, 10)} UTC
      </p>
      {value.summary && (
        <>
          <p>
            {officeText('Erlaubte Treffer', 'Readable matches')} · {value.summary.total}
          </p>
          {value.summary.overall
            .filter((m) => m.currency)
            .map(({ currency, sum }) => (
              <p key={currency}>
                {new Intl.NumberFormat(language, {
                  style: 'currency',
                  currency,
                  currencyDisplay: 'code',
                }).format(sum)}
              </p>
            ))}
          <ul className='grid gap-1'>
            {value.offers
              ?.filter((row) => row.name)
              .map((row) => (
                <li key={row.id}>
                  <Link
                    className={linkStyle}
                    to={'/opportunities/' + encodeURIComponent(row.id)}
                  >
                    {toText(row.name)}
                  </Link>
                </li>
              ))}
          </ul>
        </>
      )}
      {value.source && (
        <Link className={linkStyle} to={value.source}>
          {officeText('Quellakte', 'Source record')} · {value.label}
        </Link>
      )}
      {value.events && (
        <>
          <p>
            {officeText('Änderungen in der Quellakte', 'Source record activity')} ·{' '}
            {value.events.length}
          </p>
          <ul className='grid gap-1'>
            {value.events.map((row) => (
              <li key={row.id}>
                <Link
                  className={linkStyle}
                  to={value.source + '?focus=' + encodeURIComponent(row.id)}
                >
                  {row.createdAt.slice(0, 10)} · {eventLabel(row.action, officeText)}
                </Link>
              </li>
            ))}
          </ul>
          <p>
            {officeText('Offene Aufgaben am Stichtag', 'Open tasks as of the cutoff')} ·{' '}
            {value.followUps?.length}
          </p>
          <ul className='grid gap-1'>
            {value.followUps
              ?.filter((row) => row.name)
              .map((row) => (
                <li key={row.id}>
                  <Link
                    className={linkStyle}
                    to={'/tasks/' + encodeURIComponent(row.id)}
                  >
                    {toText(row.name)}
                  </Link>
                </li>
              ))}
          </ul>
        </>
      )}
      {kind === 'mail' && value.recipient && (
        <>
          <p className='break-all'>
            {officeText('Empfänger', 'Recipient')} · {value.recipient.address}
          </p>
          <p>
            {officeText('Betreff', 'Subject')} · {officeText('Statusbericht', 'Status report')} ·{' '}
            {value.label}
          </p>
          <p>
            {officeText(
              'Im gewählten Zeitraum enthält die Projektakte',
              'During the selected period, the project record contains',
            )}{' '}
            {value.events?.length}{' '}
            {officeText(
              'Verlaufseinträge. Zum Stichtag sind',
              'activity entries. As of the cutoff,',
            )}{' '}
            {value.followUps?.length} {officeText('Aufgaben offen.', 'tasks are open.')}
          </p>
          <p>
            {officeText(
              'Anlagen: keine · Ziel: lokaler Entwurf',
              'Attachments: none · Target: local draft',
            )}
          </p>
        </>
      )}
      {value.partial && (
        <p role='status'>
          {officeText(
            'Der Umfang ist begrenzt. Weitere Belege stehen in der Quellansicht.',
            'Results are limited. View the source for additional evidence.',
          )}
        </p>
      )}
    </div>
  );
}

function eventLabel(action: string, officeText: Translate) {
  switch (action) {
    case 'created':
    case 'create':
      return officeText('Angelegt', 'Created');
    case 'updated':
    case 'update':
      return officeText('Geändert', 'Updated');
    case 'status':
    case 'stage':
      return officeText('Status geändert', 'Status changed');
    case 'comment':
      return officeText('Kommentar', 'Comment');
    case 'mail':
      return officeText('E-Mail', 'Email');
    default:
      return officeText('Verlaufseintrag', 'Activity entry');
  }
}
