import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RecordMailPanel,
  type MailScope,
} from '../../client/components/crm/record-mail.js';

// A record's Mail tab: the line naming whose mail it lists, and the empty
// state, for a reader with a connected mailbox; and the record's
// conversations in colleagues' mailboxes, listed after the reader's own.

const colleagues = vi.hoisted(() => ({
  list: undefined as unknown,
  connected: true,
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@nocobase/app-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/app-client')>()),
  useToaster: () => ({ show: toast, close: vi.fn() }),
}));
vi.mock('../../client/components/crm/colleagues-mail.js', () => ({
  useColleaguesMail: () => colleagues.list,
}));

vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useSessionMailClient: () => ({}),
}));
vi.mock('@nocobase/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/i18n/client')>()),
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? '',
  }),
}));
vi.mock('../../client/components/crm/mail.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/mail.js')
  >()),
  useMailSetup: () => ({
    can: true,
    readScope: 'fixture',
    accounts: colleagues.connected ? [{ id: 'acc-1' }] : [],
    providers: [],
    senders: [],
    loading: false,
  }),
  useMailComposer: () => ({
    available: true,
    compose: () => undefined,
    composer: null,
  }),
  useRecordMessages: () => ({ data: [], isLoading: false, error: null }),
  useMailSent: () => () => undefined,
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/api.js')
  >()),
  useCrmScopeKey: () => ['crm', 'rep', 'de'],
  useCrmText: () => ({
    text: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
  useMetadata: () => ({ data: { settings: { timeZone: 'UTC' } } }),
}));

function show(
  addresses: string[],
  more: { domain?: string; scope?: MailScope; record?: boolean } = {},
): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RecordMailPanel
          target={{ addresses, domain: more.domain }}
          scope={more.scope}
          record={more.record ? { entity: 'leads', id: 'l1' } : undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  colleagues.list = undefined;
  colleagues.connected = true;
  toast.mockReset();
});

describe('a record’s Mail tab', () => {
  it("lists the conversations in colleagues' mailboxes, in place of an empty list of the reader's own", () => {
    colleagues.list = [
      {
        key: 'acc:c1',
        subject: 'Re: data migration',
        count: 2,
        lastFrom: 'Zheng Liang',
        owner: 'Chen',
        at: '2026-10-10T03:00:00.000Z',
      },
    ];
    show(['zheng@lead.example'], { record: true });
    expect(screen.getByText(/mail\.inColleagues/)).toBeInTheDocument();
    expect(screen.getByText('Re: data migration')).toBeInTheDocument();
    expect(screen.getByText('Zheng Liang')).toBeInTheDocument();
    expect(screen.getByText(/mail\.mailboxOf/)).toHaveTextContent('Chen');
    // The reader's own mailboxes hold none, but there is mail to show.
    expect(screen.queryByText('mail.empty')).not.toBeInTheDocument();
  });

  it("says why a colleague's conversation does not open when it is clicked", async () => {
    colleagues.list = [
      {
        key: 'acc:c1',
        subject: 'Re: data migration',
        count: 2,
        lastFrom: 'Zheng Liang',
        owner: 'Chen',
        at: '2026-10-10T03:00:00.000Z',
      },
    ];
    show(['zheng@lead.example'], { record: true });
    await userEvent.click(
      screen.getByRole('button', { name: /Re: data migration/ }),
    );
    expect(toast).toHaveBeenCalledWith({
      type: 'info',
      title: expect.stringMatching(/mail\.colleagueOnly.*Chen/),
    });
  });

  it('names the addresses it looks for', () => {
    show(['zhang@wg.example']);
    expect(screen.getByText(/mail\.scope/)).toHaveTextContent(
      'zhang@wg.example',
    );
    expect(screen.getByText('mail.empty')).toBeInTheDocument();
  });

  it('names nobody when the record has no address, and says so once', () => {
    show([]);
    expect(screen.queryByText(/mail\.scope/)).not.toBeInTheDocument();
    expect(screen.getByText('mail.noAddress')).toBeInTheDocument();
    expect(screen.getByText('mail.write')).toBeInTheDocument();
  });

  it('names a company by its name, its contacts and its domain, the addresses on hover', () => {
    show(['xu@zhixing-edu.example', 'demo-a64f46febe@demo-591bfe88c8.example'], {
      domain: 'zhixing-edu.example',
      scope: { kind: 'company', name: 'Zhixing' },
    });
    const line = screen.getByText(/mail\.scopeCompany/);
    expect(line).toHaveTextContent('"name":"Zhixing"');
    expect(line).toHaveTextContent('mail.scopeContacts {"count":2}');
    expect(line).toHaveTextContent('"domain":"zhixing-edu.example"');
    expect(line).toHaveAttribute(
      'title',
      'xu@zhixing-edu.example, demo-a64f46febe@demo-591bfe88c8.example, @zhixing-edu.example',
    );
  });

  it("names a deal by its contacts, or its company's while it names none", () => {
    show(['a@x.example', 'b@x.example'], {
      scope: { kind: 'opportunity', fromCompany: false },
    });
    expect(screen.getByText(/mail\.scopeDeal /)).toHaveTextContent(
      '{"count":2}',
    );
    cleanup();
    show(['a@x.example'], {
      scope: { kind: 'opportunity', fromCompany: true },
    });
    expect(screen.getByText(/mail\.scopeDealCompany/)).toHaveTextContent(
      '{"count":1}',
    );
  });
});

it.each([false, true])(
  'offers account setup only with navigation access (denied: %s)',
  async (denied) => {
    colleagues.connected = false;
    const accounts: AppClientRegisteredRoute = {
      id: 'accounts',
      name: 'accounts',
      path: '/mail/accounts',
      auth: 'required',
      source: 'application',
      packageName: 'crm',
      authz: 'skip',
      componentLoader: async () => ({ default: () => null }),
    };
    function Setup() {
      const location = useLocation();
      return location.pathname === '/mail/accounts' ? (
        <output>{JSON.stringify(location.state)}</output>
      ) : (
        <RecordMailPanel
          target={{ addresses: ['synthetic@example.test'] }}
          record={{ entity: 'contacts', id: 'synthetic' }}
        />
      );
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={[
            '/contacts/synthetic/mail?scope=mine&q=synthetic%40example.test#mail',
          ]}
        >
          <RouteTreeProvider
            routes={[accounts]}
            access={{
              loading: false,
              denied: new Set(denied ? [routeKey(accounts)] : []),
            }}
          >
            <Setup />
          </RouteTreeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const connect = screen.queryByText('mail.connect');
    if (denied) {
      expect(connect).toBeNull();
      return;
    }
    expect(connect).toHaveAttribute('href', '/mail/accounts');
    await userEvent.click(connect!);
    expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
      officeMailboxReturn: {
        pathname: '/contacts/synthetic/mail',
        search: '?scope=mine',
        hash: '#mail',
      },
    });
  },
);
