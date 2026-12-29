import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import { MailPlanAside } from '../../client/pages/crm-mail/mail-plan-aside.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { flowPath } from '../../client/pages/settings/office-start-options.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

vi.mock(
  '@nocobase/app-plugin-authorization/client',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@nocobase/app-plugin-authorization/client')
    >()),
    useAuthorizationRevision: () => 'synthetic-mail-grant',
    useCan: () => ({ can: true }),
  }),
);
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => 'synthetic-mail-session',
}));
vi.mock('../../client/components/crm/mail.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/mail.js')
  >()),
  useMailSetup: () => ({
    can: true,
    accounts: [
      {
        id: 'test-account',
        status: 'active',
        address: 'test@example.invalid',
        provider: { type: 'test', name: 'Test' },
      },
    ],
  }),
}));
vi.mock('../../client/pages/crm-mail/mail-support-dialog.js', () => ({
  MailSupport: () => null,
}));

const message: MailMessageAsideProps['message'] = {
  id: 'test-message',
  accountId: 'test-account',
  providerMessageId: 'test-provider-message',
  folderIds: [],
  labelIds: [],
  to: [],
  cc: [],
  bcc: [],
  subject: 'Synthetische Zeichnungsanfrage',
  read: true,
  starred: false,
  todo: false,
  draft: false,
  hasAttachments: false,
  replyTo: [],
  references: [],
  attachments: [],
  contentStatus: 'complete',
};
const other = {
  ...message,
  id: 'test-other-message',
  subject: 'Andere Nachricht',
};

function MailReadingFixture() {
  const [selected, setSelected] = useState(message);
  return (
    <>
      {[message, other].map((item) => (
        <button
          key={item.id}
          aria-pressed={selected.id === item.id}
          onClick={() => setSelected(item)}
        >
          {item.subject}
        </button>
      ))}
      <MailPlanAside message={selected} addresses={[]} />
    </>
  );
}

it('restores focus to the workflow trigger in the same marked message', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  version.active = true;
  version.sequence = 2;
  version.revision = 3;
  version.definition.name = 'Projekt prüfen';
  version.definition.profileName = 'Testprofil';
  version.definition.businessCheck = { id: 'demometal-project', version: 1 };
  version.definition.sourceSettings = {
    ...sourceDefaults,
    akView: '5',
    origin: 'E-Mail',
  };
  const discover = vi.fn();
  const fetch = answerApi(async ({ method, path, json }) => {
    if (path === 'workspace/accessRevision') return { data: 'test-access' };
    if (path === 'workspace') return { data: { settingsAccess: true } };
    if (path === flowPath && method === 'GET') return { data: [version] };
    if (path === flowPath + '/originals' && method === 'POST') {
      discover(json);
      return {
        data: [
          {
            kind: 'mail',
            id: message.id,
            label: message.subject,
            version: 'v1',
            refs: ['test-message-reference'],
            source: JSON.stringify(practiceCases['demometal-project'].source),
            token: 'e'.repeat(64),
          },
        ],
      };
    }
    return new Response(null, { status: 404 });
  });
  await renderWithApp(<MailReadingFixture />, {
    route: '/mail',
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'test-user' } } }),
          subscribe: () => () => undefined,
        },
        getSession: async () => ({ data: { user: { id: 'test-user' } } }),
      });
    },
  });
  const marked = screen.getByRole('button', { name: message.subject });
  const trigger = await screen.findByRole('button', {
    name: 'E-Mail · Geschäftsabläufe',
  });
  await user.click(trigger);
  await user.click(
    await screen.findByRole('menuitem', {
      name: 'Belege auswerten · Projekt prüfen · Testprofil',
    }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Belege auswerten' }),
  );
  await user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  await user.click(
    await dialog.findByRole('button', {
      name: 'Übernehmen · ' + message.subject,
    }),
  );
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  await user.click(dialog.getByRole('button', { name: 'Schließen' }));
  await user.click(
    dialog.getByRole('button', { name: 'Verwerfen und schließen' }),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(marked).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: other.subject })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(discover).toHaveBeenCalledExactlyOnceWith({
    flowId: version.flowId,
    profileId: version.definition.profileId,
    revision: version.revision,
    sequence: version.sequence,
    mail: { accountId: message.accountId, messageId: message.id },
  });
});
