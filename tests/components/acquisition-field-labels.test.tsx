import { apiClientToken } from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { FieldLabels } from '../../client/components/crm/field-label-state.js';
import deDE from '../../client/locales/de-DE.js';
import { Review } from '../../client/pages/settings/acquisition-review.js';
import OfficeAcquisition from '../../client/pages/settings/office-acquisition.js';
import { fixture } from '../logic/acquisition-fixture.js';

const sessionListeners = new Set<() => void>();
const sample = {
  rows: [] as unknown[],
  reader: 'one',
  contactsKnown: true,
};

function render(element: ReactElement) {
  // Exercise the real access-revision check before the workspace can reveal rows.
  const session = () => ({ data: { user: { id: sample.reader } } });
  return renderWithApp(element, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    fetch: answerApi(({ method, path, query }: ApiCall) => {
      if (method === 'GET') {
        if (path === 'workspace/accessRevision')
          return { data: 'revision-' + sample.reader };
        if (path === 'workspace/acquisition/projects')
          return { data: { profiles: [], projects: [], canManage: false } };
        if (path === 'workspace/acquisition' && query?.timeline === '1')
          return { data: [] };
        if (path === 'workspace/acquisition')
          return {
            data: {
              active: 'sample',
              contactsKnown: sample.contactsKnown,
              mandates: [{ slug: 'sample', label: 'Sample' }],
              rows: sample.rows,
              opportunities: [],
            },
          };
        if (path === 'authorization/permissions')
          return { data: { unrestricted: false, permissions: [] } };
      }
      return new Response(null, { status: 404 });
    }),
    services(app) {
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: {
          get: session,
          subscribe(listener: () => void) {
            sessionListeners.add(listener);
            return () => sessionListeners.delete(listener);
          },
        },
      });
      app.container.singleton(
        authorizationClientToken,
        (resolver) => new AuthorizationClient(resolver.resolve(apiClientToken)),
      );
    },
  });
}

it('uses the company industry alias across acquisition views and restores the default on reset', async () => {
  const actor = userEvent.setup();
  const app = (label: string) => (
    <FieldLabels.Provider
      value={{
        user: 'one',
        busy: false,
        update: vi.fn(),
        labels: {
          'companies.industry': {
            label,
            revision: 2,
            changedAt: '2026-12-25',
          },
          'companies.country': {
            label: label ? 'Sitzland' : '',
            revision: 1,
            changedAt: '2026-12-25',
          },
          'leads.industry': {
            label: 'Other',
            revision: 3,
            changedAt: '2026-12-25',
          },
        },
      }}
    >
      <OfficeAcquisition />
    </FieldLabels.Provider>
  );
  const view = await render(app('Sparte'));
  const tab = (name: string) => actor.click(screen.getByRole('tab', { name }));
  expect(await screen.findByText('Unternehmen · Sparte')).toBeTruthy();
  await tab('Unternehmen');
  const header = async () => within(await screen.findByRole('table'));
  expect((await header()).getByRole('button', { name: 'Sparte' })).toBeTruthy();
  expect((await header()).getByText('Sitzland')).toBeTruthy();
  expect(
    (await header()).getByRole('button', { name: /· Sitzland$/ }),
  ).toBeTruthy();
  expect(
    (await header()).getByRole('button', { name: /· Sparte$/ }),
  ).toBeTruthy();
  await tab('Kontakte');
  expect((await header()).getByText('Sparte')).toBeTruthy();
  expect((await header()).getByText('Sitzland')).toBeTruthy();
  expect((await header()).getByText('Kontaktland')).toBeTruthy();
  expect(
    (await header()).getByRole('button', { name: /· Sparte$/ }),
  ).toBeTruthy();
  await tab('Potenzialanalyse');
  await actor.click(
    await screen.findByRole('button', { name: 'Branchenmatrix' }),
  );
  expect((await header()).getByText('Sparte')).toBeTruthy();
  view.rerender(app(''));
  expect((await header()).getByText('Hauptbranche')).toBeTruthy();
  await tab('Unternehmen');
  expect(
    (await header()).getByRole('button', { name: 'Branche' }),
  ).toBeTruthy();
  expect(screen.queryByText('Sparte')).toBeNull();
  expect((await header()).getByText('Land')).toBeTruthy();
  await tab('Kontakte');
  expect((await header()).getByText('Branche')).toBeTruthy();
  expect((await header()).getByText('Firmenland')).toBeTruthy();
  expect((await header()).getByText('Kontaktland')).toBeTruthy();
});

