import {
  AUTHORIZATION_NAMESPACE,
  useAuthorizationClient,
  type ConfiguredAccess,
} from '@nocobase/app-plugin-authorization/client';
import type { ManagedUser } from '@nocobase/app-plugin-users/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import { officeUserAccessText } from '../../../locales/office-user-access.js';

type Recipient = Pick<ManagedUser, 'id' | 'name'>;
type Copy = ReturnType<typeof officeUserAccessText>;

function UserAssignments({ user, text }: { user: Recipient; text: Copy }) {
  const client = useAuthorizationClient();
  const { t } = useTranslation(AUTHORIZATION_NAMESPACE);
  const [result, setResult] = useState<{
    client: typeof client;
    user: string;
    access: ConfiguredAccess | null;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    client.inspectConfigured({ type: 'user', id: user.id }).then(
      (access) => {
        if (current) setResult({ client, user: user.id, access });
      },
      () => {
        if (current) setResult({ client, user: user.id, access: null });
      },
    );
    return () => {
      current = false;
    };
  }, [client, user.id, retry]);
  const access =
    result?.client === client && result.user === user.id
      ? result.access
      : undefined;
  if (access === undefined) return <p role='status'>{text('loading')}</p>;
  if (!access?.sets) {
    return (
      <div
        className='flex min-w-0 flex-wrap items-center gap-2'
        data-office-cluster='error'
      >
        <p role='alert'>{text('error')}</p>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='min-h-11'
          onClick={() => {
            setResult(undefined);
            setRetry((current) => current + 1);
          }}
        >
          {text('retry')}
        </Button>
      </div>
    );
  }
  return (
    <>
      <section aria-label={text('origin')} className='grid min-w-0 gap-2'>
        <h3 className='font-semibold'>{text('origin')}</h3>
        {access.sets.length > 0 ? (
          <dl className='grid min-w-0 gap-2'>
            {access.sets.map(({ key, title, sources }) => (
              <div
                key={key}
                className='border-s-2 ps-2'
                data-office-cluster='info'
              >
                <dt className='font-medium'>
                  {typeof title === 'string'
                    ? title
                    : title
                      ? t(title.key, { ns: title.ns, defaultValue: key })
                      : key}
                </dt>
                <dd className='text-muted-foreground'>
                  {sources.length === 0 ? (
                    text('default')
                  ) : (
                    <ul>
                      {sources.map(({ type, id }) => (
                        <li key={JSON.stringify([type, id])}>
                          {type === 'user' && id === user.id
                            ? text('direct')
                            : type === 'authenticated' && id === '*'
                              ? text('everyone')
                              : type === 'team'
                                ? `${text('team')} · ${id}`
                                : `${text('inherited')} · ${type} · ${id}`}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>{text('empty')}</p>
        )}
      </section>
      <section
        aria-label={text('coverage')}
        className='grid min-w-0 gap-2 border-t pt-3'
      >
        <h3 className='font-semibold'>{text('coverage')}</h3>
        {access.unrestricted && <p>{text('unrestricted')}</p>}
        {access.types.length > 0 && (
          <div data-office-cluster='info'>
            <h4 className='font-medium'>{text('types')}</h4>
            <ul>
              {access.types.map((type) => (
                <li key={type}>{type}</li>
              ))}
            </ul>
          </div>
        )}
        {access.resources.length > 0 && (
          <div data-office-cluster='info'>
            <h4 className='font-medium'>{text('resources')}</h4>
            <ul>
              {access.resources.map(({ type, id }) => (
                <li key={JSON.stringify([type, id])}>
                  {type} · {id}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!access.unrestricted &&
          !access.types.length &&
          !access.resources.length && <p>{text('noCoverage')}</p>}
        <Link
          to={{
            pathname: '/settings/permission-check',
            search: '?' + new URLSearchParams({ user: user.id }).toString(),
          }}
          className='inline-flex min-h-11 min-w-0 items-center justify-self-start text-primary underline focus-visible:outline-2 focus-visible:outline-ring'
        >
          {text('inspect')}
        </Link>
      </section>
    </>
  );
}

export function UserAccess({
  user,
  locale,
  open,
  revision,
  close,
  returnFocus,
}: {
  user: Recipient;
  locale: string;
  open: boolean;
  revision: number;
  close: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const text = officeUserAccessText(locale);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        finalFocus={returnFocus}
        showCloseButton={false}
        className='min-w-0 wrap-anywhere sm:max-w-2xl'
      >
        <DialogHeader>
          <DialogTitle>{text('title')}</DialogTitle>
          <DialogDescription>{text('limits')}</DialogDescription>
        </DialogHeader>
        {open && (
          <>
            <p>
              <strong>{text('recipient')}</strong> · {user.name} · {user.id}
            </p>
            <UserAssignments
              key={JSON.stringify([user.id, revision])}
              user={user}
              text={text}
              data-office-cluster='panel'
            />
          </>
        )}
        <DialogFooter>
          <Button type='button' variant='outline' onClick={close}>
            {text('close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
