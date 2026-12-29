import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import { Calculation } from '../../client/pages/settings/office-calculation.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import type {
  OfficeOriginal,
  OfficeOriginalAnchor,
} from '../../client/pages/settings/office-original-picker.js';
import { evidenceDocumentReader } from '../../client/pages/settings/office-original-document.js';
import { timedVisitAnchor } from '../../client/pages/settings/office-original-calendar-anchor.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import {
  checkBindings,
  type CheckId,
} from '../../server/providers/crm/office-check-contract.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import {
  calloffInput,
  priceInput,
  practiceCases,
} from '../logic/helpers/coding06-cases.js';

const anchor = { mail: { accountId: 'test-account', messageId: 'test-mail' } };
const evidence = practiceCases['demometal-project'].source as {
  request: Record<string, unknown>;
  projects: Record<string, unknown>[];
};
const manual = JSON.stringify(evidence);
const original = {
  kind: 'mail',
  id: 'test-original',
  label: 'Synthetische Zeichnungsanfrage',
  version: 'v4',
  refs: ['test-mail', '/untrusted-original-reference'],
  token: 'test-original-selection',
  source: JSON.stringify(evidence) + ' '.repeat(4100),
} satisfies OfficeOriginal;
const other = {
  ...original,
  id: 'other-test-original',
  label: 'Andere Zeichnungsanfrage',
  token: 'other-test-original-selection',
};

async function setup({
  options = [original, other],
  discovery,
  waitForOriginals,
  evaluationWait,
  failDiscovery = false,
  originalFailure,
  calculationConflict = false,
  deny = false,
  check = 'demometal-project',
  domainResult = false,
  freshOptions,
  activeAnchor = anchor,
}: {
  options?: OfficeOriginal[];
  discovery?: Promise<void>;
  waitForOriginals?: (request: number) => Promise<void> | undefined;
  evaluationWait?: Promise<void>;
  failDiscovery?: boolean;
  originalFailure?: (request: number) => boolean;
  calculationConflict?: boolean;
  deny?: boolean;
  check?: CheckId;
  domainResult?: boolean;
  freshOptions?:
    OfficeOriginal[] | ((request: number) => OfficeOriginal[] | undefined);
  activeAnchor?: OfficeOriginalAnchor;
} = {}) {
  const close = vi.fn();
  const version = fresh(checkBindings[check][0]);
  version.revision = 3;
  version.sequence = 2;
  const binding = { id: check, version: 1 as const };
  version.definition.businessCheck = binding;
  const flow = {
    profileId: version.definition.profileId,
    flowId: version.flowId,
    revision: version.revision,
    sequence: version.sequence,
  };
  const revision = 'test-access';
  const fetchOriginals = vi.fn();
  const evaluate = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (path === 'workspace/accessRevision') return { data: revision };
    if (path === 'systemSettings/officeFlows/originals' && method === 'POST') {
      fetchOriginals(json);
      if (
        (failDiscovery && fetchOriginals.mock.calls.length === 1) ||
        originalFailure?.(fetchOriginals.mock.calls.length)
      )
        return Response.json(
          { code: 'unavailable', message: 'sensitive-service-details' },
          { status: 503 },
        );
      if (discovery) await discovery;
      await waitForOriginals?.(fetchOriginals.mock.calls.length);
      return {
        data:
          fetchOriginals.mock.calls.length > 1
            ? typeof freshOptions === 'function'
              ? (freshOptions(fetchOriginals.mock.calls.length) ?? options)
              : (freshOptions ?? options)
            : options,
      };
    }
    if (path === 'systemSettings/officeFlows/calculate' && method === 'POST') {
      evaluate(json);
      if (evaluationWait) await evaluationWait;
      if (deny) {
        return Response.json({ code: 'forbidden' }, { status: 403 });
      }
      if (calculationConflict && evaluate.mock.calls.length === 1)
        return Response.json({ code: 'conflict' }, { status: 409 });
      if (domainResult) {
        const input = json as { original?: string; source?: string };
        const source =
          input.source ??
          options.find((entry) => entry.token === input.original)?.source;
        const data =
          source && (await reviewEvidence(binding, source, !!input.original));
        if (!data)
          return Response.json({ code: 'validation' }, { status: 400 });
        return { data };
      }
      return {
        data: {
          text: 'Synthetisches Ergebnis',
          review: {
            binding: version.definition.businessCheck,
            branch: practiceCases[check].branch,
            references: original.refs,
            digest: 'c'.repeat(64),
            result: '{}',
          },
        },
      };
    }
    return new Response(null, { status: 404 });
  });
  const user = userEvent.setup();
  const mailRoute: AppClientRegisteredRoute = {
    path: '/mail',
    id: 'mail',
    name: 'Mail',
    packageName: 'test',
    source: 'application',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  };
  let switchAnchor: (value: OfficeOriginalAnchor) => void = () => {};
  function Fixture() {
    const [active, setActive] = useState(activeAnchor);
    switchAnchor = setActive;
    return (
      <RouteTreeProvider
        routes={[
          mailRoute,
          { ...mailRoute, id: 'tasks', path: '/tasks', name: 'Tasks' },
        ]}
      >
        <Calculation
          version={version}
          revision={revision}
          anchor={active}
          close={close}
        />
      </RouteTreeProvider>
    );
  }
  await renderWithApp(<Fixture />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch: respond,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'synthetic-user' } } }),
          subscribe: () => () => undefined,
        },
      });
    },
  });
  const dialog = within(await screen.findByRole('dialog'));
  const button = (name: string) => dialog.getByRole('button', { name });
  const search = () => user.click(button('Originale suchen'));
  const openManual = () => user.click(button('Angaben manuell eingeben'));
  const choose = async (label = original.label) =>
    user.click(
      await dialog.findByRole('button', {
        name: 'Übernehmen · ' + label,
      }),
    );
  const preview = () => user.click(button('Vorschau prüfen'));
  const calculate = () => user.click(button('Jetzt auswerten'));
  return {
    user,
    dialog,
    button,
    search,
    openManual,
    choose,
    preview,
    calculate,
    flow,
    evaluate,
    fetchOriginals,
    switchAnchor,
    close,
  };
}

it('opens without reading originals, preserves exact selection on return, and evaluates by token', async () => {
  const ui = await setup();
  expect(ui.fetchOriginals).not.toHaveBeenCalled();
  await ui.search();
  expect(ui.fetchOriginals).toHaveBeenCalledExactlyOnceWith({
    ...ui.flow,
    ...anchor,
  });
  await ui.choose();
  await ui.preview();
  expect(ui.dialog.getByText('E-Mail · Fassung v4')).toBeVisible();
  expect(ui.dialog.queryByText('/untrusted-original-reference')).toBeNull();
  await ui.user.click(ui.button('Fassung und Fundstellen'));
  expect(ui.dialog.getByText('/untrusted-original-reference')).toBeVisible();
  expect(ui.dialog.queryByRole('link')).toBeNull();
  await ui.user.click(ui.button('Zur Originalauswahl'));
  const selected = ui.button('Übernehmen · ' + original.label);
  expect(selected).toHaveAttribute('aria-pressed', 'true');
  expect(selected).toHaveFocus();
  expect(ui.button('Übernehmen · ' + other.label)).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(ui.evaluate).toHaveBeenCalledExactlyOnceWith({
    ...ui.flow,
    ...anchor,
    original: original.token,
  });
  expect(ui.dialog.queryByText('Synthetisches Ergebnis')).toBeNull();
  await ui.user.click(ui.button('Ausführliche Begründung'));
  expect(await ui.dialog.findByText('Synthetisches Ergebnis')).toBeVisible();
  expect(ui.fetchOriginals).toHaveBeenCalledTimes(3);
});

