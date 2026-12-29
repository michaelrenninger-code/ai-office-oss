import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { MailRecordAside } from './mail-record-aside.js';
import { type ReactElement, type ReactNode } from 'react';
import { MailPlanAside } from './mail-plan-aside.js';
import { useMailboxSessionKey } from '../../components/crm/mail-session-client.js';
import { MailQuarantineAside } from '../../components/crm/mail-quarantine.js';
import { MailSessionClient } from '../../components/crm/mail-session-scope.js';

const quarantineAside = {
  name: 'office-mail-quarantine',
  component: MailQuarantineAside,
};

const planAside = {
  name: 'crm-mail-plan',
  component: function MessageAside(props: MailMessageAsideProps) {
    return (
      <>
        <MailRecordAside {...props} />
        <MailPlanAside {...props} />
      </>
    );
  },
};

/** The mail plugin holds messages, selection and composer state for the lifetime of its page. */
export function MailSession({
  children,
  quarantine = false,
}: {
  children: ReactNode;
  quarantine?: boolean;
}): ReactElement | null {
  const session = useMailboxSessionKey();
  if (!session) return null;
  return (
    <MailSessionClient
      key={session}
      messageAside={quarantine ? quarantineAside : undefined}
      additionalMessageAside={quarantine ? planAside : undefined}
    >
      {children}
    </MailSessionClient>
  );
}