it('uses personal company and contact labels in the import comparison without editing source data', async () => {
  const bundle = fixture('review');
  const original = structuredClone(bundle);
  const company = bundle.companies[0];
  const entry = { label: 'Sparte', revision: 1, changedAt: '2026-12-25' };
  const labels = {
    'companies.industry': entry,
    'contacts.jobTitle': { ...entry, label: 'Funktion' },
    'companies.name': { ...entry, label: 'Firmenname' },
    'contacts.name': { ...entry, label: 'Ansprechperson' },
  };
  const display = (custom: boolean) => (
    <FieldLabels.Provider
      value={
        custom
          ? { user: 'rep', busy: false, update: vi.fn(), labels }
          : undefined
      }
    >
      <Review
        rows={[
          {
            externalId: company.externalId,
            code: 'linked',
            companyId: 'firm-1',
            source: 'review',
            candidates: [],
            issues: [],
            differences: [
              {
                field: 'industry',
                current: 'fastenerTechnology',
                incoming: company.industry,
              },
              { field: 'name', current: 'Current', incoming: company.name },
            ],
            contacts: [
              {
                externalId: company.contacts[0].externalId,
                code: 'linked',
                contactId: 'contact-2',
                candidates: [],
                differences: [
                  {
                    field: 'jobTitle',
                    current: 'Sales',
                    incoming: 'Purchasing',
                  },
                  { field: 'name', current: 'New', incoming: 'Old' },
                ],
              },
            ],
          },
        ]}
        bundle={bundle}
        change={vi.fn()}
        disabled={false}
        dirty={false}
        invalidate={vi.fn()}
      />
    </FieldLabels.Provider>
  );
  const view = await render(display(true));
  for (const { label } of Object.values(labels))
    expect(screen.getByText(new RegExp('^' + label + ' ·'))).toBeTruthy();
  expect(view.container.textContent).toContain('firm-1');
  expect(view.container.textContent).toContain('contact-2');
  view.rerender(display(false));
  expect(screen.getByText(/^Branche ·/)).toBeTruthy();
  expect(
    screen.getByText('Name · CRM bleibt „New“, Quelle „Old“'),
  ).toBeTruthy();
  expect(view.container.textContent).not.toContain('Sparte');
  expect(bundle).toEqual(original);
});

it.each(['companies', 'contacts'])(
  'drills from %s distribution using the linked company industry name and stable sector key',
  async (entity) => {
    const { ProfileChart } =
      await import('../../client/components/crm/profile-mark.js');
    const choose = vi.fn();
    const directory = {
      companies: {
        a: { sector: 'Hydraulik' },
        b: { sector: 'Hydraulik' },
        c: {},
      },
      contacts: {
        x: { companyId: 'a' },
        y: { companyId: 'b' },
        z: { companyId: 'c' },
      },
    } as unknown as import('../../server/providers/crm/next-directory.js').Directory;
    const chart = (label: string) => (
      <FieldLabels.Provider
        value={{
          user: 'one',
          busy: false,
          update: vi.fn(),
          labels: {
            'companies.industry': {
              label,
              revision: 2,
              changedAt: '2026-12-25',
            },
            'leads.industry': {
              label: 'Other',
              revision: 3,
              changedAt: '2026-12-25',
            },
          },
        }}
      >
        <ProfileChart
          entity={entity}
          ids={entity === 'companies' ? ['a', 'b', 'c'] : ['x', 'y', 'z']}
          directory={directory}
          choose={choose}
        />
      </FieldLabels.Provider>
    );
    const ui = await render(chart('Sparte'));
    await userEvent.click(screen.getByRole('button', { name: 'Sparte' }));
    expect(screen.getByText('Sparte · 2 / 3')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Hydraulik/u }));
    expect(choose).toHaveBeenCalledWith('sector', 'Hydraulik');
    ui.rerender(chart(''));
    expect(screen.getByText('Branche · 2 / 3')).toBeTruthy();
    expect(screen.queryByText('Sparte')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: /Ohne Zuordnung/u }),
    );
    expect(choose).toHaveBeenLastCalledWith('sector', 'desk_unknown');
  },
);