it('keeps the existing draft and lets the user explicitly detach a partial original for editing', async () => {
  const partial = {
    ...original,
    source: JSON.stringify({ request: evidence.request }),
  };
  const ui = await setup({ options: [partial] });
  await ui.openManual();
  await ui.user.click(ui.button('JSON einfügen'));
  fireEvent.change(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' }), {
    target: { value: manual },
  });
  await ui.search();
  await ui.choose();
  await ui.user.click(ui.button('Manuellen Entwurf öffnen'));
  expect(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' })).toHaveValue(
    manual,
  );
  await ui.search();
  await ui.choose();
  await ui.user.click(ui.button('Angaben in Entwurf kopieren'));
  expect(
    ui.dialog.getByText(/ersetzen den bisherigen manuellen Entwurf/u),
  ).toBeVisible();
  await ui.user.click(ui.button('Kopieren und bearbeiten'));
  const input = await ui.dialog.findByRole('textbox', {
    name: 'JSON einfügen',
  });
  expect(input).toHaveValue(partial.source);
  fireEvent.change(input, { target: { value: manual } });
  await ui.preview();
  await ui.calculate();
  expect(ui.evaluate).toHaveBeenCalledExactlyOnceWith({
    ...ui.flow,
    source: manual,
  });
});

it('shows only the original choices and returns to the manual draft without applying a choice', async () => {
  const ui = await setup();
  await ui.openManual();
  await ui.user.click(ui.button('JSON einfügen'));
  fireEvent.change(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' }), {
    target: { value: manual },
  });
  await ui.search();
  expect(
    ui.dialog.queryByRole('textbox', { name: 'JSON einfügen' }),
  ).toBeNull();
  expect(
    ui.dialog.queryByRole('button', { name: 'Vorschau prüfen' }),
  ).toBeNull();
  await ui.user.click(ui.button('Zurück zu den Angaben'));
  expect(ui.button('Originale suchen')).toHaveFocus();
  expect(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' })).toHaveValue(
    manual,
  );
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('deduplicates in-flight searches and returns by Escape from the row to the preserved input', async () => {
  const deferred = Promise.withResolvers<void>();
  const ui = await setup({ discovery: deferred.promise });
  await ui.openManual();
  await ui.user.click(ui.button('JSON einfügen'));
  fireEvent.change(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' }), {
    target: { value: manual },
  });
  const search = ui.button('Originale suchen');
  await ui.user.dblClick(search);
  expect(search).toBeDisabled();
  expect(await ui.dialog.findByRole('status')).toHaveTextContent(
    /Originale werden gesucht/u,
  );
  expect(ui.fetchOriginals).toHaveBeenCalledTimes(1);
  await act(async () => deferred.resolve());
  const reference = await ui.dialog.findByRole('button', {
    name: 'Fassung und Fundstellen · ' + original.label,
  });
  await ui.user.click(reference);
  await ui.user.keyboard('{Escape}');
  expect(reference).toHaveFocus();
  expect(reference).toHaveAttribute('aria-expanded', 'false');
  await ui.user.keyboard('{Escape}');
  expect(search).toHaveFocus();
  expect(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' })).toHaveValue(
    manual,
  );
  await ui.search();
  expect(
    await ui.dialog.findByRole('button', {
      name: 'Übernehmen · ' + original.label,
    }),
  ).toBeVisible();
  await ui.user.click(ui.button('Zurück zu den Angaben'));
  expect(search).toHaveFocus();
  expect(ui.dialog.getByRole('textbox', { name: 'JSON einfügen' })).toHaveValue(
    manual,
  );
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('keeps the verified selection when the user leaves the picker without replacing it', async () => {
  const ui = await setup();
  await ui.search();
  await ui.choose();
  await ui.user.click(ui.button('Original wechseln'));
  await ui.dialog.findByRole('button', { pressed: true });
  expect(
    ui.dialog.queryByRole('button', { name: 'Original wechseln' }),
  ).toBeNull();
  await ui.user.click(ui.button('Auswahl behalten'));
  expect(ui.button('Original wechseln')).toHaveFocus();
  await ui.preview();
  await ui.calculate();
  expect(ui.evaluate).toHaveBeenCalledExactlyOnceWith({
    ...ui.flow,
    ...anchor,
    original: original.token,
  });
});

it('leaves manual input available when discovery is empty', async () => {
  const ui = await setup({ options: [] });
  await ui.search();
  expect(
    await ui.dialog.findByText(/keine passenden Originale/u),
  ).toBeVisible();
  expect(ui.dialog.queryByRole('button', { name: 'JSON einfügen' })).toBeNull();
  await ui.openManual();
  expect(ui.button('JSON einfügen')).toBeEnabled();
});

it('starts at original search when opened for a specific message and confirms ambiguous choices explicitly', async () => {
  const ui = await setup();
  expect(ui.button('Originale suchen')).toBeEnabled();
  expect(ui.button('Angaben manuell eingeben')).toBeEnabled();
  expect(
    ui.dialog.queryByRole('button', { name: 'Vorschau prüfen' }),
  ).toBeNull();
  expect(ui.dialog.queryByRole('button', { name: 'JSON einfügen' })).toBeNull();
  expect(ui.fetchOriginals).not.toHaveBeenCalled();
  await ui.search();
  expect(
    await ui.dialog.findAllByRole('button', { pressed: false }),
  ).toHaveLength(2);
  expect(ui.dialog.queryByRole('button', { pressed: true })).toBeNull();
  await ui.user.click(ui.button('Zurück zur Suche'));
  expect(ui.button('Originale suchen')).toHaveFocus();
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('keeps the direct manual path when there is no original anchor', async () => {
  const ui = await setup({ activeAnchor: {} });
  expect(ui.button('JSON einfügen')).toBeEnabled();
  expect(ui.button('Vorschau prüfen')).toBeEnabled();
  expect(ui.fetchOriginals).not.toHaveBeenCalled();
});

it('recovers a DEMOMETAL drawing conflict by confirming the newly authorized revision before calculating again', async () => {
  const changed = {
    ...original,
    label: 'Synthetische Zeichnungsanfrage neu',
    version: 'v5',
    token: 'new-version-token',
  };
  const ui = await setup({
    options: [original],
    freshOptions: [changed],
    calculationConflict: true,
    domainResult: true,
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  expect(
    await ui.dialog.findByRole('heading', { name: 'Original geändert' }),
  ).toBeVisible();
  expect(ui.dialog.queryByText(original.label)).toBeNull();
  expect(ui.dialog.queryByText(changed.label)).toBeNull();
  expect(
    ui.dialog.queryByRole('button', { name: /manuell|Vorschau prüfen/u }),
  ).toBeNull();
  await ui.user.click(ui.button('Originale erneut suchen'));
  await ui.choose(changed.label);
  await ui.preview();
  await ui.calculate();
  expect(ui.evaluate.mock.calls.map(([request]) => request.original)).toEqual([
    original.token,
    changed.token,
  ]);
});

it('separates a changed DEMOPOLY certificate from technical failure and empty results during recovery', async () => {
  const first = {
    ...original,
    kind: 'document' as const,
    label: 'Synthetisches Zeugnis alt',
    source: JSON.stringify(practiceCases['np-batch'].source),
  };
  const changed = {
    ...first,
    label: 'Synthetisches Zeugnis neu',
    version: 'v5',
    token: 'certificate-new',
  };
  const ui = await setup({
    check: 'np-batch',
    options: [first],
    freshOptions: (request) => (request === 4 ? [] : [changed]),
    originalFailure: (request) => request === 3,
  });
  await ui.search();
  await ui.choose(first.label);
  await ui.preview();
  await ui.user.click(ui.button('Zur Originalauswahl'));
  expect(
    await ui.dialog.findByRole('heading', { name: 'Original geändert' }),
  ).toBeVisible();
  await ui.user.click(ui.button('Originale erneut suchen'));
  expect(await ui.dialog.findByRole('alert')).toHaveTextContent(
    /gerade nicht erreichbar/u,
  );
  expect(ui.dialog.queryByText('sensitive-service-details')).toBeNull();
  expect(ui.dialog.queryByText(changed.label)).toBeNull();
  await ui.user.click(ui.button('Originale erneut suchen'));
  expect(await ui.dialog.findByRole('status')).toHaveTextContent(
    /keine aktuelle Fassung/u,
  );
  expect(
    ui.dialog.queryByRole('button', { name: /manuell|Vorschau prüfen/u }),
  ).toBeNull();
  await ui.user.click(ui.button('Originale erneut suchen'));
  expect(
    await ui.dialog.findByRole('button', {
      name: 'Übernehmen · ' + changed.label,
    }),
  ).toBeVisible();
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('discards late originals on access withdrawal', async () => {
  let finish = () => {};
  const discovery = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const ui = await setup({ discovery });
  await ui.search();
  await act(async () => {
    withdrawTrialAccess(ui.flow.profileId);
    finish();
  });
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(ui.dialog.queryByText(original.label)).toBeNull();
  await ui.user.click(ui.button('Schließen'));
  expect(ui.close).toHaveBeenCalledTimes(1);
});

it('removes selected references when the calculation is denied', async () => {
  const ui = await setup({ deny: true });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(ui.dialog.queryByText(original.label)).toBeNull();
  expect(ui.dialog.queryByText('/untrusted-original-reference')).toBeNull();
});

it.each([
  ['demometal-project', { request: evidence.request }, 'Vergleichsvorgänge'],
  ['demometal-follow-up', { companyId: 'Nord' }, 'Kontakt-ID'],
] as const)(
  'shows missing details for a partial %s original before calculating',
  async (check, values, missing) => {
    const ui = await setup({
      check,
      options: [{ ...original, source: JSON.stringify(values) }],
    });
    await ui.search();
    await ui.choose();
    await ui.preview();
    expect(
      ui.dialog.getByRole('heading', { name: 'Fehlende Angaben' }),
    ).toBeVisible();
    expect(ui.dialog.getByText(missing, { exact: true })).toBeVisible();
    expect(
      ui.dialog.queryByRole('button', { name: 'Jetzt auswerten' }),
    ).toBeNull();
    expect(ui.evaluate).not.toHaveBeenCalled();
    await ui.user.click(ui.button('Angaben in Entwurf kopieren'));
    expect(ui.dialog.getByText(/Originalbezug entfällt/u)).toBeVisible();
    await ui.user.keyboard('{Escape}');
    expect(ui.button('Angaben in Entwurf kopieren')).toHaveFocus();
    expect(
      ui.dialog.getByRole('heading', { name: 'Fehlende Angaben' }),
    ).toBeVisible();
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(1);
    await ui.user.click(ui.button('Angaben in Entwurf kopieren'));
    await ui.user.click(ui.button('Kopieren und bearbeiten'));
    await ui.user.click(
      await ui.dialog.findByRole('button', { name: 'JSON einfügen' }),
    );
    expect(
      ui.dialog.getByRole('textbox', { name: 'JSON einfügen' }),
    ).toHaveValue(JSON.stringify(values));
  },
);

it('cannot copy evidence into the manual draft after the original is withdrawn', async () => {
  const ui = await setup({ freshOptions: [other] });
  await ui.search();
  await ui.choose();
  await ui.user.click(ui.button('Angaben in Entwurf kopieren'));
  await ui.user.click(ui.button('Kopieren und bearbeiten'));
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(ui.dialog.queryByRole('button', { name: 'JSON einfügen' })).toBeNull();
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('keeps long technical identifiers under an accessible disclosure in the preview', async () => {
  const fullVersion = 'version-' + 'v'.repeat(160);
  const fullReference = 'reference-' + 'r'.repeat(220);
  const ui = await setup({
    options: [{ ...original, version: fullVersion, refs: [fullReference] }],
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  expect(ui.dialog.queryByText(fullReference)).toBeNull();
  await ui.user.click(ui.button('Fassung und Fundstellen'));
  expect(ui.dialog.getByText(fullVersion)).toBeVisible();
  expect(ui.dialog.getByText(fullReference)).toBeVisible();
});

it.each([
  ['np-batch', 'documents', 'id', 'reference', 'Chargenbelege', 'document'],
  ['demometal-project', 'projects', 'number', 'ref', 'Vergleichsvorgänge', 'mail'],
] as const)(
  'reveals the exact last reference through bounded preview groups and removes it on access withdrawal for %s',
  async (check, key, identifier, reference, title, kind) => {
    const sample = practiceCases[check].source;
    const [entry] = (sample as Record<string, Record<string, unknown>[]>)[key];
    const location = 'Fundstelle-' + 'e'.repeat(220);
    const selected = {
      ...original,
      kind,
      version: 'v4',
      source: JSON.stringify({
        ...sample,
        [key]: Array.from({ length: 10 }, (_, index) => ({
          ...entry,
          [identifier]: 'Quelle ' + (index + 1),
          [reference]: index === 9 ? location : 'Beleg ' + index,
        })),
      }),
    };
    const ui = await setup({ check, options: [selected] });
    await ui.search();
    await ui.choose();
    await ui.preview();
    expect(
      ui.dialog.queryByRole('button', { name: title + ' · 10' }),
    ).toBeNull();
    await ui.user.click(ui.button('Übernommene Angaben'));
    const group = await ui.dialog.findByRole('button', {
      name: title + ' · 10',
    });
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(2);
    expect(ui.dialog.getByText(selected.label)).toBeVisible();
    await ui.user.click(group);
    const range = ui.button('Einträge 9–10');
    expect(
      ui.dialog.queryByRole('button', { name: 'Eintrag 10 · Quelle 10' }),
    ).toBeNull();
    await ui.user.click(range);
    const last = ui.button('Eintrag 10 · Quelle 10');
    await ui.user.click(last);
    expect(ui.dialog.getByText(location)).toBeVisible();
    expect(ui.dialog.queryByRole('link', { name: location })).toBeNull();
    await ui.user.keyboard('{Escape}');
    expect(last).toHaveFocus();
    expect(ui.dialog.queryByText(location)).toBeNull();
    await ui.user.keyboard('{Escape}');
    expect(range).toHaveFocus();
    expect(group).toHaveAttribute('aria-expanded', 'true');
    await ui.user.click(range);
    await ui.user.click(ui.button('Eintrag 10 · Quelle 10'));
    await act(async () => withdrawTrialAccess(ui.flow.profileId));
    expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
    expect(ui.dialog.queryByText(location)).toBeNull();
    expect(ui.dialog.queryByText(selected.label)).toBeNull();
  },
);

it('shows ambiguous project choices and compares the different project revision within the result', async () => {
  const project = evidence.projects[0];
  const options = [
    {
      ...original,
      source: JSON.stringify({
        ...evidence,
        projects: [
          project,
          { ...project, revision: 'D', number: 'P2', ref: 'ref-P2' },
          { ...project, revision: 'B', number: 'P3', ref: 'ref-P3' },
        ],
      }),
    },
    {
      ...other,
      source: JSON.stringify({
        ...evidence,
        projects: [{ ...project, revision: 'E' }],
      }),
    },
  ];
  const ui = await setup({ options, domainResult: true });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(await ui.dialog.findByText('P2')).toBeVisible();
  expect(ui.dialog.getByText('P3')).toBeVisible();
  await ui.user.click(ui.button('Zur Originalauswahl'));
  await ui.user.click(ui.button('Übernehmen · ' + other.label));
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(await ui.dialog.findByText('Angefragter Index')).toBeVisible();
  expect(ui.dialog.getByText('Index im Vorgang')).toBeVisible();
  expect(ui.dialog.getByText('E', { exact: true })).toBeVisible();
});

it.each(['demometal-project', 'akquise-ruecklauf'] as const)(
  'opens the controlled local original excerpt for %s and restores focus without opening external media',
  async (check) => {
    const excerpt = 'Erste Belegzeile. <img src="https://test.invalid/pixel">';
    const selected = {
      ...original,
      mail: { ...anchor.mail, excerpt },
      source: JSON.stringify(practiceCases[check].source),
    };
    const ui = await setup({ check, options: [selected] });
    await ui.search();
    await ui.choose();
    await ui.preview();
    const trigger = ui.button('Mailauszug öffnen');
    await ui.user.click(trigger);
    const detail = within(
      await screen.findByRole('dialog', {
        name: 'Auszug aus der Originalmail',
      }),
    );
    expect(detail.getByText(excerpt)).toBeVisible();
    expect(detail.queryByRole('img')).toBeNull();
    expect(detail.queryByRole('link')).toBeNull();
    await ui.user.click(detail.getByRole('button', { name: 'Zur Auswertung' }));
    expect(
      await ui.dialog.findByRole('button', { name: 'Mailauszug öffnen' }),
    ).toBeVisible();
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(3);
    expect(ui.evaluate).not.toHaveBeenCalled();
  },
);

it('hides the checked excerpt if the selected mail no longer matches', async () => {
  const selected = {
    ...original,
    mail: { ...anchor.mail, excerpt: 'Synthetische Originalstelle' },
  };
  const replaced = {
    ...selected,
    mail: { ...selected.mail, messageId: 'other-message' },
  };
  const ui = await setup({ options: [selected], freshOptions: [replaced] });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.user.click(ui.button('Mailauszug öffnen'));
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(screen.queryByText('Synthetische Originalstelle')).toBeNull();
});

async function compareVariants(
  check: 'demometal-project' | 'np-calloff',
  settings: Pick<
    NonNullable<Parameters<typeof setup>[0]>,
    'freshOptions' | 'waitForOriginals'
  > = {},
) {
  const sample = practiceCases[check].source;
  const first = {
    ...original,
    label: 'Synthetische Quelle',
    kind: 'document' as const,
    version: 'v1',
    source: JSON.stringify(sample),
  };
  const second = {
    ...first,
    id: check === 'np-calloff' ? 'second-receipt-original' : first.id,
    token: 'selection-v2',
    version: 'v2',
    source: JSON.stringify(
      check === 'demometal-project'
        ? { ...evidence, request: { ...evidence.request, revision: 'D' } }
        : {
            ...calloffInput,
            documents: [
              ...calloffInput.documents,
              {
                ...calloffInput.documents[0],
                id: 'later-extra-slip',
                received: '2026-05-07T10:00:00Z',
              },
            ],
          },
    ),
  };
  const ui = await setup({
    check,
    options: [first, second],
    domainResult: true,
    ...settings,
  });
  await ui.search();
  await ui.choose(first.label + ' · Dokument · Fassung v1');
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Zur Originalauswahl' }),
  );
  await ui.choose(second.label + ' · Dokument · Fassung v2');
  await ui.preview();
  await ui.calculate();
  return { ...ui, first, second };
}

it.each([
  ['demometal-project', 'Angefragte Zeichnung'],
  ['np-calloff', 'Dokumente'],
] as const)(
  'compares exact previous and current %s sources and verifies again before restoring',
  async (check, field) => {
    const ui = await compareVariants(check);
    await ui.user.click(ui.button('Vorheriges Ergebnis vergleichen'));
    const now = within(
      await ui.dialog.findByRole('region', { name: 'Aktuelle Auswertung' }),
    );
    const prior = within(
      ui.dialog.getByRole('region', { name: 'Vorherige Auswertung' }),
    );
    expect(now.getByText('Dokument · Fassung v2')).toBeVisible();
    expect(prior.getByText('Dokument · Fassung v1')).toBeVisible();
    expect(ui.dialog.getByText('Geänderte Angaben · ' + field)).toBeVisible();
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(3);
    await ui.user.keyboard('{Escape}');
    await waitFor(() =>
      expect(ui.button('Vorheriges Ergebnis vergleichen')).toHaveFocus(),
    );
    expect(
      ui.dialog.queryByRole('region', { name: 'Vorherige Auswertung' }),
    ).toBeNull();
    await ui.user.click(ui.button('Vorheriges Ergebnis vergleichen'));
    await ui.user.click(
      await ui.dialog.findByRole('button', {
        name: 'Vorherige Eingaben übernehmen',
      }),
    );
    expect(await ui.dialog.findByText('Dokument · Fassung v1')).toBeVisible();
    expect(ui.dialog.queryByText('Dokument · Fassung v2')).toBeNull();
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(6);
    expect(ui.evaluate).toHaveBeenCalledTimes(2);
  },
);

it.each([
  ['demometal-project', 'Vorherige Eingaben übernehmen'],
  ['np-calloff', 'Vergleich schließen'],
] as const)(
  'rejects a stale source when leaving the %s comparison via %s',
  async (check, action) => {
    const readback: { options?: OfficeOriginal[] } = {};
    const ui = await compareVariants(check, {
      freshOptions: (request) => (request >= 4 ? readback.options : undefined),
    });
    readback.options =
      check === 'demometal-project'
        ? [{ ...ui.first, version: 'v1-corrected' }, ui.second]
        : [ui.first];
    await ui.user.click(ui.button('Vorheriges Ergebnis vergleichen'));
    await ui.user.click(await ui.dialog.findByRole('button', { name: action }));
    expect(
      await ui.dialog.findByText(
        check === 'demometal-project'
          ? 'Original geändert'
          : /Freigabe oder Zugriff/u,
      ),
    ).toBeVisible();
    expect(ui.dialog.queryByText(ui.first.label)).toBeNull();
    expect(ui.evaluate).toHaveBeenCalledTimes(2);
  },
);

it('discards delayed comparison readback after switching the exact original anchor', async () => {
  const deferred = Promise.withResolvers<void>();
  const ui = await compareVariants('np-calloff', {
    waitForOriginals: (request) =>
      request === 3 ? deferred.promise : undefined,
  });
  await ui.user.dblClick(ui.button('Vorheriges Ergebnis vergleichen'));
  await waitFor(() => expect(ui.fetchOriginals).toHaveBeenCalledTimes(3));
  expect(ui.button('Vorheriges Ergebnis vergleichen')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await act(async () => {
    ui.switchAnchor({ mail: { ...anchor.mail, messageId: 'message-new' } });
    deferred.resolve();
  });
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByText(ui.first.label)).toBeNull();
  expect(
    dialog.queryByRole('region', { name: 'Vorherige Auswertung' }),
  ).toBeNull();
  expect(
    dialog.getByRole('button', { name: 'Originale suchen' }),
  ).toBeEnabled();
});

it('discards a delayed old calculation when switching the anchored record in the same workflow', async () => {
  const deferred = Promise.withResolvers<void>();
  const ui = await setup({ evaluationWait: deferred.promise });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await waitFor(() => expect(ui.evaluate).toHaveBeenCalledOnce());
  await act(async () => {
    ui.switchAnchor({ mail: { ...anchor.mail, messageId: 'message-new' } });
    deferred.resolve();
  });
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByText(original.label)).toBeNull();
  expect(dialog.queryByText('Synthetisches Ergebnis')).toBeNull();
  await ui.user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  expect(ui.fetchOriginals).toHaveBeenLastCalledWith({
    ...ui.flow,
    mail: { ...anchor.mail, messageId: 'message-new' },
  });
});

it('keeps the dated follow-up stop and next action visible while reviewing details', async () => {
  const selected = {
    ...original,
    label: 'Synthetische Wiedervorlage',
    source: JSON.stringify(practiceCases['demometal-follow-up'].source),
  };
  const ui = await setup({
    check: 'demometal-follow-up',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  const decision = await ui.dialog.findByRole('heading', {
    name: 'Wiedervorlage gesperrt',
  });
  const stop = ui.dialog.getByText(/Ansprache gesperrt seit/u);
  const next = ui.dialog.getByText(/Sperre einhalten/u);
  const back = ui.button('Zur Originalauswahl');
  await ui.user.click(ui.button('Details und Belege'));
  await ui.dialog.findByRole('button', { name: 'Zur Übersicht' });
  expect(decision).toBeVisible();
  expect(stop).toHaveTextContent('05.06.2025');
  expect(next).toBeVisible();
  expect(
    ui.dialog.queryByRole('button', {
      name: /Antwortansicht|E-Mail senden|Wiedervorlage anlegen/u,
    }),
  ).toBeNull();
  expect(back).toBe(ui.button('Zur Originalauswahl'));
  await ui.user.keyboard('{Escape}');
  expect(ui.button('Details und Belege')).toHaveFocus();
  await ui.user.click(back);
  expect(ui.button('Übernehmen · ' + selected.label)).toHaveFocus();
});

it('shows call-off amounts per position and restores the exact reviewed document and focus', async () => {
  const cutoffDocument = {
    ...calloffInput.documents[0],
    id: 'later-slip',
    received: '2026-05-07T10:00:00Z',
  };
  const selected = {
    ...original,
    kind: 'crm' as const,
    label: 'Synthetischer Abruf',
    source: JSON.stringify({
      ...calloffInput,
      documents: [...calloffInput.documents, cutoffDocument],
    }),
  };
  const ui = await setup({
    check: 'np-calloff',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  const table = within(
    await ui.dialog.findByRole('table', { name: 'Offene Positionen' }),
  );
  expect(ui.dialog.getAllByText('10 t')).toHaveLength(2);
  expect(ui.dialog.getByText('18 t')).toBeVisible();
  expect(table.getByRole('rowheader', { name: '02' })).toBeVisible();
  expect(table.queryByRole('rowheader', { name: '01' })).toBeNull();
  expect(table.getAllByText(/Fällig 06.05.2026/u)).toHaveLength(2);
  const next = ui.dialog.getByText(/Liefer- und Rechnungsrest je Position/u);
  const back = ui.button('Zur Originalauswahl');

  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: /Abgeglichene Positionen/u }),
  );
  expect(next).toBeVisible();
  expect(back).toBe(ui.button('Zur Originalauswahl'));
  const positions = within(
    ui.dialog.getByRole('list', { name: /Abgeglichene Positionen/u }),
  );
  const position02 = within(
    positions.getByText('02', { exact: true }).closest('li')!,
  );
  expect(
    position02.getByText('Geliefert').nextElementSibling,
  ).toHaveTextContent('12 t');
  expect(
    position02.getByText('Offene Menge').nextElementSibling,
  ).toHaveTextContent('10 t');
  expect(
    position02.getByText('Rechnung fällig am').nextElementSibling,
  ).toBeVisible();
  expect(positions.getByText('Storniert').nextElementSibling).toHaveTextContent(
    '16 t',
  );
  expect(positions.queryByText('cancel-3')).toBeNull();
  await ui.user.click(
    positions.getByRole('button', { name: 'Technische Referenzen' }),
  );
  expect(positions.getByText('cancel-3')).toBeVisible();
  await ui.user.click(
    ui.dialog.getByRole('button', { name: /Belege zum Stichtag/u }),
  );
  const documents = within(
    ui.dialog.getByRole('list', { name: /Belege zum Stichtag/u }),
  );
  expect(documents.getByText('Angekündigt · kein Wareneingang')).toBeVisible();
  await ui.user.click(ui.button('Weiter'));
  expect(documents.getByText('Nach dem Stichtag eingegangen')).toBeVisible();
  await ui.user.click(
    ui.dialog.getByRole('button', { name: /Belege je Position/u }),
  );
  const attached = within(
    ui.dialog.getByRole('list', { name: /Belege je Position/u }),
  );
  expect(attached.queryByText('later-slip')).toBeNull();
  const exact = attached.getByRole('button', {
    name: 'Belegauszug öffnen · slip-2 · 1',
  });
  await ui.user.click(exact);
  const excerpt = within(
    await screen.findByRole('dialog', { name: 'Auszug aus dem Originalbeleg' }),
  );
  expect(excerpt.getByText('02 12 t 2026-05-03')).toBeVisible();
  expect(excerpt.queryByText('02 7 t 2026-05-05')).toBeNull();
  await ui.user.click(excerpt.getByRole('button', { name: 'Zur Auswertung' }));
  await waitFor(() => expect(exact).toHaveFocus());
  expect(ui.evaluate).toHaveBeenCalledTimes(1);
});

it('leaves incompatible units open and still brings the reader to the conflicting evidence', async () => {
  const selected = {
    ...original,
    kind: 'document' as const,
    label: 'Abruf mit abweichender Einheit',
    source: JSON.stringify({
      ...calloffInput,
      documents: calloffInput.documents.map((document) =>
        document.id === 'slip-2'
          ? { ...document, original: '02 12000 l 2026-05-03' }
          : document,
      ),
    }),
  };
  const ui = await setup({
    check: 'np-calloff',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: /Abgeglichene Positionen/u }),
  );
  const positions = within(
    ui.dialog.getByRole('list', { name: /Abgeglichene Positionen/u }),
  );
  const position02 = within(
    positions.getByText('02', { exact: true }).closest('li')!,
  );
  expect(
    position02.getByText('Offene Menge').nextElementSibling,
  ).toHaveTextContent('Nicht verifiziert');
  await ui.user.click(
    ui.dialog.getByRole('button', { name: /Belege je Position/u }),
  );
  const attached = within(
    ui.dialog.getByRole('list', { name: /Belege je Position/u }),
  );
  await ui.user.click(
    attached.getByRole('button', { name: 'Belegauszug öffnen · slip-2 · 1' }),
  );
  expect(await screen.findByText('02 12000 l 2026-05-03')).toBeVisible();
});

const visitTask = '115cdf6a-4b6e-4e8d-a06b-f05c5922e0a0';
const visitInput = practiceCases['np-visit-change'].source as {
  confirmed: Record<string, unknown>;
  requested: Record<string, unknown>;
  tour: Record<string, unknown>;
  freeWindows: Record<string, unknown>[];
};
const visitAnchor = { taskId: visitTask, start: '2027-01-12T14:00:00.000Z' };

it('binds only exact timed calendar tasks and leaves date-only deadlines unavailable', () => {
  expect(
    timedVisitAnchor(visitTask, '2027-01-12T15:00:00+01:00', 'Europe/Berlin'),
  ).toEqual(visitAnchor);
  expect(
    timedVisitAnchor(visitTask, '2027-01-12T22:59:59.999Z', 'Europe/Berlin'),
  ).toBeUndefined();
  expect(
    timedVisitAnchor('other-selection', visitAnchor.start, 'Europe/Berlin'),
  ).toBeUndefined();
});

it('compares the wish with the confirmed visit and returns from its exact timed calendar original', async () => {
  const selected = {
    ...original,
    kind: 'calendar' as const,
    calendar: visitAnchor,
    source: JSON.stringify({
      ...visitInput,
      confirmed: { ...visitInput.confirmed, id: visitTask },
      requested: { ...visitInput.requested, id: visitTask },
      freeWindows: [
        {
          start: { day: '2027-01-12', time: '14:30', zone: 'Europe/Berlin' },
          end: { day: '2027-01-12', time: '16:00', zone: 'Europe/Berlin' },
          location: 'B',
          reference: 'free-time-14',
        },
      ],
    }),
  };
  const ui = await setup({
    check: 'np-visit-change',
    options: [selected],
    domainResult: true,
    activeAnchor: { calendar: visitAnchor },
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(
    await ui.dialog.findByText('Fehlende Minuten für die Anfahrt'),
  ).toBeVisible();
  expect(
    ui.dialog.getByText('Fehlende Minuten für die Anfahrt').nextElementSibling,
  ).toHaveTextContent('25');
  const times = within(
    ui.dialog.getByRole('list', { name: /Termine im Vergleich/u }),
  );
  expect(
    times.getByText('Bestätigter Termin').nextElementSibling,
  ).toHaveTextContent('15:00');
  expect(
    times.getByText('Gewünschter Termin').nextElementSibling,
  ).toHaveTextContent('14:15');
  expect(ui.dialog.getByText('Tourende').nextElementSibling).toHaveTextContent(
    '17:00',
  );
  const alternatives = within(
    ui.dialog.getByRole('list', { name: /Belegte alternative Startzeiten/u }),
  );
  expect(alternatives.getByText('free-time-14')).toBeVisible();
  const native = ui.button('Kalendertermin öffnen');
  await ui.user.click(native);
  const originalDialog = within(
    await screen.findByRole('dialog', { name: 'Bestätigter Kalendereintrag' }),
  );
  expect(
    originalDialog.getByRole('heading', { name: /12. Januar 2027.*15:00/u }),
  ).toBeVisible();
  expect(originalDialog.getByText('Aufgaben-ID · ' + visitTask)).toBeVisible();
  expect(
    originalDialog.queryByRole('button', {
      name: /Umbuchen|Speichern|Einladen/u,
    }),
  ).toBeNull();
  await ui.user.click(
    originalDialog.getByRole('button', { name: 'Zur Auswertung' }),
  );
  await waitFor(() => expect(native).toHaveFocus());
  expect(ui.evaluate).toHaveBeenCalledExactlyOnceWith({
    ...ui.flow,
    calendar: visitAnchor,
    original: original.token,
  });
});

it('keeps a visit open with an explicit missing travel leg and skips unrelated calendar originals', async () => {
  const selected = {
    ...original,
    kind: 'calendar' as const,
    calendar: visitAnchor,
    source: JSON.stringify({ ...visitInput, travel: [] }),
  };
  const ui = await setup({
    check: 'np-visit-change',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  expect(
    ui.dialog.queryByRole('button', { name: 'Kalendertermin öffnen' }),
  ).toBeNull();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  const legs = within(
    await ui.dialog.findByRole('list', { name: /Fahrzeiten ohne Beleg/u }),
  );
  expect(legs.getByText('A')).toBeVisible();
  expect(legs.getByText('B')).toBeVisible();
  expect(ui.dialog.queryByText('Fehlende Minuten für die Anfahrt')).toBeNull();
});

it('shows a time conflict on the final leg through the evidenced end of the tour', async () => {
  const ui = await setup({
    check: 'np-visit-change',
    options: [
      {
        ...original,
        kind: 'calendar',
        source: JSON.stringify({
          ...visitInput,
          following: [
            {
              id: 'later-visit',
              location: 'B',
              start: {
                day: '2027-01-12',
                time: '16:15',
                zone: 'Europe/Berlin',
              },
              durationMinutes: 30,
              bufferMinutes: 0,
              reference: 'later-booking',
            },
          ],
          tour: { ...visitInput.tour, location: 'Tourziel' },
          travel: [
            { from: 'A', to: 'B', minutes: 40, reference: 'travel-A-B' },
            {
              from: 'B',
              to: 'Tourziel',
              minutes: 30,
              reference: 'travel-B-end',
            },
          ],
        }),
      },
    ],
    domainResult: true,
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  const following = within(
    await ui.dialog.findByRole('list', { name: /Folgetermine der Tour/u }),
  );
  expect(following.getByText('later-booking')).toBeVisible();
  const conflict = within(
    ui.dialog.getByRole('list', { name: /Konflikte auf weiteren Etappen/u }),
  );
  expect(conflict.getByText('Tourende')).toBeVisible();
  expect(conflict.getByText('15')).toBeVisible();
  expect(
    ui.dialog.queryByRole('list', { name: /Belegte alternative Startzeiten/u }),
  ).toBeNull();
});

function batchCertificate(
  version: string,
  batch: string,
  location: string,
  documentId = 'Z4',
) {
  return {
    id: documentId,
    version,
    reference: 'file:' + documentId + ':' + version,
    rows: [
      {
        position: 2,
        article: 'A9',
        batch,
        location,
        reference: 'row:' + documentId + ':' + version,
      },
    ],
  };
}

const requestedBatch = { position: 2, article: 'A9', batch: 'C3' };
const certificateV1 = batchCertificate('v1', 'C3', 'Seite 1, Zeile 4');
const certificateV2 = batchCertificate('v2', 'C3', 'Seite 2, Zeile 6');
const otherBatch = batchCertificate('v1', 'C30', 'Seite 3, Zeile 8', 'Z5');

it('opens the exact C3 certificate row, without offering the C30 row', async () => {
  const ui = await setup({
    check: 'np-batch',
    domainResult: true,
    options: [
      {
        ...original,
        kind: 'document',
        source: JSON.stringify({
          ...requestedBatch,
          documents: [certificateV1, otherBatch],
        }),
      },
    ],
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  const matches = within(
    await ui.dialog.findByRole('list', { name: /Gefundene Belegstellen/u }),
  );
  const control = matches.getByRole('button', {
    name: 'Fundstelle ansehen · Z4 · v1 · Seite 1, Zeile 4',
  });
  expect(matches.queryByRole('button', { name: /Z5/u })).toBeNull();
  await ui.user.click(control);
  const excerpt = within(
    await screen.findByRole('dialog', {
      name: 'Auszug aus der Zeugnisfassung',
    }),
  );
  expect(excerpt.getByText('Charge').nextElementSibling).toHaveTextContent(
    'C3',
  );
  expect(excerpt.queryByText(/C30/u)).toBeNull();
  expect(excerpt.queryByRole('link')).toBeNull();
  await ui.user.click(excerpt.getByRole('button', { name: 'Zur Auswertung' }));
  await waitFor(() => expect(control).toHaveFocus());
});

it('allows viewing each matching edition and leaves the applicable edition unconfirmed', async () => {
  const ui = await setup({
    check: 'np-batch',
    domainResult: true,
    options: [
      {
        ...original,
        kind: 'document',
        source: JSON.stringify({
          ...requestedBatch,
          documents: [certificateV1, certificateV2],
        }),
      },
    ],
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  const matches = within(
    await ui.dialog.findByRole('list', { name: /Gefundene Belegstellen/u }),
  );
  const first = matches.getByRole('button', {
    name: 'Fundstelle ansehen · Z4 · v1 · Seite 1, Zeile 4',
  });
  const second = matches.getByRole('button', {
    name: 'Fundstelle ansehen · Z4 · v2 · Seite 2, Zeile 6',
  });
  await ui.user.click(first);
  let detail = within(
    await screen.findByRole('dialog', {
      name: 'Auszug aus der Zeugnisfassung',
    }),
  );
  expect(
    detail.getByRole('heading', { name: 'Z4 · v1 · Seite 1, Zeile 4' }),
  ).toBeVisible();
  await ui.user.click(detail.getByRole('button', { name: 'Zur Auswertung' }));
  await waitFor(() => expect(first).toHaveFocus());
  await ui.user.click(second);
  detail = within(
    await screen.findByRole('dialog', {
      name: 'Auszug aus der Zeugnisfassung',
    }),
  );
  expect(
    detail.getByRole('heading', { name: 'Z4 · v2 · Seite 2, Zeile 6' }),
  ).toBeVisible();
  await ui.user.click(detail.getByRole('button', { name: 'Zur Auswertung' }));
  await waitFor(() => expect(second).toHaveFocus());
  expect(
    ui.dialog.getByText(/Anhand eines bestätigten Belegs die Fassung klären/u),
  ).toBeVisible();
  expect(ui.evaluate).toHaveBeenCalledTimes(1);
});

it('explains a missing C3 certificate when only the C30 edition is available', async () => {
  const ui = await setup({
    check: 'np-batch',
    domainResult: true,
    options: [
      {
        ...original,
        kind: 'document',
        source: JSON.stringify({ ...requestedBatch, documents: [otherBatch] }),
      },
    ],
  });
  await ui.search();
  await ui.choose();
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(
    await ui.dialog.findByText('Passender Chargenbeleg fehlt'),
  ).toBeVisible();
  expect(
    ui.dialog.queryByRole('button', { name: /Fundstelle ansehen|freigeben/u }),
  ).toBeNull();
});

it('refuses a reference that points to another row or earlier certificate edition', () => {
  const lookup = evidenceDocumentReader(
    JSON.stringify({ documents: [certificateV1, certificateV2] }),
    'de-DE',
  );
  expect(
    lookup?.({
      id: 'Z4',
      version: 'v1',
      row: {
        ...requestedBatch,
        location: 'Seite 2, Zeile 6',
        documentReference: certificateV1.reference,
        rowReference: certificateV2.rows[0].reference,
      },
    }),
  ).toBeUndefined();
});

function priceOriginal(values = priceInput) {
  return {
    ...original,
    kind: 'document' as const,
    label: 'Synthetische Konditionsbelege',
    source: JSON.stringify(values),
  };
}

it('keeps prices and validity in the internal view and returns from a separate reply view', async () => {
  const selected = priceOriginal();
  const ui = await setup({
    check: 'np-antwort',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  expect(await ui.dialog.findByText('Nur intern')).toBeVisible();
  expect(ui.dialog.queryByText('Gültig bis')).toBeNull();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  expect(await ui.dialog.findByText('Exakter Einzelpreis')).toBeVisible();
  expect(ui.dialog.getByText('Nur intern')).toBeVisible();
  expect(
    ui.dialog.getByText('Exakter Einzelpreis').nextElementSibling,
  ).toHaveTextContent('438,50 € / t');
  const offers = within(
    ui.dialog.getByRole('list', { name: /Interne Angebote im Vergleich/u }),
  );
  const a = within(offers.getByText('a1', { exact: true }).closest('li')!);
  expect(a.getByText('Gültig bis')).toBeVisible();
  expect(a.getByText('Interne Auswahl')).toBeVisible();
  const b = within(offers.getByText('b1', { exact: true }).closest('li')!);
  expect(b.getByText('Bedingungen offen')).toBeVisible();
  await ui.user.click(ui.button('Antwortansicht öffnen'));
  expect(
    await ui.dialog.findByRole('heading', { name: 'Antwortansicht' }),
  ).toBeVisible();
  expect(
    ui.dialog.getByText(
      'Welche Kundenkondition ist für die Antwort freigegeben?',
    ),
  ).toBeVisible();
  expect(
    ui.dialog.queryByText(/438,50|432,25|4322,50|Netto|a1|b1/u),
  ).toBeNull();
  expect(
    ui.dialog.getByText(
      'Ein Entwurf benötigt einen freigegebenen Beleg zur Kundenkondition.',
    ),
  ).toBeVisible();
  expect(ui.dialog.queryByText(selected.label)).toBeNull();
  expect(ui.dialog.queryByText(priceInput.orderId)).toBeNull();
  expect(
    ui.dialog.queryByRole('list', { name: /Interne Angebote/u }),
  ).toBeNull();
  expect(
    ui.dialog.queryByRole('button', { name: /Senden|Entwurf/u }),
  ).toBeNull();
  await ui.user.click(ui.button('Zur internen Prüfung'));
  await waitFor(() => expect(ui.button('Antwortansicht öffnen')).toHaveFocus());
  expect(ui.button('Zur Übersicht')).toHaveAttribute('aria-expanded', 'true');
  expect(
    ui.dialog.getByRole('list', { name: /Interne Angebote im Vergleich/u }),
  ).toBeVisible();
  expect(ui.dialog.getByText('Exakter Einzelpreis')).toBeVisible();
  expect(ui.evaluate).toHaveBeenCalledTimes(1);
});

it('cannot enter the reply view if the price original was withdrawn after calculation', async () => {
  const selected = priceOriginal();
  const ui = await setup({
    check: 'np-antwort',
    options: [selected],
    domainResult: true,
    freshOptions: [],
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Antwortansicht öffnen' }),
  );
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(
    ui.dialog.queryByRole('heading', { name: 'Antwortansicht' }),
  ).toBeNull();
  expect(ui.dialog.queryByText(/438,50|432,25|4322,50/u)).toBeNull();
  expect(ui.dialog.queryByText(selected.label)).toBeNull();
  expect(ui.evaluate).toHaveBeenCalledTimes(1);
});

it('does not restore internal prices when price access is lost in the reply view', async () => {
  const selected = priceOriginal();
  const ui = await setup({
    check: 'np-antwort',
    options: [selected],
    domainResult: true,
    freshOptions: (request) => (request === 2 ? [selected] : []),
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Antwortansicht öffnen' }),
  );
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Zur internen Prüfung' }),
  );
  expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
  expect(ui.dialog.queryByText(/438,50|432,25|4322,50/u)).toBeNull();
});

it('shows expiry and missing terms without making an internal selection', async () => {
  const selected = priceOriginal({ ...priceInput, at: '2026-04-30T12:00:00Z' });
  const ui = await setup({
    check: 'np-antwort',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  await ui.calculate();
  await ui.user.click(
    await ui.dialog.findByRole('button', { name: 'Details und Belege' }),
  );
  const offers = within(
    await ui.dialog.findByRole('list', {
      name: /Interne Angebote im Vergleich/u,
    }),
  );
  expect(offers.getByText('Am Stichtag ungültig')).toBeVisible();
  expect(ui.dialog.getByText('Nur intern')).toBeVisible();
  expect(offers.getByText('Bedingungen offen')).toBeVisible();
  expect(ui.dialog.queryByText('Exakter Einzelpreis')).toBeNull();
  expect(
    ui.dialog.queryByRole('button', { name: 'Antwortansicht öffnen' }),
  ).toBeNull();
});

it('withholds prices from a different order and blocks their evaluation as an original', async () => {
  const differentOrder = {
    ...priceInput.offers[0],
    id: 'foreign-offer',
    offer: {
      ...priceInput.offers[0].offer,
      orderId: 'other-order',
      price: '98765.43',
    },
  };
  const selected = priceOriginal({
    ...priceInput,
    offers: [...priceInput.offers, differentOrder],
  });
  const ui = await setup({
    check: 'np-antwort',
    options: [selected],
    domainResult: true,
  });
  await ui.search();
  await ui.choose(selected.label);
  await ui.preview();
  expect(ui.dialog.getByRole('alert')).toHaveTextContent(/anderen Auftrag/u);
  expect(ui.dialog.queryByText(/98765|foreign-offer|other-order/u)).toBeNull();
  expect(
    ui.dialog.queryByRole('button', { name: 'Jetzt auswerten' }),
  ).toBeNull();
  expect(ui.evaluate).not.toHaveBeenCalled();
});

it('preserves the manual draft and focuses a retryable original discovery error', async () => {
  const ui = await setup({ failDiscovery: true });
  await ui.openManual();
  await ui.user.click(ui.button('JSON einfügen'));
  const input = ui.dialog.getByRole('textbox', { name: 'JSON einfügen' });
  fireEvent.change(input, { target: { value: manual } });
  await ui.search();
  const issue = await ui.dialog.findByRole('alert');
  expect(issue).toHaveTextContent(/Originale sind gerade nicht erreichbar/u);
  expect(issue).toHaveFocus();
  expect(input).toHaveValue(manual);
  expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await ui.user.click(ui.button('Originale erneut suchen'));
  expect(
    await ui.dialog.findByRole('button', {
      name: 'Übernehmen · ' + original.label,
    }),
  ).toBeVisible();
  expect(ui.dialog.queryByRole('alert')).toBeNull();
});

it('closes long technical details with Escape without interrupting the workflow', async () => {
  const selected = {
    ...original,
    refs: ['long-' + 'r'.repeat(220)],
  };
  const ui = await setup({ options: [selected] });
  await ui.search();
  await ui.choose();
  await ui.preview();
  const details = ui.button('Fassung und Fundstellen');
  await ui.user.click(details);
  expect(ui.dialog.getByText(selected.refs[0])).toBeVisible();
  await ui.user.keyboard('{Escape}');
  expect(details).toHaveAttribute('aria-expanded', 'false');
  expect(details).toHaveFocus();
  expect(ui.dialog.queryByText(selected.refs[0])).toBeNull();
  expect(ui.button('Jetzt auswerten')).toBeEnabled();
});

it.each(Object.keys(checkBindings) as CheckId[])(
  'returns to the same scoped original and keyboard focus for %s',
  async (check) => {
    const chosen = {
      ...original,
      source: JSON.stringify(practiceCases[check].source),
    };
    const decoy = { ...other, source: chosen.source };
    const ui = await setup({ check, options: [decoy, chosen] });
    await ui.search();
    await ui.choose();
    await ui.preview();
    await ui.user.click(ui.button('Zur Originalauswahl'));
    const control = ui.button('Übernehmen · ' + chosen.label);
    expect(control).toHaveFocus();
    expect(control).toHaveAttribute('aria-pressed', 'true');
    expect(ui.button('Übernehmen · ' + decoy.label)).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(ui.fetchOriginals).toHaveBeenCalledTimes(2);
    expect(ui.evaluate).not.toHaveBeenCalled();
  },
);

it.each(['Zur Originalauswahl', 'Details und Belege'])(
  'rechecks the original before opening %s after the result',
  async (action) => {
    const ui = await setup({ freshOptions: [other] });
    await ui.search();
    await ui.choose();
    await ui.preview();
    await ui.calculate();
    await ui.user.click(await ui.dialog.findByRole('button', { name: action }));
    expect(await ui.dialog.findByText(/Freigabe oder Zugriff/u)).toBeVisible();
    expect(ui.dialog.queryByText(original.label)).toBeNull();
    expect(ui.dialog.queryByText('Synthetisches Ergebnis')).toBeNull();
    expect(ui.dialog.queryByText(other.label)).toBeNull();
  },
);
