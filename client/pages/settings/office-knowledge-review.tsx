import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { z } from 'zod';
import type { knowledgeReviewResult } from '../../../server/providers/crm/office-knowledge-review.js';
import { useCrmApi, useLiveSessionUserId } from '../../components/crm/api.js';
import { knowledgeReviewText } from '../../locales/office-knowledge-review.js';
import type { Version } from './office-draft.js';
import { useTrialAccess } from './office-trial-access.js';

type Props = { version: Version; owner: string };
type Result = z.infer<typeof knowledgeReviewResult>;
type Link = { version: string; index: number };

export function KnowledgeReview({ version, owner }: Props) {
  const user = useLiveSessionUserId();
  if (
    !owner ||
    user !== owner ||
    version.revision < 1 ||
    !version.definition.steps?.some((step) => step.type === 'Agent' && step.pdf)
  )
    return null;
  return (
    <VersionReview
      key={JSON.stringify([
        owner,
        version.flowId,
        version.definition.profileId,
        version.revision,
        version.sequence,
        version.active,
        version.archived,
        version.knowledgeReview,
        version.definition.knowledgeStamp,
        version.launchBlocked,
      ])}
      version={version}
    />
  );
}

function VersionReview({ version }: Pick<Props, 'version'>) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const officeText = knowledgeReviewText(i18n.language);
  const [result, setResult] = useState<Result>();
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const reset = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setLoading(false);
    setResult(undefined);
  }, []);
  const profileId = version.definition.profileId;
  useTrialAccess(profileId, reset);
  useLayoutEffect(() => () => active.current?.abort(), []);

  const check = useCallback(
    async (link?: Link, currentVersion?: string, staged = false) => {
      const rechecking = currentVersion !== undefined;
      if (rechecking && active.current) return;
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      if (!rechecking) {
        setResult(undefined);
        setLoading(true);
      }
      const query = new URLSearchParams({
        flowId: version.flowId,
        profileId,
        revision: String(version.revision),
      });
      if (staged) query.set('bindingCheck', 'staged');
      if (link) {
        query.set('knowledgeVersion', link.version);
        query.set('index', String(link.index));
      }
      const signal = rechecking
        ? AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
        : controller.signal;
      try {
        const { data } = await api<{ data: Result }>(
          'officeKnowledge?' + query.toString(),
          'GET',
          undefined,
          undefined,
          signal,
        );
        if (controller.signal.aborted) return;
        if (signal.aborted) throw signal.reason;
        if (
          (staged && data.status === 'ready') ||
          (!staged && data.status === 'checked')
        )
          throw new Error('Review response does not match the request');
        if (data.status === 'ready') {
          if (
            link
              ? data.view !== 'source' ||
                data.version !== link.version ||
                data.index !== link.index
              : data.view !== 'index'
          )
            throw new Error('Review response does not match the request');
          if (rechecking) {
            if (data.version !== currentVersion)
              setResult({ status: 'blocked', reason: 'sourceUnavailable' });
            return;
          }
        }
        setResult(data);
      } catch {
        if (!controller.signal.aborted)
          setResult({ status: 'blocked', reason: 'unavailable' });
      } finally {
        if (!controller.signal.aborted) {
          active.current = null;
          setLoading(false);
        }
      }
    },
    [api, profileId, version.flowId, version.revision],
  );

  useEffect(() => {
    if (result?.status !== 'ready') return;
    const link =
      result.view === 'source'
        ? { index: result.index, version: result.version }
        : undefined;
    const recheck = () => {
      if (!document.hidden) void check(link, result.version);
    };
    // A remote session cannot use the browser's local profile events.
    window.addEventListener('focus', recheck);
    const interval = window.setInterval(recheck, 15000);
    return () => {
      window.removeEventListener('focus', recheck);
      window.clearInterval(interval);
    };
  }, [check, result]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{officeText('title')}</CardTitle>
        <p className='text-muted-foreground'>
          {officeText('revision')} {version.revision}
        </p>
      </CardHeader>
      <CardContent className='space-y-3'>
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={loading}
            onClick={() => void check()}
          >
            {officeText('check')}
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={loading}
            onClick={() => void check(undefined, undefined, true)}
          >
            {officeText('checkBinding')}
          </Button>
        </div>
        {loading && <p role='status'>{officeText('checking')}</p>}
        {result?.status === 'blocked' && (
          <p role='status'>{officeText(result.reason)}</p>
        )}
        {result?.status === 'checked' && (
          <p role='status' className='wrap-anywhere'>
            {officeText('checkedBinding')} <code>{result.companyId}</code>
          </p>
        )}
        {result?.status === 'conflict' && <p role='status'>{officeText('conflict')}</p>}
        {result?.status === 'ready' && (
          <>
            <p className='wrap-anywhere text-muted-foreground'>
              {officeText('knowledgeVersion')} <code>{result.version}</code>
            </p>
            {result.view === 'index' ? (
              <ul className='space-y-2'>
                {result.hits.map(({ index, fact }) => (
                  <li className='flex flex-wrap items-center gap-2' key={index}>
                    <span className='wrap-anywhere'>{fact}</span>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      aria-label={
                        officeText('openSource') + ' · ' + fact + ' · ' + (index + 1)
                      }
                      onClick={() =>
                        void check({ version: result.version, index })
                      }
                    >
                      {officeText('openSource')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <SourceReview result={result} t={officeText} locale={i18n.language} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SourceReview({
  result,
  t: officeText,
  locale,
}: {
  result: Extract<Result, { view: 'source' }>;
  t: ReturnType<typeof knowledgeReviewText>;
  locale: string;
}) {
  const { source } = result;
  const rows: [string, string | number][] = [
    [officeText('value'), source.fact],
    [officeText(source.field), source.value],
    ...(source.kind === 'document'
      ? ([
          [officeText('location'), source.number],
          [officeText('position'), source.position],
        ] satisfies [string, string][])
      : ([
          [officeText('location'), source.documentId],
          [officeText('documentVersion'), source.revision],
        ] satisfies [string, string | number][])),
    [
      officeText('sourceDate'),
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(source.at)),
    ],
    [officeText('sourceDigest'), source.digest],
  ];
  return (
    <div className='space-y-2'>
      <h3 className='font-medium'>
        {source.kind === 'knowledge'
          ? officeText(source.scope)
          : officeText(source.category === 'Rechnung' ? 'invoice' : 'order')}
      </h3>
      <dl className='grid gap-2'>
        {rows.map(([label, value]) => (
          <div className='wrap-anywhere' key={label}>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