it('keeps company and contact countries separate in the table and filters', async () => {
  const actor = userEvent.setup();
  const person = {
    current: true,
    purchasing: false,
    quality: 'missing',
    role: '',
    sourceLabels: [],
  };
  sample.rows = [
    {
      id: 'firm',
      name: 'Beispiel',
      country: 'DE',
      industry: 'Hydraulik',
      industryDetail: '',
      sourceLabels: [],
      research: 'Offen',
      customerIndustries: [],
      applications: [],
      contactsKnown: true,
      contacts: [
        { ...person, id: 'a', name: 'Alma', country: 'AT' },
        { ...person, id: 'b', name: 'Berta' },
      ],
    },
  ];
  try {
    await render(<OfficeAcquisition />);
    await actor.click(screen.getByRole('tab', { name: 'Kontakte' }));
    const table = within(await screen.findByRole('table'));
    expect(table.getByText('Firmenland')).toBeTruthy();
    expect(table.getByText('Kontaktland')).toBeTruthy();
    expect(table.getAllByText('Deutschland')).toHaveLength(2);
    expect(table.getByText('Österreich')).toBeTruthy();
    expect(table.getByText('Ohne Zuordnung')).toBeTruthy();
    await actor.click(table.getByRole('button', { name: /· Erreichbarkeit$/ }));
    expect(await screen.findByText('Keine passenden Datensätze')).toBeTruthy();
    await actor.keyboard('{Escape}');
    await actor.click(table.getByRole('button', { name: /· Kontaktland$/ }));
    await actor.click(screen.getByRole('button', { name: 'Österreich · 1' }));
    await actor.click(screen.getByText('Bestätigen'));
    expect(table.queryByText('Berta')).toBeNull();
    expect(screen.getByText('Kontaktland · Österreich')).toBeTruthy();
    expect(table.getByText('Alma')).toBeTruthy();
    expect(table.getByText('Deutschland')).toBeTruthy();
  } finally {
    sample.rows = [];
  }
});

it('keeps company filters when counting analysis tiles and opening the matching list', async () => {
  const actor = userEvent.setup();
  const base = {
    industryDetail: '',
    sourceLabels: [],
    research: 'Offen',
    customerIndustries: [],
    applications: [],
    contactsKnown: true,
    contacts: [],
    program: 'na',
    verifiedParts: 0,
  };
  sample.rows = [
    { ...base, id: 'a', name: 'Nord', industry: 'Hydraulik' },
    { ...base, id: 'b', name: 'Süd', industry: 'Verbindungstechnik' },
  ];
  try {
    await render(<OfficeAcquisition />);
    const tab = (name: string) =>
      actor.click(screen.getByRole('tab', { name }));
    await tab('Unternehmen');
    const table = async () => within(await screen.findByRole('table'));
    await actor.click(
      (await table()).getByRole('button', { name: /· Korrespondenz$/ }),
    );
    expect(await screen.findByText('Keine passenden Datensätze')).toBeTruthy();
    await actor.keyboard('{Escape}');
    await actor.click(
      (await table()).getByRole('button', { name: /· Branche$/ }),
    );
    await actor.click(screen.getByRole('button', { name: /Hydraulik/ }));
    await actor.click(screen.getByText('Bestätigen'));
    expect((await table()).queryByText('Süd')).toBeNull();
    await tab('Potenzialanalyse');
    expect(
      await screen.findByRole('button', { name: /^Unternehmen\s*1$/ }),
    ).toBeTruthy();
    await actor.click(
      screen.getByRole('button', { name: /^Ohne aktuelle Kontakte\s*1$/ }),
    );
    expect((await table()).getByText('Nord')).toBeTruthy();
    expect((await table()).queryByText('Süd')).toBeNull();
  } finally {
    sample.rows = [];
  }
});

it('opens actual buyer contacts and clears the previous buyer filter for the complete people count', async () => {
  const actor = userEvent.setup();
  const base = {
    current: true,
    role: '',
    quality: 'missing',
    sourceLabels: [],
  };
  sample.rows = [
    {
      id: 'a',
      name: 'Nord',
      industry: 'Hydraulik',
      industryDetail: '',
      sourceLabels: [],
      research: 'Offen',
      customerIndustries: [],
      applications: [],
      contactsKnown: true,
      contacts: [
        { ...base, id: 'a', name: 'Alma', purchasing: true },
        { ...base, id: 'b', name: 'Berta', purchasing: true },
        { ...base, id: 'c', name: 'Charlotte', purchasing: false },
      ],
    },
  ];
  try {
    await render(<OfficeAcquisition />);
    await actor.click(
      await screen.findByRole('button', {
        name: /Einkauf belegt \(Personen\)\s*2/,
      }),
    );
    const table = async () => within(await screen.findByRole('table'));
    expect((await table()).getByText('Alma')).toBeTruthy();
    expect((await table()).getByText('Berta')).toBeTruthy();
    expect((await table()).queryByText('Charlotte')).toBeNull();
    await actor.click(screen.getByRole('tab', { name: 'Überblick' }));
    await actor.click(
      await screen.findByRole('button', { name: /Kontakte \(Personen\)\s*3/ }),
    );
    expect((await table()).getByText('Charlotte')).toBeTruthy();
  } finally {
    sample.rows = [];
  }
});

