import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {
  ApiClientError,
  createUuid,
  useSubmission,
} from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { z } from 'zod';
import type {
  editorChangeResult,
  editorCountrySuggestionResult,
} from '../../../server/providers/crm/office-editor-change.js';
import {
  useCrmApi,
  useCrmQuery,
  useLiveSessionUserId,
  useSessionUserId,
} from '../../components/crm/api.js';
import { CountryLabel } from '../../components/crm/geography.js';
import { auditorText } from '../../locales/office-auditor.js';
import { countryCostText } from '../../locales/office-country-cost.js';
import { filterText } from '../../locales/office-filter-review.js';
import { useTrialAccess } from './office-trial-access.js';

type Result = (typeof editorChangeResult)['_output'];
type Outcome = (typeof editorCountrySuggestionResult)['_output'];
type Subject = Pick<
  Result,
  'operationId' | 'flowId' | 'profileId' | 'baseRevision' | 'sequence' | 'start'
>;
type Props = {
  owner: string;
  subject: Subject;
  countries: string[];
  onReview: (mandateId: string, result: Result) => void;
  onCancel: () => void;
};

type Mandate = { id: string; label: string };
const root = 'systemSettings/officeFlows/manual';
const amount = z.string().regex(/^\d+$/u);
const quoteSchema = z.object({
  status: z.literal('quote'),
  reviewId: z.string().refine((value) => value.trim().length > 0),
  modelId: z.string().trim().min(1),
  priceVersion: z.string().trim().min(1),
  ceiling: amount,
  expiresAt: z.number().int().positive().max(8_640_000_000_000_000),
  countries: z.array(z.string()),
});
type Quote = z.infer<typeof quoteSchema>;
const rejection = z.enum([
  'unavailable',
  'blocked',
  'invalid',
  'replay',
  'budget',
]);
type Notice =
  z.infer<typeof rejection> | 'expired' | 'withdrawn' | 'uncertain' | 'done';
type Request = Pick<Props, 'owner' | 'subject' | 'countries'> & {
  mandateId: string;
} & (
    | { action: 'preview' }
    | { action: 'confirm'; confirm: true; reviewId: string }
  );

function sameCountries(expected: readonly string[], received: unknown) {
  return (
    Array.isArray(received) &&
    received.length === expected.length &&
    new Set(received).size === received.length &&
    expected.every((country) => received.includes(country))
  );
}

function matchesReview(
  result: Result | undefined,
  subject: Subject,
  countries: string[],
) {
  return (
    !!result &&
    (result.status === 'checked' || result.status === 'rejected') &&
    result.changeType === 'companyCountries' &&
    result.operationId === subject.operationId &&
    result.flowId === subject.flowId &&
    result.profileId === subject.profileId &&
    result.baseRevision === subject.baseRevision &&
    result.sequence === subject.sequence &&
    result.start === subject.start &&
    Number.isSafeInteger(result.expiresAt) &&
    result.expiresAt > Date.now() &&
    sameCountries(countries, result.countrySelection)
  );
}

export function CountryCost(props: Props) {
  const liveUser = useLiveSessionUserId();
  const sessionUser = useSessionUserId();
  const { i18n } = useTranslation();
  const text = countryCostText(i18n.language);
  if (!props.owner || liveUser !== props.owner || sessionUser !== props.owner)
    return (
      <div className='space-y-2'>
        <p role='status'>{text('withdrawn')}</p>
        <Button type='button' variant='outline' onClick={props.onCancel}>
          {text('cancel')}
        </Button>
      </div>
    );
  const { operationId, flowId, profileId, baseRevision, sequence, start } =
    props.subject;
  const scope = JSON.stringify(['country-cost', props.owner, operationId]);
  const key = JSON.stringify([
    scope,
    flowId,
    profileId,
    baseRevision,
    sequence,
    start,
    props.countries,
  ]);
  return <CountryCostRequest key={key} {...props} />;
}

