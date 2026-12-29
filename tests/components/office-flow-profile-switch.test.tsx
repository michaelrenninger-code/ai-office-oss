import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Button } from '#components/ui/button';
import { expect, it, vi } from 'vitest';
import {
  fresh,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import deDE from '../../client/locales/de-DE.js';

async function editor(subject?: string, differentProfile = false) {
  const returnToSubject = vi.fn();
  const first = fresh('automation');
  first.definition.name = 'Erster Entwurf';
  first.definition.profileName = 'Prüfmandat A';
  first.definition.instructions = 'Nur A prüfen';
  const profileSelection = vi.fn();
  const profileReads: string[] = [];
  const calls: {
    flowId: string;
    expectedRevision: number;
    definition: Version['definition'];
  }[] = [];
  const fetch = answerApi((request) => {
    if (request.path.endsWith('/officeFlows')) {
      if (request.method === 'POST') {
        const draft = request.json as (typeof calls)[number];
        calls.push(draft);
        if (calls.length === 1) return new Response(null, { status: 409 });
        return { data: { ...draft, revision: 1 } };
      }
      return { data: [] };
    }
    if (request.path.endsWith('/officeProfile')) {
      const profileId = request.query?.profileId;
      if (typeof profileId !== 'string') throw Error('Missing profile ID');
      profileReads.push(profileId);
      return {
        data: {
          profileId,
          revision: 1,
          model: { tables: [], receipts: [] },
          permitted: [],
        },
      };
    }
    if (request.path.endsWith('/officeTables')) return { data: [] };
    if (request.path.endsWith('/preferences')) return { data: {} };
    return new Response(null, { status: 404 });
  });
  const session = { data: { user: { id: 'synthetic-person' } } };
  await renderWithApp(
    <OfficeFlows
      workspace={!!subject}
      subject={subject}
      returnToSubject={returnToSubject}
      initial={first}
      profileId={differentProfile ? 'other' : first.definition.profileId}
      profileName={first.definition.profileName}
      profile={(guard) => (
        <Button type='button' onClick={() => guard(profileSelection)}>
          Fachprofil wechseln
        </Button>
      )}
      tools={<></>}
      brand={<></>}
      modules={<></>}
      close={vi.fn()}
      openHistory={vi.fn()}
    />,
    {
      locale: 'de-DE',
      application: { namespace: 'crm', resources: deDE },
      fetch,
      services: (app) =>
        app.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        }),
    },
  );
  return { first, calls, profileSelection, profileReads, returnToSubject };
}

it('T01 keeps a revision-zero draft in its original profile when cancelling or saving before a profile switch', async () => {
  const { first, calls, profileSelection, profileReads } = await editor();
  await screen.findByDisplayValue('Erster Entwurf');
  const name = document.querySelector<HTMLInputElement>('#flow-name')!;
  fireEvent.change(name, { target: { value: 'Erster Entwurf behalten' } });

  fireEvent.click(screen.getByRole('button', { name: 'Fachprofil wechseln' }));
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Abbrechen',
    }),
  );
  expect(profileSelection).not.toHaveBeenCalled();

  const switchToSecond = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Neues Profil' }));
  switchToSecond();
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Abbrechen',
    }),
  );
  expect(name.value).toBe('Erster Entwurf behalten');
  expect(screen.getByDisplayValue('Prüfmandat A')).toBeTruthy();
  expect(calls).toEqual([]);

  switchToSecond();
  const save = async () =>
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Entwurf speichern',
      }),
    );
  await save();
  expect(
    await screen.findByText(
      'Speichern fehlgeschlagen. Deine Änderungen sind noch da.',
    ),
  ).toBeTruthy();
  expect(screen.getByDisplayValue('Prüfmandat A')).toBeTruthy();
  expect(name.value).toBe('Erster Entwurf behalten');
  expect(new Set(profileReads)).toEqual(new Set([first.definition.profileId]));

  await save();
  await waitFor(() => expect(new Set(profileReads).size).toBe(2));
  const original = {
    flowId: first.flowId,
    expectedRevision: 0,
    definition: { ...first.definition, name: 'Erster Entwurf behalten' },
  };
  expect(calls).toEqual([original, original]);
  expect(document.querySelector<HTMLInputElement>('#flow-name')?.value).toBe(
    '',
  );
}, 90_000);

it.each([
  ['companies', 'Firmen'],
  ['contacts', 'Kontakten'],
])(
  'T10 guards return to %s for a prefilled unsaved draft',
  async (subject, label) => {
    const { calls, returnToSubject, first } = await editor(subject);
    const back = await screen.findByRole('button', {
      name: 'Zurück zu ' + label,
    });
    const act = async (name: string) => {
      fireEvent.click(back);
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name,
        }),
      );
    };
    await act('Abbrechen');
    expect(returnToSubject).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    if (subject === 'contacts') {
      await act('Verwerfen');
      expect(calls).toEqual([]);
    } else {
      await act('Entwurf speichern');
      await screen.findByText(
        'Speichern fehlgeschlagen. Deine Änderungen sind noch da.',
      );
      expect(returnToSubject).not.toHaveBeenCalled();
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Entwurf speichern',
        }),
      );
      await waitFor(() => expect(returnToSubject).toHaveBeenCalledTimes(1));
      expect(calls).toHaveLength(2);
      expect(calls[0].definition).toEqual(first.definition);
      expect(calls[1]).toEqual(calls[0]);
    }
    expect(returnToSubject).toHaveBeenCalledExactlyOnceWith('/' + subject);
  },
);
it.each([
  ['companies/42', false],
  ['//external.invalid', false],
  ['contacts', true],
] as const)(
  'T10 hides unknown or mismatched origins %s',
  async (subject, mismatch) => {
    await editor(subject, mismatch);
    await screen.findByRole('button', { name: 'Schließen' });
    expect(
      screen.queryByRole('button', { name: /Zurück zu (Firmen|Kontakten)/ }),
    ).toBeNull();
  },
);
