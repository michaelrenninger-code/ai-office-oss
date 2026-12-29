import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { MailPlanAside } from '../../client/pages/crm-mail/mail-plan-aside.js';
import { AcquisitionCompanyFlows } from '../../client/pages/settings/office-acquisition-company-flows.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { flowPath } from '../../client/pages/settings/office-start-options.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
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

const session = () => ({ data: { user: { id: 'synthetic-user' } } });

const message: MailMessageAsideProps['message'] = {
  id: 'long-synthetic-message',
  accountId: 'test-account',
  providerMessageId: 'synthetic-provider-message',
  folderIds: [],
  labelIds: [],
  to: [],
  cc: [],
  bcc: [],
  subject: 'Zeichnung Z42 · ' + 'SynthetischeOriginalkennzeichnung'.repeat(22),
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

function flow(check: 'demometal-project' | 'akquise-ruecklauf', name: string) {
  const version = fresh('workflow');
  version.active = true;
  version.sequence = 4;
  version.revision = 3;
  version.definition.name = name;
  version.definition.profileName = 'Vertrieb';
  version.definition.businessCheck = { id: check, version: 1 };
  version.definition.sourceSettings = {
    ...sourceDefaults,
    akView: '5',
    origin: 'E-Mail',
  };
  return version;
}

it('keeps long demometal-project mail context readable and a blocked forward separate from the original review', async () => {
  const version = flow('demometal-project', 'Projekt prüfen');
  const writes = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (method === 'POST') writes(path, json);
    if (path === 'workspace/accessRevision') return { data: 'test-access' };
    if (path === 'workspace') return { data: { settingsAccess: true } };
    if (path === flowPath && method === 'GET') return { data: [version] };
    if (path === 'plans/mailDraftPreview')
      return {
        data: {
          stamp: 'f'.repeat(64),
          subject: message.subject,
          identities: [],
          attachmentCount: 0,
          canForward: false,
          lastPlan: null,
          replyRecipients: [],
        },
      };
    return new Response(null, { status: 404 });
  });
  await renderWithApp(<MailPlanAside message={message} addresses={[]} />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch: respond,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: { get: session, subscribe: () => () => undefined },
      });
    },
  });
  const user = userEvent.setup();
  const source = within(
    await screen.findByRole('group', { name: 'Auswertung dieser Nachricht' }),
  );
  expect(
    await source.findByRole('button', { name: 'E-Mail · Geschäftsabläufe' }),
  ).toBeVisible();
  expect(source.queryByRole('button', { name: /Entwurf planen/u })).toBeNull();
  const draft = within(
    screen.getByRole('group', { name: 'Mailentwürfe planen' }),
  );
  const forward = draft.getByRole('button', {
    name: 'Weiterleitung als Entwurf planen',
  });
  await user.click(forward);
  const dialog = within(
    await screen.findByRole('dialog', {
      name: 'Weiterleitung als Entwurf planen',
    }),
  );
  const region = dialog.getByRole('region', { name: 'Originalmail' });
  expect(region).toHaveTextContent(message.subject);
  expect(await within(region).findByRole('status')).toHaveTextContent(
    /Weiterleitung im Plan gesperrt/u,
  );
  expect(
    dialog.queryByRole('button', { name: 'Plankarte vorbereiten' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(forward).toHaveFocus());
  expect(writes).toHaveBeenCalledExactlyOnceWith('plans/mailDraftPreview', {
    kind: 'forward',
    accountId: message.accountId,
    messageId: message.id,
  });
});

const companyId = 'c4befb70-bb59-40b0-8d90-bdf1b8aea80a';
const companyName = 'Nord · ' + 'LangerSynthetischerFirmenname'.repeat(12);

function CompanyFixture() {
  const [expanded, setExpanded] = useState(false);
  return (
    <AcquisitionCompanyFlows
      companyId={companyId}
      companyName={companyName}
      language='de-DE'
      expanded={expanded}
      toggle={() => setExpanded(!expanded)}
    />
  );
}

it('returns from a blocked akquise-ruecklauf review to its exact company and collapses back by keyboard', async () => {
  const version = flow('akquise-ruecklauf', 'Rücklauf prüfen');
  const original = {
    kind: 'crm',
    id: 'campaign-evidence',
    label: companyName,
    version: 'v1',
    refs: ['reply-evidence'],
    source: JSON.stringify(practiceCases['akquise-ruecklauf'].source),
    token: 'e'.repeat(64),
  };
  const writes = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (method === 'POST') writes(path, json);
    if (path === 'workspace/accessRevision') return { data: 'test-access' };
    if (path === flowPath && method === 'GET') return { data: [version] };
    if (path === flowPath + '/originals') return { data: [original] };
    if (path === flowPath + '/calculate')
      return {
        data: await reviewEvidence(
          { id: 'akquise-ruecklauf', version: 1 },
          original.source,
          true,
        ),
      };
    return new Response(null, { status: 404 });
  });
  await renderWithApp(<CompanyFixture />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch: respond,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: { get: session, subscribe: () => () => undefined },
      });
    },
  });
  const user = userEvent.setup();
  const disclose = screen.getByRole('button', {
    name: 'Firmenabläufe anzeigen',
  });
  await user.click(disclose);
  const region = screen.getByRole('region', { name: companyName });
  expect(region.id).toBe(disclose.getAttribute('aria-controls'));
  const trigger = await within(region).findByRole('button', {
    name: 'Akquise · Geschäftsabläufe',
  });
  await user.click(trigger);
  await user.click(
    await screen.findByRole('menuitem', {
      name: /Belege auswerten · Rücklauf prüfen/u,
    }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Belege auswerten' }),
  );
  await user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  await user.click(
    await dialog.findByRole('button', { name: 'Übernehmen · ' + companyName }),
  );
  await user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  await user.click(dialog.getByRole('button', { name: 'Jetzt auswerten' }));
  expect(
    await dialog.findByRole('heading', { name: 'Ansprache gesperrt' }),
  ).toBeVisible();
  expect(dialog.queryByRole('button', { name: /Senden/u })).toBeNull();
  await user.click(dialog.getByRole('button', { name: 'Schließen' }));
  await user.click(
    dialog.getByRole('button', { name: 'Verwerfen und schließen' }),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard('{Escape}');
  expect(disclose).toHaveFocus();
  expect(disclose).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('region', { name: companyName })).toBeNull();
  expect(writes).toHaveBeenCalledWith(
    flowPath + '/originals',
    expect.objectContaining({
      flowId: version.flowId,
      context: { entity: 'companies', id: companyId },
    }),
  );
});