function CountryCostRequest({
  owner,
  subject: initialSubject,
  countries,
  onReview,
  onCancel,
}: Props) {
  const [subject, setSubject] = useState(initialSubject);
  const scope = JSON.stringify(['country-cost', owner, subject.operationId]);
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const text = countryCostText(i18n.language);
  // The pointer is a lookup hint only. The server verifies the owner,
  // mandate and profile again. Never store instructions, countries or quotes.
  const recoveryKey = JSON.stringify([
    'office:country-review',
    owner,
    subject.flowId,
    subject.profileId,
    subject.baseRevision,
    subject.sequence,
    subject.start,
  ]);
  type Pointer = { operationId: string; mandateId: string };
  const [pendingReview, setPendingReview] = useState<Pointer | undefined>(
    () => {
      try {
        return z
          .strictObject({
            operationId: z.uuid(),
            mandateId: z.string().min(1).max(64),
          })
          .safeParse(JSON.parse(sessionStorage.getItem(recoveryKey) ?? 'null'))
          .data;
      } catch {
        return;
      }
    },
  );
  const [reading, setReading] = useState(false);
  function remember(pointer: Pointer) {
    setPendingReview(pointer);
    try {
      sessionStorage.setItem(recoveryKey, JSON.stringify(pointer));
    } catch {
      /* Retain the in-memory lookup. */
    }
  }
  function forget(operationId: string) {
    setPendingReview((previous) =>
      previous?.operationId === operationId ? undefined : previous,
    );
    try {
      const current = JSON.parse(
        sessionStorage.getItem(recoveryKey) ?? 'null',
      ) as Pointer | null;
      if (current?.operationId === operationId)
        sessionStorage.removeItem(recoveryKey);
    } catch {
      /* A stale pointer cannot authorize a request. */
    }
  }
  const [mandateId, setMandateId] = useState('');
  const [quote, setQuote] = useState<Quote>();
  const [notice, setNotice] = useState<Notice>();
  const [rejectedReview, setRejectedReview] = useState<Result>();
  const activeRequest = useRef<AbortController | undefined>(undefined);
  const withdraw = useCallback(() => {
    activeRequest.current?.abort();
    setQuote(undefined);
    setRejectedReview(undefined);
    setMandateId('');
    setNotice('withdrawn');
  }, []);
  const access = useTrialAccess(subject.profileId, withdraw);
  useLayoutEffect(() => () => activeRequest.current?.abort(), []);
  const submission = useSubmission({ scope });
  const mandates = useCrmQuery<Mandate[]>(
    `${root}/filterMandates`,
    notice !== 'withdrawn',
  );
  const options =
    notice !== 'withdrawn' &&
    mandates.isSuccess &&
    !mandates.isPlaceholderData &&
    Array.isArray(mandates.data)
      ? mandates.data.filter(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            item.id.trim() &&
            typeof item.label === 'string',
        )
      : [];
  const selected = options.some((item) => item.id === mandateId);
  const validCountries =
    countries.length > 0 &&
    countries.every((code) => /^[A-Z]{2}$/u.test(code)) &&
    sameCountries(countries, countries);
  const stopped =
    !!notice ||
    !!rejectedReview ||
    (submission.pending && !submission.submitting);
  const description =
    notice ??
    (submission.pending && !submission.submitting
      ? 'uncertain'
      : mandates.isError
        ? 'withdrawn'
        : mandates.isPending || mandates.isPlaceholderData
          ? 'loading'
          : !options.length
            ? 'none'
            : undefined);

  useEffect(() => {
    if (!quote || submission.submitting) return;
    function expire() {
      setQuote(undefined);
      setNotice('expired');
    }
    const timer = setTimeout(expire, Math.max(0, quote.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [quote, submission.submitting]);

  function deliverReview(mandateId: string, result: Result) {
    setQuote(undefined);
    if (result.status === 'rejected') {
      setNotice(undefined);
      setRejectedReview(result);
      return;
    }
    setNotice('done');
    onReview(mandateId, result);
  }

  async function recover(pointer: Pointer) {
    if (
      activeRequest.current ||
      submission.submitting ||
      notice === 'withdrawn'
    )
      return;
    const lifetime = new AbortController();
    const stamp = access.current;
    activeRequest.current = lifetime;
    setReading(true);
    try {
      const current = await mandates.refetch();
      if (lifetime.signal.aborted || access.current !== stamp) return;
      if (
        !current.isSuccess ||
        !current.data?.some((item) => item.id === pointer.mandateId)
      )
        return withdraw();
      const { data } = await api<{ data: Result }>(
        root + '/filterChange',
        'POST',
        {
          owner,
          mandateId: pointer.mandateId,
          command: { action: 'status', operationId: pointer.operationId },
        },
        undefined,
        lifetime.signal,
      );
      if (lifetime.signal.aborted || access.current !== stamp) return;
      if (
        !matchesReview(
          data,
          { ...subject, operationId: pointer.operationId },
          countries,
        ) ||
        !data.modelCost
      ) {
        setNotice('uncertain');
        return;
      }
      forget(pointer.operationId);
      deliverReview(pointer.mandateId, data);
    } catch {
      if (!lifetime.signal.aborted && access.current === stamp)
        setNotice('uncertain');
    } finally {
      if (activeRequest.current === lifetime) activeRequest.current = undefined;
      if (!lifetime.signal.aborted) setReading(false);
    }
  }

  async function send(review?: Quote) {
    if (activeRequest.current || stopped || !selected || !validCountries)
      return;
    if (review && review.expiresAt <= Date.now()) {
      setQuote(undefined);
      setNotice('expired');
      return;
    }
    const stamp = access.current;
    const lifetime = new AbortController();
    activeRequest.current = lifetime;
    const base = { owner, mandateId, subject, countries };
    const input: Request = review
      ? { ...base, action: 'confirm', confirm: true, reviewId: review.reviewId }
      : { ...base, action: 'preview' };
    try {
      const answer = await submission.run(
        input,
        async (key, signal, command) => {
          if (review) {
            const current = await mandates.refetch();
            if (
              lifetime.signal.aborted ||
              !current.isSuccess ||
              !Array.isArray(current.data) ||
              !current.data.some((item) => item?.id === command.mandateId)
            )
              return { status: 'withdrawn' as const };
            if (review.expiresAt <= Date.now())
              return { status: 'expired' as const };
          }
          if (command.action === 'confirm')
            remember({
              operationId: command.subject.operationId,
              mandateId: command.mandateId,
            });
          const { data } = await api<{ data: Quote | Outcome }>(
            `${root}/filterModel`,
            'POST',
            command,
            key,
            AbortSignal.any([signal, lifetime.signal]),
          );
          if (command.action === 'preview' && data?.status === 'quote') {
            const parsed = quoteSchema.safeParse(data);
            if (
              parsed.success &&
              sameCountries(command.countries, parsed.data.countries)
            )
              return parsed.data;
          } else if (
            command.action === 'confirm' &&
            data?.status === 'review' &&
            data.source === 'configured' &&
            matchesReview(data.result, command.subject, command.countries)
          ) {
            return data;
          } else {
            const refused = rejection.safeParse(data?.status);
            if (refused.success) return { status: refused.data };
          }
          // Keep the original operation pending for malformed or unclear replies.
          throw new Error('Unconfirmed country model outcome');
        },
      );
      if (!answer || lifetime.signal.aborted || access.current !== stamp)
        return;
      if (review) forget(subject.operationId);
      if (answer.status === 'quote') {
        if (answer.expiresAt <= Date.now()) setNotice('expired');
        else setQuote(answer);
      } else if (answer.status === 'review') {
        deliverReview(mandateId, answer.result);
      } else {
        setQuote(undefined);
        setNotice(answer.status);
      }
    } catch (error) {
      if (!lifetime.signal.aborted && access.current === stamp) {
        if (
          error instanceof ApiClientError &&
          (error.status === 401 || error.status === 403)
        )
          withdraw();
        else {
          setQuote(undefined);
          setNotice('uncertain');
        }
      }
    } finally {
      if (activeRequest.current === lifetime) activeRequest.current = undefined;
    }
  }

  const previousMandate = options.find(
    (item) => item.id === pendingReview?.mandateId,
  );
  const usableQuote = quote && selected && !stopped && !mandates.isError;
  const auditLabel = auditorText(i18n.language);
  const filterLabel = filterText(i18n.language);
  return (
    <div className='grid gap-3'>
      <div className='grid gap-1'>
        <span className='text-sm font-medium'>{text('mandate')}</span>
        <OfficeSelect
          clearable={false}
          options={options.map((item) => ({ id: item.id, name: item.label }))}
          placeholder={text('choose')}
          hideLabel
          label={text('mandate')}

          value={selected ? mandateId : ''}
          disabled={
            reading || stopped || submission.submitting || !options.length
          }
          onChange={(next) => {
            // The server binds a preview to exactly one mandate for its lifetime.
            if (mandateId && next !== mandateId)
              setSubject({ ...initialSubject, operationId: createUuid() });
            setMandateId(next);
            setQuote(undefined);
          }}
        />
      </div>
      <div>
        <p className='text-sm font-medium'>{text('countries')}</p>
        <ul
          className='flex flex-wrap gap-x-3 text-sm'
          aria-label={text('countries')}
        >
          {[...new Set(countries)].map((code) => (
            <li key={code}>
              <CountryLabel code={code} />
            </li>
          ))}
        </ul>
      </div>
      {usableQuote && (
        <dl className='grid gap-1 rounded-md border p-3 text-sm'>
          <dt className='font-medium'>{text('ceiling')}</dt>
          <dd className='tabular-nums'>{quote.ceiling}</dd>
          <dt className='font-medium'>{text('model')}</dt>
          <dd className='break-words'>{quote.modelId}</dd>
          <dt className='font-medium'>{text('priceVersion')}</dt>
          <dd className='break-words'>{quote.priceVersion}</dd>
          <dt className='font-medium'>{text('expires')}</dt>
          <dd>
            <time dateTime={new Date(quote.expiresAt).toISOString()}>
              {new Date(quote.expiresAt).toLocaleString(i18n.language)}
            </time>
          </dd>
        </dl>
      )}
      {rejectedReview && (
        <div className='space-y-2 text-sm'>
          <div role='alert'>
            <p className='font-medium'>
              {auditLabel('failed')} · V{rejectedReview.baseRevision}
            </p>
            <ul className='list-disc ps-5'>
              {rejectedReview.audit.cases
                .filter((entry) => entry.passed === false)
                .map(({ id }) => (
                  <li key={id}>{auditLabel(id)}</li>
                ))}
            </ul>
          </div>
          {rejectedReview.modelCost && (
            <p>
              {filterLabel('modelMaximum')} · {rejectedReview.modelCost.maximum}
              {' · '}
              {filterLabel('modelCharged')} · {rejectedReview.modelCost.charged}
            </p>
          )}
        </div>
      )}
      {description && (
        <p role='status' className='text-sm'>
          {text(description)}
        </p>
      )}
      <div className='flex flex-wrap gap-2'>
        {pendingReview &&
          notice !== 'withdrawn' &&
          !submission.submitting &&
          previousMandate &&
          (!mandateId || pendingReview.mandateId === mandateId) && (
            <div className='grid gap-1'>
              <span className='text-sm'>
                {text('mandate')} · {previousMandate.label}
              </span>
              <Button
                type='button'
                variant='outline'
                disabled={reading}
                onClick={() => void recover(pendingReview)}
              >
                {text('retrieve')}
              </Button>
            </div>
          )}
        {usableQuote ? (
          <Button
            type='button'
            disabled={reading || submission.submitting}
            onClick={() => void send(quote)}
          >
            {text('confirm')}
          </Button>
        ) : (
          <Button
            type='button'
            disabled={
              reading ||
              submission.submitting ||
              stopped ||
              !selected ||
              !validCountries
            }
            onClick={() => void send()}
          >
            {text('preview')}
          </Button>
        )}
        <Button
          type='button'
          variant='outline'
          onClick={() => {
            withdraw();
            onCancel();
          }}
        >
          {text('cancel')}
        </Button>
      </div>
    </div>
  );
}
