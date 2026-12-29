import { useTranslation } from '@nocobase/i18n/client';
import { caseDayText } from '../../locales/office-case-day.js';
import { CaseBriefing } from './office-case-briefing.js';
import { dayKey } from './office-case-day.js';
import { Receivables } from './office-receivables.js';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Input } from '#components/ui/input';
import { OfficeDate } from '#components/office/office-date';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useId,
  useLayoutEffect,
} from 'react';
import {
  caseReport,
  type Selection,
} from '../../../server/providers/crm/office-fall-view.js';
import { correction } from '../../../server/providers/crm/office-fall-ledger.js';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import type { CaseView } from './office-work-views.js';
import type { Result } from './office-mail-actions.js';
import type { Config } from './office-preview-config.js';

function evidenceKey(row: CaseRow) {
  return JSON.stringify([
    row.id,
    row.source,
    row.version,
    row.section,
    row.day,
    row.copyDigest,
    row.expires,
    row.evidenceIssue,
    row.position?.order,
    row.position?.document,
    row.position?.line,
    row.finance?.scenario,
    row.finance?.period,
  ]);
}

type EvidenceSelection = {
  key: string;
  view: number;
  trigger?: string;
  scrollTop?: number;
};

export type CaseProps = {
  profileId: string;
  cases: CaseRow[];
  appendCase: (item: Result) => void;
};
export function CasePanel({
  data,
  c,
  view,
  go,
  results,
  render,
}: {
  data: CaseProps;
  c: Config;
  view: number;
  go: (n: number) => void;
  results: Result[];
  render: (model: CaseView) => React.ReactNode;
}) {
  const { t, i18n } = useTranslation('crm');
  const locale = i18n.language?.split('-')[0];
  const unavailable = i18n.exists?.('crm.caseDay.unavailable', { ns: 'crm' })
    ? t('crm.caseDay.unavailable', { ns: 'crm' })
    : (locale === 'zh'
        ? caseDayText.zh
        : locale === 'en'
          ? caseDayText.en
          : caseDayText.de
      ).unavailable;
  const [filters, setFilters] = useState<Partial<Selection>>({});
  const [openComparisons, setOpenComparisons] = useState<string[]>([]);
  const originId = useId();
  const returnTo = useRef<EvidenceSelection>(undefined);
  const listHeading = useRef<HTMLParagraphElement>(null);
  const focusEvidence = useCallback((node: HTMLElement | null) => {
    node?.focus();
  }, []);
  const [opened, setOpened] = useState<EvidenceSelection | 'unavailable'>();
  useLayoutEffect(() => {
    if (opened || !returnTo.current) return;
    const { trigger, scrollTop } = returnTo.current;
    returnTo.current = undefined;
    const control =
      (trigger && document.getElementById(trigger)) || listHeading.current;
    const pane = control?.closest('.aWork');
    if (pane && scrollTop !== undefined) pane.scrollTop = scrollTop;
    control?.focus({ preventScroll: !!pane && scrollTop !== undefined });
  }, [opened]);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const expiry = Math.min(
      midnight.getTime(),
      ...data.cases.map((r) => r.expires).filter((x) => x > now),
    );
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(1, Math.min(2147483647, expiry - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [data.cases, now]);
  const configured = data.cases.some((r) => r.binding);
  const rows = data.cases.filter(
    (r) =>
      (!configured || r.binding?.views.includes(view)) &&
      r.profile === data.profileId &&
      r.account === c.account &&
      r.expires > now,
  );
  const prices = c.allowPrice === '1';
  const write =
    c.role === 'Eigentümer' && c.write === '1' && c.allowRules === '1';
  const access = c.access === '1' && c.read === '1' && c.crm !== '0';
  if (!write && (reason || target)) {
    setReason('');
    setTarget('');
  }
  if (opened && opened !== 'unavailable' && opened.view !== view) {
    setOpened(undefined);
    setReason('');
    setTarget('');
  }
  function forgetEvidence() {
    setOpened('unavailable');
    setReason('');
    setTarget('');
  }
  if (!rows.length || !access) {
    if (opened && opened !== 'unavailable') forgetEvidence();
    return (
      <p
        role='alert'
        tabIndex={-1}
        ref={opened === 'unavailable' ? focusEvidence : undefined}
      >
        Kein Zugriff auf die Auswahl.
      </p>
    );
  }
  const subject = filters.subject ?? rows[0].subject;
  const selected = rows.filter((r) => r.subject === subject);
  const first = selected[0];
  if (!first) {
    if (opened && opened !== 'unavailable') forgetEvidence();
    return (
      <Button
        variant='ghost'
        data-office-action=''
        type='button'
        ref={opened === 'unavailable' ? focusEvidence : undefined}
        onClick={() => {
          setFilters({});
          setOpened(undefined);
        }}
      >
        Auswahl zurücksetzen
      </Button>
    );
  }
  const purpose = selected.some((r) => r.purpose === filters.purpose)
    ? filters.purpose!
    : first.purpose;
  const scope = selected.filter((r) => r.purpose === purpose);
  const pos = scope.find((r) => r.position)?.position;
  const money = scope.find((r) => r.finance)?.finance;
  const q: Selection = {
    profile: data.profileId,
    account: c.account,
    subject,
    from: scope.map((r) => r.day).sort()[0],
    cutoff: dayKey(new Date(now)),
    scenario: money?.scenario ?? '',
    period: money?.period ?? '',
    order: pos?.order,
    line: pos?.line,
    ...filters,
    purpose,
    ...(!prices && { scenario: '', period: '' }),
  };
  const change = (patch: Partial<Selection>) => {
    setOpened(undefined);
    setOpenComparisons([]);
    setReason('');
    setTarget('');
    setFilters({ ...filters, ...patch });
  };
  function select(
    label: string,
    key: keyof Selection,
    options: (string | undefined)[],
  ) {
    const values = [
      ...new Set(options.filter((x): x is string => x !== undefined)),
    ];
    if (!values.length) return null;
    return (
      <OfficeSelect
        label={label}
        className='aField'
        clearable={values.includes('')}
        options={values.filter(Boolean).map((id) => ({ id, name: id }))}
        placeholder={'Alle'}
        value={q[key] ?? ''}
        onChange={(next) => {
          const value = next;
          if (key === 'subject' || key === 'purpose') {
            setOpened(undefined);
            setOpenComparisons([]);
            setReason('');
            setTarget('');
            setFilters(
              key === 'subject'
                ? { subject: value }
                : { subject, purpose: value },
            );
          } else change({ [key]: value });
        }}
      />
    );
  }
  let model: ReturnType<typeof caseReport> | undefined;
  try {
    model = caseReport(rows, q, now);
  } catch {
    model = undefined;
  }
  const evidence = new Map<string, CaseRow | null>();
  for (const row of model?.history ?? []) {
    const key = evidenceKey(row);
    evidence.set(key, evidence.has(key) ? null : row);
  }
  const current =
    opened && opened !== 'unavailable' ? evidence.get(opened.key) : undefined;
  if (opened && opened !== 'unavailable' && !current) forgetEvidence();
  function openEvidence(row: CaseRow, button?: HTMLButtonElement) {
    const key = evidenceKey(row);
    if (!evidence.get(key)) return;
    setOpened({
      key,
      view,
      trigger: button?.id,
      scrollTop: button?.closest('.aWork')?.scrollTop,
    });
  }
  function returnToList() {
    if (opened && opened !== 'unavailable') returnTo.current = opened;
    setOpened(undefined);
    setReason('');
    setTarget('');
  }
  function sourceId(kind: string, ...parts: string[]) {
    return (
      originId + '-' + kind + '-' + encodeURIComponent(JSON.stringify(parts))
    );
  }
  function openSource(
    id: string,
    version: string,
    line: string,
    period: string,
    button?: HTMLButtonElement,
  ) {
    const matches = model?.history.filter(
      (row) =>
        row.finance?.scenario === q.scenario &&
        row.finance.period === period &&
        row.position?.document === id &&
        row.position.line === line &&
        row.version === version,
    );
    if (matches?.length === 1) openEvidence(matches[0], button);
    else forgetEvidence();
  }
  const adjustment =
    current && model
      ? correction(
          { rows: model.history, gaps: [] },
          current.id,
          target,
          reason,
        )
      : null;
  const key = JSON.stringify([
    'case',
    data.profileId,
    current?.id,
    current?.version,
    target,
    reason,
  ]);
  const summary = prices ? model?.summary : undefined;
  return (
    <>
      {first.binding && (
        <div className='aLine'>
          <span>
            {'V' + String(view).padStart(2, '0')} · {first.binding.catalog}
          </span>
          <b>
            {first.binding.destination} · {first.version}
          </b>
        </div>
      )}
      {select(
        'Akte',
        'subject',
        rows.map((r) => r.subject),
      )}
      {select(
        'Zweck',
        'purpose',
        selected.map((r) => r.purpose),
      )}
      <CaseBriefing
        key={JSON.stringify([
          data.profileId,
          c.account,
          subject,
          purpose,
          view,
          c.allowPrice,
        ])}
        scope={scope}
        today={dayKey(new Date(now))}
        prices={prices}
      />
      {select('Quelle', 'source', ['', ...scope.map((r) => r.source)])}
      <label className='aField'>
        Suchhinweis
        <Input
          value={q.search ?? ''}
          onChange={(e) => change({ search: e.target.value })}
        />
      </label>
      <label className='aField'>
        Von
        <OfficeDate
          value={q.from}
          onChange={(nextDate) => change({ from: nextDate })}
        />
      </label>
      <label className='aField'>
        Stichtag
        <OfficeDate
          value={q.cutoff}
          onChange={(nextDate) => change({ cutoff: nextDate })}
        />
      </label>
      {select(
        'Vorgang',
        'order',
        scope.map((r) => r.position?.order),
      )}
      {select(
        'Position',
        'line',
        scope.map((r) => r.position?.line),
      )}
      {c.allowPrice === '1' && (
        <>
          {select(
            'Szenario',
            'scenario',
            scope.map((r) => r.finance?.scenario),
          )}
          {select(
            'Preisperiode',
            'period',
            scope.map((r) => r.finance?.period),
          )}
        </>
      )}
      {opened === 'unavailable' && (
        <p role='alert' tabIndex={-1} ref={focusEvidence}>
          {unavailable}
        </p>
      )}
      {!model ? (
        <p role='alert'>Zeitraum, Einheit, Währung oder Zuordnung prüfen.</p>
      ) : (
        <>
          <p tabIndex={-1} ref={listHeading}>
            {model.history.length} zugelassene Belege · {model.needs.count}{' '}
            offen
          </p>
          {model.needs.tasks.map((t) => (
            <div className='aLine' key={t.key}>
              <span>{t.subject}</span>
              <b>{t.type} fehlt</b>
              {write && (
                <Button
                  variant='ghost'
                  data-office-action=''
                  type='button'
                  disabled={results.some(
                    (r) =>
                      r.key ===
                      JSON.stringify([
                        'missing',
                        data.profileId,
                        q.account,
                        q.purpose,
                        t.key,
                      ]),
                  )}
                  onClick={() =>
                    data.appendCase({
                      view: 11,
                      key: JSON.stringify([
                        'missing',
                        data.profileId,
                        q.account,
                        q.purpose,
                        t.key,
                      ]),
                      summary: t.subject + ' · ' + t.type + ' fehlt',
                      status: 'Muster · Nachforderung',
                    })
                  }
                >
                  Nachforderung vormerken
                </Button>
              )}
            </div>
          ))}
          {current ? (
            <section
              className='aResult min-w-0 wrap-anywhere'
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.defaultPrevented) return;
                event.stopPropagation();
                returnToList();
              }}
            >
              <strong tabIndex={-1} ref={focusEvidence}>
                {current.source} · {current.version}
              </strong>
              <p>
                {current.day} · {current.type} · {current.section}
              </p>
              {current.position && (
                <p>
                  {current.position.document} · {current.position.line} ·{' '}
                  {current.position.quantity} {current.position.unit}
                </p>
              )}
              {c.allowPrice === '1' && current.finance && (
                <p>
                  {current.finance.reference || 'Kein Beleg'} ·{' '}
                  {current.finance.minor ?? 'Unbekannt'}{' '}
                  {current.finance.currency} · kleinste Einheit
                </p>
              )}
              {write &&
                results
                  .filter((r) =>
                    r.key.startsWith(
                      JSON.stringify([
                        'case',
                        data.profileId,
                        current.id,
                        current.version,
                      ]).slice(0, -1) + ',',
                    ),
                  )
                  .map((r) => <p key={r.key}>{r.summary}</p>)}
              {write && (
                <Disclosure>
                  <CollapsibleTrigger>Zuordnung korrigieren</CollapsibleTrigger>
                  <CollapsibleContent keepMounted>
                    <label>
                      Vorgang
                      <Input
                        maxLength={120}
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                      />
                    </label>
                    <label>
                      Grund
                      <Input
                        maxLength={300}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <Button
                      variant='ghost'
                      data-office-action=''
                      type='button'
                      disabled={
                        !adjustment || results.some((r) => r.key === key)
                      }
                      onClick={() =>
                        data.appendCase({
                          view: 20,
                          key,
                          summary: [
                            current.id,
                            current.version,
                            target,
                            reason,
                          ].join(' · '),
                          status: 'Muster · Korrektur vorgemerkt',
                        })
                      }
                    >
                      Korrektur vormerken
                    </Button>
                  </CollapsibleContent>
                </Disclosure>
              )}
              <Button
                variant='ghost'
                data-office-action=''
                type='button'
                onClick={returnToList}
              >
                Zurück zur Auswahl
              </Button>
            </section>
          ) : (
            <>
              {view === 13 &&
                model.order &&
                render({
                  order: model.order,
                  receipts: model.positions,
                  delivery: model.positions.map((p) => p.document).join(', '),
                  report: summary,
                  openSource: (id, version, line, button) =>
                    openSource(id, version, line, q.period, button),
                  sourceButtonId: (id, version, line) =>
                    sourceId('delivery', id, version, line),
                })}
              {summary && view === 13 && (
                <>
                  <p>
                    {summary.deliveries} Lieferungen · {summary.quantity}{' '}
                    {summary.filter.unit} · {summary.filter.priceBasis}
                  </p>
                  {summary.items.length > 0 && (
                    <Receivables
                      summary={summary}
                      open={(id, version, line, button) =>
                        openSource(id, version, line, q.period, button)
                      }
                      sourceButtonId={(group, id, version, line) =>
                        sourceId('receivable', group, id, version, line)
                      }
                    />
                  )}
                  {!model.order && (
                    <>
                      {summary.rows.map((r) => (
                        <div
                          className='aLine'
                          key={JSON.stringify([r.id, r.line])}
                        >
                          <span>
                            {r.id} · {r.line}
                          </span>
                          <b>
                            {r.issue
                              ? {
                                  missing: 'Kein Beleg',
                                  unknown: 'Unbekannt',
                                  unassigned: 'Zuordnung offen',
                                  overlap: 'Überschneidung',
                                }[r.issue]
                              : r.signed}
                          </b>
                        </div>
                      ))}
                      <p>
                        {summary.total} {summary.filter.currency} · kleinste
                        Einheit
                      </p>
                    </>
                  )}
                  {model.comparisons.map((x) => (
                    <Disclosure
                      key={x.right.filter.period}
                      open={openComparisons.includes(x.right.filter.period)}
                      onOpenChange={(open) => {
                        const period = x.right.filter.period;
                        setOpenComparisons((previous) =>
                          open
                            ? [...previous, period]
                            : previous.filter((item) => item !== period),
                        );
                      }}
                    >
                      <CollapsibleTrigger>
                        {x.right.filter.period} · Differenz{' '}
                        {x.difference ?? 'offen'}
                      </CollapsibleTrigger>
                      <CollapsibleContent keepMounted>
                        <p>
                          {x.left.total} − {x.right.total}
                        </p>
                        {[...x.left.rows, ...x.right.rows].map((r) => (
                          <Button
                            variant='ghost'
                            data-office-action=''
                            type='button'
                            key={JSON.stringify([r.period, r.id, r.line])}
                            id={sourceId(
                              'comparison',
                              x.right.filter.period,
                              r.period,
                              r.id,
                              r.line,
                              r.version,
                            )}
                            onClick={(event) =>
                              openSource(
                                r.id,
                                r.version,
                                r.line,
                                r.period,
                                event.currentTarget,
                              )
                            }
                          >
                            {r.id} · {r.line} · {r.signed ?? 'offen'}
                          </Button>
                        ))}
                      </CollapsibleContent>
                    </Disclosure>
                  ))}
                  <a
                    download='Auswertung.json'
                    href={
                      'data:application/json;charset=utf-8,' +
                      encodeURIComponent(JSON.stringify(summary))
                    }
                  >
                    Auswertung exportieren
                  </a>
                </>
              )}
              {model.history.map((r, index) => {
                const key = evidenceKey(r);
                const ambiguous = !evidence.get(key);
                return (
                  <Button
                    variant='ghost'
                    data-office-action=''
                    type='button'
                    className='h-auto min-h-11 max-w-full whitespace-normal text-start wrap-anywhere'
                    data-case-evidence-row=''
                    key={ambiguous ? JSON.stringify([key, index]) : key}
                    id={ambiguous ? undefined : sourceId('history', key)}
                    disabled={ambiguous}
                    onClick={(event) => openEvidence(r, event.currentTarget)}
                  >
                    {r.day} · {r.source} · {r.version} · {r.type}
                  </Button>
                );
              })}
              <div className='aRow'>
                {[9, 11, 13, 18]
                  .filter(
                    (n) =>
                      n !== view &&
                      (!configured ||
                        rows.some((r) => r.binding?.views.includes(n))),
                  )
                  .map((n) => (
                    <Button
                      variant='ghost'
                      data-office-action=''
                      type='button'
                      key={n}
                      onClick={() => go(n)}
                    >
                      {
                        (
                          {
                            9: 'Akte',
                            11: 'Aufgaben',
                            13: 'Auswertung',
                            18: 'Belege',
                          } as Record<number, string>
                        )[n]
                      }
                    </Button>
                  ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
