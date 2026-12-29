import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import {
  AUTHORIZATION_NAMESPACE,
  useAuthorizationClient,
  useAuthorizationRevision,
  type ConfiguredPermissionSet,
} from '@nocobase/app-plugin-authorization/client';
import { PermissionCheckContent } from '@nocobase/app-plugin-authorization/client/page-parts/permission-check';
import { Card, CardContent } from '#components/ui/card';
import { Button } from '#components/ui/button';

// The standard inspector exposes its page but no slot for assignment sources.
// Keep the original inspector and read its configured-access view for the selected user.
function RoleOrigins({ user }: { user: string }) {
  const { t } = useTranslation('crm');
  const { t: label } = useTranslation(AUTHORIZATION_NAMESPACE);
  const client = useAuthorizationClient();
  const [sets, setSets] = useState<readonly ConfiguredPermissionSet[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    client.inspectConfigured({ type: 'user', id: user }).then(
      (result) => {
        if (current) setSets(result.sets ?? null);
      },
      () => {
        if (current) setSets(null);
      },
    );
    return () => {
      current = false;
    };
  }, [client, user, attempt]);
  return (
    <section
      aria-label={t('roleOrigins.title')}
      className='mx-4 mt-4 sm:mx-6 md:mx-8'
    >
      <Card size='sm'>
        <CardContent className='space-y-2 [overflow-wrap:anywhere]'>
          <h2 className='font-medium'>{t('roleOrigins.title')}</h2>
          {sets === undefined ? (
            <p role='status'>{t('roleOrigins.loading')}</p>
          ) : sets === null ? (
            <div role='alert'>
              {t('roleOrigins.error')}{' '}
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => {
                  setSets(undefined);
                  setAttempt((n) => n + 1);
                }}
              >
                {t('roleOrigins.retry')}
              </Button>
            </div>
          ) : !sets.length ? (
            <p>{t('roleOrigins.empty')}</p>
          ) : (
            <dl className='space-y-2'>
              {sets.map(({ key, title, sources }) => (
                <div key={key} className='grid gap-1 sm:grid-cols-2'>
                  <dt className='font-medium'>
                    {typeof title === 'string'
                      ? title
                      : title
                        ? label(title.key, {
                            ns: title.ns,
                            defaultValue: title.key,
                          })
                        : key}
                  </dt>
                  <dd className='text-muted-foreground'>
                    {sources.length === 0
                      ? t('roleOrigins.default')
                      : sources.map(({ type, id }) => (
                          <div key={JSON.stringify([type, id])}>
                            {type === 'user' && id === user
                              ? t('roleOrigins.direct')
                              : type === 'authenticated' && id === '*'
                                ? t('roleOrigins.everyone')
                                : type === 'team'
                                  ? t('roleOrigins.team', { id })
                                  : t('roleOrigins.inherited', { type, id })}
                          </div>
                        ))}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
export default function PermissionCheck() {
  const { t } = useTranslation(AUTHORIZATION_NAMESPACE);
  const [params] = useSearchParams();
  const user = params.get('user');
  const revision = useAuthorizationRevision();
  return (
    <>
      <PermissionCheckContent data-office-cluster='page' key={revision} t={t} />
      {user && !params.get('as') && (
        <RoleOrigins
          data-office-cluster='panel'
          key={JSON.stringify([user, revision])}
          user={user}
        />
      )}
    </>
  );
}