it('intersects a report link with the existing worklist and removes one filter at a time', async () => {
  const actor = userEvent.setup();
  const base = {
    industry: 'Hydraulik',
    industryDetail: '',
    sourceLabels: [],
    research: 'Offen',
    customerIndustries: [],
    applications: [],
    contactsKnown: true,
    contacts: [],
    program: 'na',
  };
  sample.rows = [
    { ...base, id: 'a', name: 'Nord', verifiedParts: 1 },
    { ...base, id: 'b', name: 'Süd', verifiedParts: 0 },
  ];
  try {
    await render(<OfficeAcquisition />);
    const tab = (name: string) =>
      actor.click(screen.getByRole('tab', { name }));
    await tab('Potenzialanalyse');
    await actor.click(
      await screen.findByRole('button', {
        name: /Konkrete Bauteilgruppen\s*1/,
      }),
    );
    const table = async () => within(await screen.findByRole('table'));
    expect((await table()).queryByText('Süd')).toBeNull();
    await tab('Überblick');
    await actor.click(
      (
        await screen.findAllByRole('button', {
          name: /Ohne aktuelle Kontakte\s*1/,
        })
      )[0],
    );
    expect((await table()).getByText('Nord')).toBeTruthy();
    expect((await table()).queryByText('Süd')).toBeNull();
    await actor.click(
      screen.getByRole('button', { name: 'Konkrete Bauteilgruppen' }),
    );
    expect((await table()).getByText('Süd')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Ohne aktuelle Kontakte' }),
    ).toBeTruthy();
  } finally {
    sample.rows = [];
  }
});

it('omits unavailable contact metrics in the acquisition summary, matrix and research lists', async () => {
  const actor = userEvent.setup();
  sample.contactsKnown = false;
  try {
    await render(<OfficeAcquisition />);
    await actor.click(screen.getByRole('tab', { name: 'Potenzialanalyse' }));
    expect(
      await screen.findByText(
        'Kontaktfelder sind nicht vollständig freigegeben. Die Kontaktabdeckung ist nicht auswertbar.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Personen im aktuellen Lesebereich')).toBeNull();
    expect(screen.queryByText('Ohne aktuelle Kontakte')).toBeNull();
    expect(screen.getByText('Konkrete Bauteilgruppen')).toBeTruthy();
    await actor.click(
      await screen.findByRole('button', { name: 'Branchenmatrix' }),
    );
    expect(screen.queryByText('Einkauf offen')).toBeNull();
    expect(screen.getByText('A/B-Gruppen')).toBeTruthy();
    await actor.click(
      screen.getByRole('button', { name: 'Recherche-Arbeitslisten' }),
    );
    expect(screen.queryByText('Historische Kontakte')).toBeNull();
    expect(screen.getByText('C-Kandidaten offen')).toBeTruthy();
  } finally {
    sample.contactsKnown = true;
  }
});

it('resets searches and unsaved goal changes on a live account switch within one mandate', async () => {
  const actor = userEvent.setup();
  const saved = JSON.stringify({
    metric: 'buyers',
    target: '17',
    deadline: '2027-01-15',
  });
  const key = 'ai-office-acquisition-goal:one:sample';
  localStorage.setItem(key, saved);
  function switchReader(reader: string) {
    act(() => {
      sample.reader = reader;
      for (const listener of sessionListeners) listener();
    });
  }
  try {
    await render(<OfficeAcquisition />);
    async function open() {
      const button = screen.getByRole('button', { name: 'Ziel & Frist' });
      await waitFor(() => expect(button).toBeEnabled());
      await actor.click(button);
    }
    await open();
    const target = screen.getByRole('spinbutton', { name: 'Zielanzahl' });
    expect(target).toHaveValue(17);
    await actor.clear(target);
    await actor.type(target, '42');
    await actor.type(
      screen.getByLabelText('Unternehmen, Kontakt oder Quelllabel suchen'),
      'Privat',
    );
    expect(target).toHaveValue(42);
    switchReader('two');
    expect(screen.queryByDisplayValue('Privat')).toBeNull();
    expect(screen.queryByDisplayValue('42')).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Zielanzahl' })).toBeNull();
    await open();
    expect(screen.queryByDisplayValue('17')).toBeNull();
    sample.contactsKnown = false;
    switchReader('one');
    await open();
    expect(screen.getByRole('spinbutton', { name: 'Zielanzahl' })).toHaveValue(
      17,
    );
    expect(
      screen
        .getByRole('button', { name: 'Speichern' })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.queryByText('0 / 17 Firmen')).toBeNull();
    expect(localStorage.getItem(key)).toEqual(saved);
  } finally {
    localStorage.removeItem(key);
    sample.reader = 'one';
    sample.contactsKnown = true;
  }
});
