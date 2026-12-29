import deDE from '../../client/locales/de-DE.js';
import { auditContract } from '../../server/providers/crm/office-auditor-contract.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficeState } from '../../client/pages/settings/office-state.js';
import { fresh } from '../../client/pages/settings/office-draft.js';

it.each([
  'current',
  'missing',
  'stale',
  'empty',
  'duplicate',
  'failedCase',
  'obsolete',
  'unknownScope',
  'unverifiedKnowledge',
  'unsafeTool',
  'unsafeAutomation',
  'optionalCases',
] as const)(
  'shows the scope of a %s audit before a separate manual decision',
  async (mode) => {
    const version = fresh('automation');
    version.revision = 2;
    version.sequence = 3;
    const calls: string[] = [];
    const user = userEvent.setup();
    await renderWithApp(<OfficeState version={version} refresh={vi.fn()} />, {
      locale: 'de-DE',
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: { user: { id: 'user' } } }),
        } as never);
      },
      fetch: answerApi((req) => {
        calls.push(req.path);
        return {
          data: {
            ...(req.json as object),
            revision: mode === 'stale' ? 1 : 2,
            proofId: 'a82a56d1-92ed-45ae-8a64-28dff26e3d11',
            passed: true,
            cases:
              mode === 'empty'
                ? []
                : auditContract.cases.map((id, index) => ({
                    id: mode === 'duplicate' ? auditContract.cases[0] : id,
                    passed:
                      (mode === 'unverifiedKnowledge' && id === 'knowledge') ||
                      (mode === 'optionalCases' &&
                        (id === 'missingReply' || id === 'excludedSource'))
                        ? null
                        : mode !== 'failedCase' || index !== 0,
                  })),
            suite:
              mode === 'obsolete'
                ? auditContract.version - 1
                : auditContract.version,
            ...(mode !== 'missing' && {
              coverage: {
                scope: mode === 'unknownScope' ? 'other' : 'personalProfile',
                liveModel: 'notChecked',
                modelBinding: 'simulationBinding',
                namedAgent: false,
                automationIsolation: mode === 'unsafeAutomation' ? false : true,
                toolReplyRejected: mode === 'unsafeTool' ? false : null,
              },
            }),
          },
        };
      }),
    });
    await user.click(await screen.findByText('Für Test aktivieren'));
    const confirm = () =>
      screen.getByRole('button', {
        name: 'Aktivierung bestätigen',
      }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    await user.click(screen.getByText('Gespeicherte Fassung prüfen'));
    if (mode === 'current' || mode === 'optionalCases') {
      await screen.findByText('Prüfbereich · Persönliches Profil');
      await screen.findByText(/Modellzuordnung für die Simulation geprüft/);
      expect(confirm().disabled).toBe(false);
    } else {
      await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
      expect(confirm().disabled).toBe(true);
    }
    expect(calls).toEqual(['systemSettings/officeFlows/checkRevision']);
  },
);

it('resumes an uncertain activation with the same proof and operation key after remount', async () => {
  const user = userEvent.setup();
  const version = fresh('automation');
  version.sequence = 3;
  version.revision = 2;
  const refresh = vi.fn(async () => {});
  const calls: { key: string | null; body: unknown }[] = [];
  const proofId = '3daa9747-ba6d-4c26-be2f-275758e0cc11';
  const transport = answerApi((req) => {
    if (req.path.endsWith('/checkRevision'))
      return {
        data: {
          ...(req.json as object),
          proofId,
          passed: true,
          suite: auditContract.version,
          coverage: {
            scope: 'personalProfile',
            liveModel: 'notChecked',
            modelBinding: 'notRequired',
            namedAgent: false,
            automationIsolation: true,
            toolReplyRejected: null,
          },
          cases: auditContract.cases.map((id) => ({ id, passed: true })),
        },
      };
    if (req.path.endsWith('/state'))
      return calls.length === 1
        ? new Response(null, { status: 503 })
        : { data: { state: 'active', sequence: 4, revision: 2 } };
    return new Response(null, { status: 404 });
  });
  const mount = () =>
    renderWithApp(<OfficeState version={version} refresh={refresh} />, {
      application: { namespace: 'crm', resources: deDE },
      locale: 'de-DE',
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: { user: { id: 'retry-owner' } } }),
        } as never);
      },
      fetch: async (request) => {
        if (new URL(request.url).pathname.endsWith('/state'))
          calls.push({
            key: request.headers.get('Idempotency-Key'),
            body: await request.clone().json(),
          });
        return transport(request);
      },
    });
  const first = await mount();
  await user.click(await screen.findByText('Für Test aktivieren'));
  await user.click(await screen.findByText('Gespeicherte Fassung prüfen'));
  await screen.findByText('Prüfung bestanden');
  await user.click(screen.getByText('Aktivierung bestätigen'));
  await screen.findByRole('alert');
  expect(refresh).not.toHaveBeenCalled();
  expect(calls[0].key).toBeTruthy();
  expect(calls[0].body).toMatchObject({
    proofId,
    state: 'active',
    sequence: 3,
  });
  first.unmount();
  await mount();
  await user.click(await screen.findByText('Für Test aktivieren'));
  expect(calls).toHaveLength(1);
  const confirm = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Aktivierung bestätigen',
  });
  expect(confirm.disabled).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(calls).toEqual([calls[0], calls[0]]);
});
