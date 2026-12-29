import { ApiClientError } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import { useMailClient } from '@nocobase/app-plugin-mail/client';
import { MailConversationView } from '@nocobase/app-plugin-mail/client/components';
import { ArrowLeft, Inbox, RefreshCw } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { z } from 'zod';
import { Button } from '#components/ui/button';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { useMailSetup } from '../../components/crm/mail.js';
import { mailAddress } from '../../../server/providers/crm/mail-target.js';
import {
  activeMailAccount,
  mailAccountScope,
  isRecordMessage,
} from '../../components/crm/mail-correspondence.js';
import { crmMailLocation } from '../../components/crm/mail-record-trail.js';
import { useRecordMailLabels } from '../../components/crm/record-mail-labels.js';
import { mailPlanLabel } from '../../locales/crm/mail-plan.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';

const key = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => value !== '.' && value !== '..');
const source = z.object({
  crmMailOrigin: crmMailLocation.extend({
    accountId: key,
    messageId: key,
  }),
});

class OriginalUnavailable extends Error {}
class RecordUnavailable extends Error {}

// Router state selects a message, never supplies its content or authorizes a read.
export default function MailOrigin() {
  const { language, text } = useCrmText();
  const api = useCrmApi();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const location = useLocation();
  const region = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    region.current?.focus({ preventScroll: true });
  }, [location.key]);
  const origin = source.safeParse(location.state).data?.crmMailOrigin;
  const destination =
    origin &&
    navigationDestination(
      { pathname: origin.pathname, search: origin.search, hash: origin.hash },
      routes,
      access,
    );
  const mailboxDestination = navigationDestination('/mail', routes, access);
  const setup = useMailSetup();
  const mail = useMailClient();
  const labels = useRecordMailLabels();
  const account = origin && activeMailAccount(origin.accountId, setup.accounts);
  const mailboxRevision = account && mailAccountScope([account]);
  const enabled = Boolean(
    destination && origin && setup.can && !setup.loading && account,
  );
  const query = useQuery({
    queryKey: [
      'mail',
      'crm-origin',
      origin?.pathname,
      setup.readScope,
      mailboxRevision,
      origin?.messageId,
      location.key,
    ],
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      if (!origin || !account) throw Error('Missing mail context');
      const [, entity, id] = origin.pathname.split('/');
      const verifyRecord = async () => {
        try {
          const result = await api<{
            data: {
              id: string;
              email?: string;
              website?: string;
              updatedAt?: string;
            }[];
          }>(
            entity + '?ids=' + encodeURIComponent(id) + '&pageSize=1',
            'GET',
            undefined,
            undefined,
            signal,
          );
          signal.throwIfAborted();
          if (result.data.length !== 1 || result.data[0]?.id !== id)
            throw new RecordUnavailable('CRM record changed');
          return result.data[0];
        } catch (reason) {
          if (
            reason instanceof ApiClientError &&
            [401, 403, 404].includes(reason.status)
          )
            throw new RecordUnavailable('CRM record changed');
          throw reason;
        }
      };
      const priorRecord = await verifyRecord();
      const message = await mail.getMessage(account.id, origin.messageId);
      signal.throwIfAborted();
      if (
        message?.accountId !== account.id ||
        message.id !== origin.messageId ||
        message.draft ||
        message.scheduledSend ||
        (message.contentStatus && message.contentStatus !== 'complete')
      )
        throw new OriginalUnavailable('Mail context changed');
      const latest = await verifyRecord();
      if (
        (priorRecord.updatedAt && latest.updatedAt !== priorRecord.updatedAt) ||
        latest.website !== priorRecord.website ||
        latest.email !== priorRecord.email
      )
        throw new OriginalUnavailable('CRM correspondence changed');
      if (
        (entity === 'contacts' || entity === 'leads') &&
        (!mailAddress(latest.email) ||
          !isRecordMessage({ addresses: [mailAddress(latest.email)] }, message))
      )
        throw new OriginalUnavailable('CRM correspondence changed');
      const current = activeMailAccount(account.id, await mail.listAccounts());
      signal.throwIfAborted();
      if (!current || mailAccountScope([current]) !== mailboxRevision)
        throw new OriginalUnavailable('Mailbox access changed');
      return message;
    },
  });
  const message =
    enabled &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isPaused &&
    query.isFetchedAfterMount
      ? query.data
      : undefined;
  const recordDenied = query.error instanceof RecordUnavailable;
  const denied =
    recordDenied ||
    query.error instanceof OriginalUnavailable ||
    (query.error instanceof ApiClientError &&
      [401, 403, 404, 409].includes(query.error.status));
  const retry = enabled && !denied;
  function retryOriginal() {
    region.current?.focus({ preventScroll: true });
    void query.refetch();
  }
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label={mailPlanLabel(language, 'source')}
      className='flex h-full min-h-0 min-w-0 flex-col gap-3 p-3 outline-none md:p-5'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        {destination && origin && !recordDenied && (
          <Button
            nativeButton={false}
            variant='outline'
            className='min-h-11'
            render={
              <Link
                replace
                to={destination}
                state={
                  message
                    ? {
                        crmMailReturn: {
                          accountId: origin.accountId,
                          messageId: origin.messageId,
                        },
                      }
                    : undefined
                }
              />
            }
          >
            <ArrowLeft />
            {mailPlanLabel(language, 'backRecord')}
          </Button>
        )}
        {mailboxDestination && (
          <Button
            nativeButton={false}
            variant='ghost'
            className='min-h-11'
            render={<Link replace to={mailboxDestination} />}
          >
            <Inbox />
            {text('navigation.mailbox')}
          </Button>
        )}
      </div>
      {message ? (
        <div className='min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border bg-card shadow-xs'>
          <MailConversationView
            key={JSON.stringify([message.accountId, message.id])}
            labels={labels}
            messages={[message]}
            subject={message.subject}
            onLoadMore={() => undefined}
          />
        </div>
      ) : access.loading || setup.loading || (enabled && query.isFetching) ? (
        <p role='status' className='text-sm text-muted-foreground'>
          {mailPlanLabel(language, 'loadingMessage')}
        </p>
      ) : (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3'>
          <p role='alert' className='text-sm text-destructive'>
            {text('mail.loadFailed')}
          </p>
          {retry && (
            <Button
              variant='outline'
              className='min-h-11'
              onClick={retryOriginal}
            >
              <RefreshCw data-icon='inline-start' />
              {text('globalSearch.retry')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
