import { ProjectFollow, type Proposal } from './project-follow.js';
import { ProjectTaskLinks } from './project-task-links.js';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import { useState, useRef, useEffect } from 'react';
import { createUuid } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { ListChecks, ChevronDown, ChevronRight } from 'lucide-react';
import { useCrmApi } from '#components/crm/api';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '#components/ui/select';
import { useTrialAccess } from '../pages/settings/office-trial-access.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { runText } from '../locales/crm/acquisition-runs.js';
import { acquisitionProjectText } from './project-text.js';
import {
  projectEndpoint,
  type ProjectStep,
  type ProjectKnowledge,
} from './project-definition.js';
type Context = { projectId: string; profileId: string; revision: number };
type Page = {
  steps: ProjectStep[];
  step?: string;
  records: { id: string; name: string }[];
  total: number;
  remaining: number;
  knowledge?: string[];
};
type Review = {
  id: string;
  confirmation: string;
  record: string;
  source: string;
  sourceId: string;
  companyId: string;
  contactId?: string;
  related: {
    tasks: { id: string; name: string; calendarDay?: string }[];
    opportunities: { id: string; name: string }[];
  };
  originals?: { id: string; subject: string; at: string }[];
  timeZone: string;
  historyCount: number;
  knowledge: ProjectKnowledge[];
  offer: string;
  limits: string;
  canSave: boolean;
  saved: string;
  result: (Pick<ProjectStep, 'name' | 'target' | 'kind' | 'skill'> & {
    blocked: boolean;
    research?: {
      evidence: {
        id: string;
        revision: number;
        label: string;
        source: string;
        locator: string;
        detail: string;
      }[];
    };
    summary: string;
    actions: string[];
    labels: string[];
    questions: string[];
    instruction: string;
  })[];
};
export function ProjectRuns({
  canOpenMail,
  ...ctx
}: Context & { canOpenMail?: boolean }) {
  const { i18n } = useTranslation();
  const t = runText(i18n.language),
    copy = acquisitionProjectText(i18n.language);
  const api = useCrmApi();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page>(),
    [review, setReview] = useState<Review>(),
    [record, setRecord] = useState('');
  const [created, setCreated] = useState<Proposal & { id: string }>();
  const pending = useRef<AbortController | null>(null);
  const step = page?.steps.find((s) => s.name === page.step);
  const evidence = [
    ...new Map(
      (
        review?.result.flatMap((item) => item.research?.evidence ?? []) ?? []
      ).map((f) => [f.id, f]),
    ).values(),
  ];
  function clear() {
    pending.current?.abort();
    setCreated(undefined);
    setReview(undefined);
    setError(false);
    setBusy(false);
  }
  useTrialAccess(ctx.profileId, () => {
    clear();
    setPage(undefined);
    setOpen(false);
    setSearch('');
    setRecord('');
  });
  useEffect(() => () => pending.current?.abort(), []);
  async function request<T>(
    payload: object,
    accept: (value: T) => void,
    operationKey?: string,
    path = '/run',
  ) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError(false);
    setBusy(true);
    try {
      const { data } = await api<{ data: T }>(
        projectEndpoint + path,
        'POST',
        { ...ctx, ...payload },
        operationKey,
        controller.signal,
      );
      if (!controller.signal.aborted) accept(data);
    } catch {
      if (!controller.signal.aborted) {
        setPage(undefined);
        setReview(undefined);
        setError(true);
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function list(
    next?: string,
    start = 0,
    term = search,
    pendingOnly = onlyOpen,
  ) {
    clear();
    setPage(undefined);
    setOffset(start);
    void request<Page>(
      {
        action: 'list',
        step: next,
        search: term,
        offset: start,
        onlyOpen: pendingOnly,
      },
      (data) => {
        setPage(data);
        setRecord(data.records[0]?.id ?? '');
      },
    );
  }
  function preview() {
    clear();
    void request<Review>(
      { action: 'preview', step: page?.step, record },
      setReview,
    );
  }
  function follow(proposal: Proposal, key: string) {
    if (!review?.saved || busy || created) return;
    void request<Proposal & { id: string }>(
      {
        ...proposal,
        runId: review.id,
        step: page?.step,
        record,
        confirmation: review.confirmation,
      },
      setCreated,
      key,
      '/follow',
    );
  }
  function save() {
    if (!review) return;
    void request<{ id: string; saved: string }>(
      {
        action: 'save',
        step: page?.step,
        record,
        confirmation: review.confirmation,
      },
      (data) => {
        if (data.id === review.id) {
          setReview({ ...review, saved: data.saved });
          setPage((prev) =>
            prev
              ? { ...prev, remaining: Math.max(0, prev.remaining - 1) }
              : prev,
          );
        }
      },
      Date.now() + '.' + createUuid(),
    );
  }
  return (
    <Disclosure
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        setSearch('');
        if (value) list(undefined, 0, '');
        else clear();
      }}
      className='rounded-xl border bg-card text-card-foreground'
    >
      <CollapsibleTrigger className='flex w-full items-center gap-2 p-4 text-start font-semibold'>
        <ListChecks className='size-4 text-primary' />
        {t('run')}
        <span className='ms-auto text-xs font-normal text-muted-foreground'>
          V{ctx.revision}
        </span>
        {open ? (
          <ChevronDown className='size-4' />
        ) : (
          <ChevronRight className='size-4' />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className='grid gap-4 border-t p-4'>
        {busy && <p role='status'>{t('wait')}</p>}
        {error && (
          <div role='alert'>
            {t('error')}{' '}
            <Button type='button' variant='outline' onClick={() => list()}>
              {copy.retry}
            </Button>
          </div>
        )}
        {page && !step && <p>{t('idle')}</p>}
        {page && step && (
          <>
            <div className='grid gap-3 lg:grid-cols-2'>
              <label className='grid min-w-0 gap-1 text-sm'>
                {copy.steps}
                <Select<string>
                  value={step.name}
                  disabled={busy}
                  onValueChange={(value) => {
                    if (value) {
                      setSearch('');
                      list(value, 0, '');
                    }
                  }}
                >
                  <SelectTrigger aria-label={copy.steps} className='w-full'>
                    <SelectValue>{step.name}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {page.steps.map((s) => (
                      <SelectItem key={s.name} value={s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <div className='grid content-center gap-1 text-sm'>
                <strong>
                  {copy[step.kind]} · {step.skill}
                </strong>
                <span className='text-muted-foreground'>
                  {copy[step.source]} → {copy[step.target]}
                </span>
              </div>
            </div>
            {!page.knowledge?.length ? (
              <p role='alert'>{t('expired')}</p>
            ) : (
              <>
                <form
                  className='flex items-center gap-2'
                  onSubmit={(e) => {
                    e.preventDefault();
                    list(step.name);
                  }}
                >
                  <Input
                    value={search}
                    maxLength={120}
                    aria-label={t('search')}
                    placeholder={copy.findResource}
                    onChange={(e) => {
                      clear();
                      setSearch(e.target.value);
                      setRecord('');
                    }}
                  />
                  <Button type='submit' variant='outline' disabled={busy}>
                    {t('search')}
                  </Button>
                  <Button
                    type='button'
                    variant={onlyOpen ? 'secondary' : 'outline'}
                    aria-pressed={onlyOpen}
                    disabled={busy}
                    onClick={() => {
                      setOnlyOpen(!onlyOpen);
                      list(step.name, 0, search, !onlyOpen);
                    }}
                  >
                    {t('open')} · {page.remaining}
                  </Button>
                </form>
                {page.records.length ? (
                  <div className='flex flex-wrap items-end gap-3'>
                    <label className='grid min-w-0 grow gap-1 text-sm'>
                      {t('list')} · {page.total}
                      <Select<string>
                        value={record || null}
                        disabled={busy}
                        onValueChange={(value) => {
                          if (value) {
                            clear();
                            setRecord(value);
                          }
                        }}
                      >
                        <SelectTrigger
                          aria-label={t('list')}
                          className='w-full'
                        >
                          <SelectValue>
                            {page.records.find((r) => r.id === record)?.name ??
                              t('search')}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {page.records.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {r.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                    {offset > 0 && (
                      <Button
                        type='button'
                        variant='outline'
                        onClick={() => list(step.name, offset - 30)}
                      >
                        {t('prev')}
                      </Button>
                    )}
                    {offset + 30 < page.total && (
                      <Button
                        type='button'
                        variant='outline'
                        onClick={() => list(step.name, offset + 30)}
                      >
                        {t('next')}
                      </Button>
                    )}
                    <Button
                      type='button'
                      disabled={!record || busy}
                      onClick={preview}
                    >
                      {t('review')}
                    </Button>
                  </div>
                ) : (
                  <p>{t('none')}</p>
                )}
              </>
            )}
          </>
        )}
        {review && (
          <section className='grid gap-3 wrap-anywhere'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 className='font-semibold'>{review.record}</h3>
              <AcquisitionLink
                className='acq-link'
                to={'/companies/' + encodeURIComponent(review.companyId)}
              >
                {t('company')}
              </AcquisitionLink>
            </div>
            {review.contactId && (
              <AcquisitionLink
                className='acq-link'
                to={'/contacts/' + encodeURIComponent(review.contactId)}
              >
                {copy.contacts}
              </AcquisitionLink>
            )}
            {review.result.map((r) => (
              <article
                key={r.name}
                className='grid gap-2 rounded-lg bg-muted/50 p-4 text-sm'
              >
                <h4 className='font-semibold'>
                  {copy[r.target]} · {r.name}
                </h4>
                <p>{r.summary}</p>
                {!!r.labels.length && (
                  <p className='font-medium'>{r.labels.join(' · ')}</p>
                )}
                {!!r.questions.length && (
                  <div>
                    <strong>{t('questions')}</strong>
                    <ul className='list-disc ps-5'>
                      {r.questions.map((q) => (
                        <li key={q}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <strong>{t('action')}</strong>
                  {r.actions.map((a) => (
                    <p key={a}>{a}</p>
                  ))}
                </div>
              </article>
            ))}
            <Disclosure>
              <CollapsibleTrigger className='flex items-center gap-2 text-sm font-medium'>
                {t('evidence')}
                <ChevronDown className='size-4' />
              </CollapsibleTrigger>
              <CollapsibleContent className='mt-3 grid gap-3 border-s ps-4 text-sm'>
                <p>
                  {review.source}
                  <br />
                  {review.sourceId} · {t('history')} {review.historyCount}
                </p>
                <p>
                  {review.offer} · {review.limits}
                </p>
                {review.knowledge.map((k) => (
                  <div key={k.name}>
                    <strong>{k.name}</strong>
                    <p>{k.content}</p>
                    <p className='text-muted-foreground'>
                      {k.source} {k.validUntil}
                    </p>
                  </div>
                ))}
                {review.result.map((r) => (
                  <div key={r.name}>
                    <strong>{r.skill}</strong>
                    <p className='whitespace-pre-line'>{r.instruction}</p>
                  </div>
                ))}
              </CollapsibleContent>
            </Disclosure>
            {Boolean(evidence.length) && (
              <Disclosure>
                <CollapsibleTrigger className='flex items-center gap-2 text-sm font-medium'>
                  {t('facts')} · {evidence.length}
                  <ChevronDown className='size-4' />
                </CollapsibleTrigger>
                <CollapsibleContent className='mt-2 grid gap-3 text-sm'>
                  {evidence.map((f) => (
                    <div key={f.id} className='grid gap-1 border-s ps-3'>
                      <strong>{f.label}</strong>
                      <p>{f.detail}</p>
                      <p className='text-muted-foreground'>
                        {[f.source, f.locator, 'V' + f.revision]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  ))}
                </CollapsibleContent>
              </Disclosure>
            )}
            {canOpenMail && !!review.originals?.length && (
              <Disclosure>
                <CollapsibleTrigger className='flex items-center gap-2 text-sm font-medium'>
                  {t('mail')} · {review.originals.length}
                  <ChevronDown className='size-4' />
                </CollapsibleTrigger>
                <CollapsibleContent className='mt-2 grid gap-2'>
                  {review.originals.map((m) => (
                    <AcquisitionLink
                      className='acq-link'
                      key={m.id}
                      to={
                        '/mail?' +
                        new URLSearchParams({
                          acquisitionEvent: m.id,
                        }).toString()
                      }
                    >
                      {[m.at, m.subject].filter(Boolean).join(' · ') ||
                        t('mail')}
                    </AcquisitionLink>
                  ))}
                </CollapsibleContent>
              </Disclosure>
            )}
            <ProjectTaskLinks tasks={review.related.tasks} />
            {review.related.opportunities.length > 0 && (
              <div className='grid gap-1'>
                <strong>{copy.opportunities}</strong>
                {review.related.opportunities.map((o) => (
                  <AcquisitionLink
                    key={o.id}
                    className='acq-link'
                    to={'/opportunities/' + encodeURIComponent(o.id)}
                  >
                    {o.name}
                  </AcquisitionLink>
                ))}
              </div>
            )}
            {!review.saved && (
              <p className='text-sm text-muted-foreground'>{t('notice')}</p>
            )}
            {created ? (
              <div role='status' className='grid gap-2'>
                <strong>{t('created')}</strong>
                {created.target === 'taskProposal' ? (
                  <ProjectTaskLinks
                    tasks={[
                      {
                        id: created.id,
                        name: created.name,
                        calendarDay: created.date,
                      },
                    ]}
                  />
                ) : (
                  <AcquisitionLink
                    className='acq-link'
                    to={'/opportunities/' + encodeURIComponent(created.id)}
                  >
                    {created.name}
                  </AcquisitionLink>
                )}
              </div>
            ) : (
              review.saved &&
              review.canSave &&
              (['taskProposal', 'opportunityProposal'] as const).map(
                (target) =>
                  review.result.some(
                    (r) => r.target === target && r.blocked === false,
                  ) && (
                    <ProjectFollow
                      key={review.id + target}
                      busy={busy}
                      zone={review.timeZone}
                      target={target}
                      onConfirm={follow}
                    />
                  ),
              )
            )}
            {review.saved && page && page.remaining > 0 && (
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  setOnlyOpen(true);
                  list(page.step, 0, search, true);
                }}
              >
                {t('resume')}
              </Button>
            )}
            {review.saved ? (
              <p role='status'>
                {t('saved')} ·{' '}
                {new Date(review.saved).toLocaleString(i18n.language)}
              </p>
            ) : (
              review.canSave && (
                <Button
                  className='justify-self-start'
                  type='button'
                  disabled={busy}
                  onClick={save}
                >
                  {t('save')}
                </Button>
              )
            )}
          </section>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
