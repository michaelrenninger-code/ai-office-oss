import { chooseTransferValue } from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CompanyProposal } from '../../client/pages/settings/office-company-proposal.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

const flows = 'systemSettings/officeFlows';
const manual = flows + '/manual';
const companyId = 'c2132936-578b-4e8d-a5a2-f147caa39536';
const profileId = 'd2132936-578b-4e8d-a5a2-f147caa39536';
const flowId = 'e2132936-578b-4e8d-a5a2-f147caa39536';
const otherCompanyId = 'c2232936-578b-4e8d-a5a2-f147caa39536';
const separateFlowId = 'e2232936-578b-4e8d-a5a2-f147caa39536';
const source = 'c2332936-578b-4e8d-a5a2-f147caa39536';
const reviewId = 'a'.repeat(64);
const knowledgeVersion = 'b'.repeat(64);
const revision = 2;
const sequence = 3;
const proposalText = 'Freigegebener Vorschlag aus einem Wissensartikel';
const acknowledge = 'Einmalig Text mit diesen Quellen anfordern';
const unavailable =
  'Die Wissensbindung für diese Firma und Fassung ist nicht bestätigt. Bitte erneut prüfen.';

const version = {
  flowId,
  sequence,
  revision,
  active: true,
  definition: {
    profileId,
    profileName: 'Sales',
    name: 'Summary',
    instructions: 'Draft',
    start: 'manual',
    goals: ['O1'],
    sourceSettings: {
      akView: '9',
      origin: 'Kunde',
      view: 'Auswahl',
      conditions: [],
      depth: 1,
      parts: [],
      readTables: ['crm:crmCompanies'],
    },
  },
};
const evidence = {
  kind: 'knowledge',
  fact: 'Menge',
  field: 'quantity',
  scope: 'profile',
  revision: 3,
  value: 197,
  documentId: source,
  digest: 'c'.repeat(64),
  at: '2026-03-02T00:46:00.000Z',
};
const preview = {
  name: 'Synthetische Firma',
  city: null,
  instruction: 'Draft',
  provider: 'Testanbieter',
  region: 'EU',
  model: 'lokal/test',
  tariff: 't1',
  ceiling: '900',
};

async function setup(
  options: {
    previewGate?: Promise<void>;
    proposalGate?: Promise<void>;
    mismatched?: boolean;
  } = {},
) {
  let readable = true;
  const calls: { path: string; json: unknown }[] = [];
  const onProposal = Promise.withResolvers<void>();
  const onPreview = Promise.withResolvers<void>();
  const fetch = answerApi(async ({ path, json }) => {
    calls.push({ path, json });
    if (path === flows) {
      return {
        data: [
          version,
          {
            ...version,
            flowId: separateFlowId,
            definition: {
              ...version.definition,
              name: 'Separate Quellenfassung',
              knowledgeStamp: 'd'.repeat(64),
            },
          },
        ],
      };
    }
    const input = json as {
      includeKnowledge?: true;
      revalidateKnowledgeReview?: string;
    };
    if (path === manual)
      return { data: { receipt: { runId: 'run', revision: 1 } } };
    if (path === manual + '/preview') {
      if (!input.includeKnowledge)
        return { data: { ...preview, reviewId: 'plain' } };
      if (
        !readable ||
        (input.revalidateKnowledgeReview &&
          input.revalidateKnowledgeReview !== reviewId)
      )
        return { data: null };
      const data = {
        ...preview,
        reviewId,
        knowledge: {
          version: knowledgeVersion,
          subject: {
            companyId: options.mismatched ? otherCompanyId : companyId,
            profileId,
            flowId,
            revision,
            sequence,
          },
          evidence: [evidence],
        },
      };
      if (!input.revalidateKnowledgeReview) {
        onPreview.resolve();
        await options.previewGate;
      }
      return { data };
    }
    if (path === manual + '/proposal') {
      onProposal.resolve();
      const authorized = readable && input.includeKnowledge === true;
      await options.proposalGate;
      return authorized
        ? { data: { status: 'ready', text: proposalText } }
        : { data: { status: 'blocked' } };
    }
    return new Response(null, { status: 404 });
  });
  const switchCompany = Promise.withResolvers<() => void>();
  function View() {
    const [company, setCompany] = useState(companyId);
    switchCompany.resolve(() => setCompany(otherCompanyId));
    return <CompanyProposal companyId={company} userId='owner' />;
  }
  await renderWithApp(<View />, {
    locale: 'de-DE',
    fetch,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'owner' } } }),
          subscribe: () => () => {},
        },
      } as never);
    },
  });
  const user = userEvent.setup();
  await user.click(screen.getByText('Verfügbare Abläufe laden'));
  await chooseTransferValue(user, await screen.findByRole('combobox'), flowId);
  expect(screen.queryByText(/Separate Quellenfassung/)).toBeNull();
  await user.type(screen.getByRole('textbox'), 'Synthetische Anfrage');
  const checkbox = screen.getByRole('checkbox', {
    name: 'Gebundene Wissensquellen für diese Firma prüfen',
  });
  expect(checkbox).toHaveAttribute('aria-checked', 'false');
  await user.click(checkbox);
  return {
    user,
    calls,
    start: () => user.click(screen.getByText('Daten und Kosten prüfen')),
    async confirm() {
      await user.click(await screen.findByText(acknowledge));
    },
    revokeInSecondSession() {
      readable = false;
    },
    focus() {
      window.dispatchEvent(new Event('focus'));
    },
    switchCompany: await switchCompany.promise,
    onProposal: onProposal.promise,
    onPreview: onPreview.promise,
  };
}

