import { chooseTransferValue } from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import { SavedWorkspace } from '../../client/pages/settings/office-saved-workspace.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { officeBlueprints } from '../../client/pages/settings/office-blueprints.js';

it('filters by kind, area and source, previews the brief and opens the exact template', async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const old = fresh('workflow');
  old.active = true;
  old.definition.isTemplate = true;
  old.definition.moduleKey = 'acquisition';
  old.definition.profileName = 'Alter Profilname';
  old.revision = 1;
  old.definition.name = 'Aktive Prüfung';
  const latest = {
    ...old,
    active: false,
    revision: 2,
    definition: { ...old.definition, name: 'Neue Prüfung' },
  };
  const draft = {
    ...latest,
    flowId: 'draft',
    definition: { ...latest.definition, isTemplate: false, name: 'Nur Entwurf' },
  };
  const foreign = {
    ...old,
    flowId: 'foreign',
    definition: {
      ...old.definition,
      profileId: 'other',
      name: 'Fremder Prüflauf',
    },
  };
  const templates = officeBlueprints.filter((b) => b.kind === 'workflow');
  await renderWithApp(
    <SavedWorkspace
      kind='workflow'
      history={[latest, foreign, draft, old]}
      profileName='DEMOMETAL'
      profileId={old.definition.profileId}
      profile={<span>Profil</span>}
      labels={{ workflow: 'Workflow', automation: 'Automation', chat: 'Chat' }}
      choose={vi.fn()}
      start={onSelect}
      edit={vi.fn()}
      refresh={vi.fn()}
      close={vi.fn()}
      notice=''
      openHistory={vi.fn()}
    />,
    {
      locale: 'de-DE',
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: { user: { id: 'sample' } } }),
        } as never);
      },
    },
  );
  const statuses = within(screen.getByRole('group', { name: 'Statusfilter' }));
  expect(screen.queryByText('Fremder Prüflauf')).toBeNull();
  expect(screen.getAllByRole('article')).toHaveLength(templates.length + 2);
  await user.click(statuses.getByRole('button', { name: /Im Test aktiv.*1/ }));
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByText('Neue Prüfung')).toBeVisible();
  expect(screen.getByText('DEMOMETAL')).toBeVisible();
  expect(screen.queryByText('Alter Profilname')).toBeNull();
  expect(screen.getByText('Kaltakquise')).toBeVisible();
  expect(screen.getByText('Testfassung · V1 · Aktive Prüfung')).toBeVisible();
  await user.click(
    statuses.getByRole('button', {
      name: /Inaktiv.*1/,
    }),
  );
  expect(screen.getByText('Nur Entwurf')).toBeVisible();
  expect(screen.queryByText('Neue Prüfung')).toBeNull();
  expect(screen.getAllByRole('article')).toHaveLength(1);
  await user.click(
    statuses.getByRole('button', {
      name: new RegExp('Vorlagen.*' + (templates.length + 1)),
    }),
  );
  expect(screen.getAllByRole('article')).toHaveLength(templates.length + 1);
  expect(screen.getByText('Neue Prüfung')).toBeVisible();
  expect(screen.queryByText('Nur Entwurf')).toBeNull();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Anwendungsbereich' }),
    'Demopoly',
  );
  expect(screen.queryByText('Erstgespräch vorbereiten')).toBeNull();
  const input = screen.getByRole('textbox', { name: 'Abläufe durchsuchen' });
  await user.type(input, 'Teilmengen');
  const template = officeBlueprints.find((b) => b.id === 'np-quantity')!;
  const card = screen.getByRole('article');
  expect(
    within(card).getByRole('heading', { name: 'Vorlage · ' + template.title }),
  ).toBeVisible();
  expect(within(card).queryByText(template.source)).not.toBeVisible();
  await user.click(
    within(card).getByRole('button', { name: /Auftrag ansehen/ }),
  );
  expect(within(card).getByText(template.source)).toBeVisible();
  await user.click(
    within(card).getByRole('button', { name: 'Mit Agent gestalten' }),
  );
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('workflow', template);
  await user.type(input, 'xyz');
  expect(screen.getByText('Keine passenden Einträge.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
  expect(screen.getAllByRole('article')).toHaveLength(templates.length + 2);
});

it('keeps same-name copies independent from their template and the other profile', async () => {
  const { duplicateFlow, savedFlows } = await import('../../client/pages/settings/office-saved.js');
  const template = fresh('chat');
  template.definition.name = 'Recherche';
  template.definition.isTemplate = true;
  template.definition.profileId = 'demometal';
  template.definition.moduleKey = 'acquisition';
  const definition = duplicateFlow(template.definition, () => 'copy-step', '');
  const active = { ...template, definition, flowId: 'live-copy', active: true };
  const foreign = { ...active, definition: { ...definition, profileId: 'demopoly' } };
  const rows = savedFlows([template, active, foreign], 'demometal', 'chat');
  expect(rows).toHaveLength(2);
  expect(rows[0].latest.definition.isTemplate).toBe(true);
  expect(rows[0].active).toBeUndefined();
  expect(rows[1].active).toBe(active);
  expect(definition.isTemplate).toBeUndefined();
  expect(definition.name).toBe(template.definition.name);
  expect(definition.moduleKey).toBe('acquisition');
});
