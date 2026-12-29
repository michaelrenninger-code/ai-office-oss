import { CasePriorities } from './CasePriorities.js';
import {
  casePriorities,
  resolveCaseDestination,
  type CaseDestination,
} from './case-priorities.js';
import { caseQuestionsText } from '../../locales/office-case-questions.js';
import { CaseQuestions, type ReadOriginal } from './CaseQuestions.js';
import { caseKey, type Question } from './case-questions.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Empty, EmptyDescription } from '#components/ui/empty';
import { useCrmText } from '#components/crm/api';
import type { ModuleQuery, ModuleView } from '../../c-modules.js';
import { moduleText } from '../../locales/c-modules.js';
import { CaseBriefing } from '../settings/office-case-briefing.js';
import { dayKey } from '../settings/office-case-day.js';
import { TransferSelect } from './TransferFields.js';

export function CaseModule({
  profileId,
  search,
  noMatches,
  readOriginal,
  reviewCopy,
  searchCopies,
  data,
  error,
  reload,
  back,
}: {
  profileId: string;
  search: string;
  noMatches: string;
  readOriginal?: ReadOriginal;
  searchCopies?: (
    request: NonNullable<ModuleQuery['caseSearch']>,
    signal?: AbortSignal,
  ) => Promise<NonNullable<ModuleView['caseMatches']>>;
  reviewCopy?: (row: string) => void;
  data?: ModuleView;
  error?: unknown;
  reload: () => void;
  back: () => void;
}) {
  const { language } = useCrmText();
  const officeText = moduleText(language);
  const [selected, setSelected] = useState<string | null>();
  const [opening, setOpening] = useState<{
    destination: CaseDestination;
    before: ModuleView;
  }>();
  const focusFrom = useRef<Element | null | undefined>(undefined);
  const [request, setRequest] = useState<{
    key: string;
    question: Question;
    previous: WeakSet<ModuleView>;
  }>();
  const [clock, setClock] = useState(Date.now);
  const query = search.toLocaleLowerCase(language);
  const { groups, items, destinations } = casePriorities(
    (data?.cases ?? []).filter(({ subject, purpose }) =>
      `${subject} ${purpose}`.toLocaleLowerCase(language).includes(query),
    ),
    profileId,
    clock,
  );
  const target = useRef<HTMLElement>(null);
  const unavailable = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!data?.cases?.length) return;
    const next = new Date(clock);
    next.setHours(24, 0, 0, 0);
    const expires = Math.min(
      next.getTime(),
      ...data.cases.map((r) => r.expires).filter((x) => x > clock),
    );
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.max(1, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data, clock]);
  const options = [...groups].map(([id, [r]]) => ({
    id,
    name: [
      r.subject,
      r.purpose,
      ...(r.account === 'profile:' + profileId ? [] : [r.account]),
    ].join(' · '),
  }));
  const refreshed =
    Boolean(error) || (data !== undefined && data !== opening?.before);
  const destination =
    opening && refreshed
      ? error
        ? null
        : (resolveCaseDestination(groups, opening.destination) ?? null)
      : selected;
  const id =
    destination === undefined
      ? options[0]?.id
      : destination && groups.has(destination)
        ? destination
        : '';
  const scope = groups.get(id);
  // Resolve once against the first refreshed response. Later data must not
  // reopen a previously refused destination.
  if (opening && refreshed) {
    setOpening(undefined);
    setSelected(destination);
  }
  useLayoutEffect(() => {
    if (opening || focusFrom.current === undefined) return;
    const trigger = focusFrom.current;
    focusFrom.current = undefined;
    const next = scope ? target.current : unavailable.current;
    const active = next?.ownerDocument.activeElement;
    if (next && (active === next.ownerDocument.body || active === trigger))
      next.focus();
  }, [opening, refreshed, destination, scope]);
  return (
    <section className='grid min-w-0 gap-3'>
      {error ? (
        <p ref={unavailable} tabIndex={-1} role='alert'>
          {officeText('denied')}
        </p>
      ) : !data ? (
        <p role='status'>{officeText('loading')}</p>
      ) : !options.length ? (
        <Empty role='status' className='border'>
          <EmptyDescription>
            {search ? noMatches : officeText('noCases')}
          </EmptyDescription>
        </Empty>
      ) : (
        <>
          <CasePriorities
            data-office-cluster='panel'
            items={items}
            onOpen={(key) => {
              const destination = destinations.get(key);
              if (!destination) return;
              focusFrom.current = document.activeElement;
              setOpening({
                destination,
                before: data,
              });
              setRequest(undefined);
              setClock(Date.now());
              reload();
            }}
          />
          {!scope && (
            <p ref={unavailable} tabIndex={-1} role='alert'>
              {caseQuestionsText(language)('unavailable')}
            </p>
          )}
          {(options.length > 1 || !scope) && (
            <div className='min-w-0'>
              <TransferSelect
                label={officeText('subject')}
                placeholder={officeText('chooseCase')}
                value={id}
                options={options}
                onChange={(value) => {
                  setRequest(undefined);
                  focusFrom.current = undefined;
                  setOpening(undefined);
                  setSelected(value || undefined);
                }}
              />
            </div>
          )}
          {scope && (
            <>
              <strong ref={target} tabIndex={-1} className='wrap-anywhere'>
                {scope[0].subject} · {scope[0].purpose}
              </strong>
              {data.canReviewCopies &&
                reviewCopy &&
                scope
                  .filter((row) => row.evidenceIssue === 'pending')
                  .map((row) => (
                    <Button
                      type='button'
                      key={row.id}
                      variant='outline'
                      className='h-auto min-h-(--office-touch-target) whitespace-normal'
                      onClick={() => {
                        setRequest(undefined);
                        setSelected(id);
                        reviewCopy(row.id);
                      }}
                    >
                      {officeText('checkCopy')} · {row.day} · {row.section}
                    </Button>
                  ))}
              <CaseQuestions
                key={caseKey(scope[0])}
                language={language}
                readOriginal={readOriginal}
                now={clock}
                scope={scope}
                today={dayKey(new Date(clock))}
                question={
                  request?.key === caseKey(scope[0]) &&
                  !request.previous.has(data)
                    ? request.question
                    : undefined
                }
                ask={(question) => {
                  // Every answer requires a new profileModules response. The
                  // free text stays in the browser, never in the request.
                  setClock(() => Date.now());
                  setSelected(id);
                  setRequest({
                    key: caseKey(scope[0]),
                    question,
                    previous: new WeakSet([data]),
                  });
                  reload();
                }}
              />
              <CaseBriefing
                searchCopies={searchCopies}
                key={'briefing-' + caseKey(scope[0])}
                readOriginal={readOriginal}
                scope={scope}
                prices={scope.some((r) => r.finance)}
                today={dayKey(new Date(clock))}
                defaultOpen
              />
            </>
          )}
        </>
      )}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          className='min-h-(--office-touch-target)'
          onClick={back}
        >
          {officeText('back')}
        </Button>
      </div>
    </section>
  );
}