it('R25-W6.1 requires explicit selection and confirmation, shows the exact sources and cost, and clears a displayed answer after revocation', async () => {
  const f = await setup();
  await f.start();
  await screen.findByText(source);
  expect(screen.getByText('900')).toBeTruthy();
  expect(screen.getByText('Synthetische Firma')).toBeTruthy();
  expect(screen.getByText(/Menge · quantity · 197/u)).toBeTruthy();
  expect(f.calls.filter((call) => call.path.endsWith('/proposal'))).toEqual([]);

  await f.confirm();
  await screen.findByText(proposalText);
  expect(screen.getByText('Belegte Angaben mit Fundstellen')).toBeTruthy();
  expect(f.calls.filter((call) => call.path.endsWith('/proposal'))).toEqual([
    expect.objectContaining({
      json: expect.objectContaining({
        reviewId,
        includeKnowledge: true,
        confirm: true,
        request: expect.objectContaining({
          flowId,
          profileId,
          revision,
          sequence,
        }),
      }),
    }),
  ]);
  f.revokeInSecondSession();
  await act(async () => f.focus());
  await screen.findByText(unavailable);
  expect(screen.queryByText(proposalText)).toBeNull();
  expect(screen.queryByText(source)).toBeNull();
  expect(screen.queryByText(acknowledge)).toBeNull();
});

it('R25-W6.1 withholds sources from an outdated preview response', async () => {
  const gate = Promise.withResolvers<void>();
  const f = await setup({ previewGate: gate.promise });
  try {
    await f.start();
    await f.onPreview;
    f.revokeInSecondSession();
  } finally {
    gate.resolve();
  }
  await screen.findByText(unavailable);
  expect(screen.queryByText(source)).toBeNull();
  expect(screen.queryByText(acknowledge)).toBeNull();
  expect(f.calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
});

it('R25-W6.1 blocks a preview bound to another company', async () => {
  const f = await setup({ mismatched: true });
  await f.start();
  await screen.findByText(unavailable);
  expect(screen.queryByText(source)).toBeNull();
  expect(screen.queryByText(acknowledge)).toBeNull();
});

it('R25-W6.1 clears the open approval on the periodic check without a focus event', async () => {
  const recheck = Promise.withResolvers<() => void>();
  const schedule = window.setInterval.bind(window);
  const spy = vi
    .spyOn(window, 'setInterval')
    .mockImplementation((handler, delay, ...args) => {
      if (delay === 5000 && typeof handler === 'function')
        recheck.resolve(() => {
          handler();
        });
      return schedule(handler, delay, ...args);
    });
  onTestFinished(() => {
    spy.mockRestore();
  });
  const f = await setup();
  await f.start();
  await screen.findByText(source);
  const tick = await recheck.promise;
  f.revokeInSecondSession();
  await act(async () => tick());
  await screen.findByText(unavailable);
  expect(screen.queryByText(source)).toBeNull();
  expect(screen.queryByText(acknowledge)).toBeNull();
  expect(f.calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
});

it('R25-W6.1 checks the saved consent again before starting a model call', async () => {
  const f = await setup();
  await f.start();
  await screen.findByText(source);
  f.revokeInSecondSession();
  await f.confirm();
  await screen.findByText(unavailable);
  expect(f.calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
  expect(screen.queryByText(source)).toBeNull();
});

it('R25-W6.3 checks a returned answer before displaying it even without a focus event', async () => {
  const gate = Promise.withResolvers<void>();
  const f = await setup({ proposalGate: gate.promise });
  try {
    await f.start();
    await f.confirm();
    await f.onProposal;
    f.revokeInSecondSession();
  } finally {
    await act(async () => {
      gate.resolve();
    });
  }
  await screen.findByText(unavailable);
  expect(screen.queryByText(proposalText)).toBeNull();
  expect(screen.queryByText(source)).toBeNull();
});

it.each(['second session', 'company', 'profile'] as const)(
  'R25-W6.3 discards a late answer after a change in %s',
  async (change) => {
    const gate = Promise.withResolvers<void>();
    const f = await setup({ proposalGate: gate.promise });
    try {
      await f.start();
      await f.confirm();
      await f.onProposal;
      await act(async () => {
        if (change === 'company') f.switchCompany();
        if (change === 'profile') withdrawTrialAccess(profileId);
        if (change === 'second session') {
          f.revokeInSecondSession();
          f.focus();
        }
      });
      if (change === 'second session') await screen.findByText(unavailable);
      else if (change === 'profile')
        await screen.findByText('Offenen Vorgang prüfen');
      else await screen.findByText('Verfügbare Abläufe laden');
    } finally {
      await act(async () => {
        gate.resolve();
      });
    }
    expect(screen.queryByText(proposalText)).toBeNull();
    expect(screen.queryByText(source)).toBeNull();
    expect(screen.queryByText(acknowledge)).toBeNull();
    await waitFor(() => {
      expect(
        f.calls.filter((call) => call.path.endsWith('/proposal')),
      ).toHaveLength(1);
    });
  },
);
