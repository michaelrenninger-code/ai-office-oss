import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficeAgentBuilder } from '../../client/pages/settings/office-b-agent-builder.js';
import type { Field } from '../../client/pages/settings/office-agent-answers.js';

const common = {
  access: 'edit' as const,
  defaultValue: null,
  dependsOn: [],
  purpose: 'A fixture capability',
  required: true,
};
const fields: Field[] = [
  { ...common, id: 'task', field: 'Aufgabe', kind: 'text', limit: 500 },
  {
    ...common,
    id: 'model',
    field: 'Modell',
    kind: 'select',
    currentValue: 'fast-id',
    options: [
      { id: 'fast-id', label: 'Schnell' },
      { id: 'analysis-id', label: 'Vertieft' },
      { id: 'future-model-id', label: 'Neue Katalogoption' },
    ],
  },
  {
    ...common,
    access: 'reduce',
    id: 'tools',
    field: 'Werkzeuge',
    kind: 'multiple',
    currentValue: ['pdf'],
    options: [{ id: 'pdf', label: 'PDF' }],
    required: false,
  },
  {
    ...common,
    access: 'reduce',
    id: 'actions',
    field: 'Aktionen',
    kind: 'multiple',
    currentValue: ['read'],
    options: [{ id: 'read', label: 'Lesen' }],
    required: false,
  },
  {
    ...common,
    access: 'reduce',
    id: 'knowledge',
    field: 'Wissen',
    kind: 'select',
    currentValue: 'profile',
    options: [
      { id: 'none', label: 'Kein Zugriff' },
      { id: 'profile', label: 'Profilwissen' },
    ],
    dependsOn: ['tools', 'actions'],
    required: false,
  },
];
const build = (change = vi.fn()) => (
  <OfficeAgentBuilder
    fields={fields}
    value={{ Aufgabe: 'Positionen prüfen' }}
    answers={{}}
    change={change}
    editManual={vi.fn()}
    busy={false}
  />
);

it('offers the complete authorized catalog before free text and checks linked access before transferring staged values', async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(build(change));
  await user.click(screen.getByRole('button', { name: 'Guided selection' }));
  const dialog = () => within(screen.getByRole('dialog'));
  const advance = async () =>
    user.click(dialog().getByRole('button', { name: 'Continue' }));
  expect(dialog().getByRole('heading', { name: 'Modell' })).toBeVisible();
  expect(dialog().queryByRole('textbox')).toBeNull();
  expect(dialog().getAllByRole('radio')).toHaveLength(3);
  await user.click(dialog().getByRole('radio', { name: 'Neue Katalogoption' }));
  await advance();
  await user.click(dialog().getByRole('checkbox', { name: 'PDF' }));
  await advance();
  expect(dialog().getByRole('checkbox', { name: 'Lesen' })).toBeChecked();
  await advance();
  expect(dialog().getByRole('radio', { name: 'Profilwissen' })).toBeChecked();
  await advance();
  const task = dialog().getByRole('textbox', { name: 'Aufgabe' });
  await user.clear(task);
  await user.type(task, 'Positionen abgleichen');
  await advance();

  expect(dialog().getByRole('alert')).toHaveTextContent(
    'Profile knowledge requires the PDF tool and read access.',
  );
  expect(
    dialog().getByRole('button', { name: 'Add choices to proposal' }),
  ).toBeDisabled();
  expect(change).not.toHaveBeenCalled();

  await user.click(dialog().getByRole('button', { name: 'Wissen' }));
  await user.click(dialog().getByRole('radio', { name: 'Kein Zugriff' }));
  await advance();
  expect(dialog().getByRole('textbox', { name: 'Aufgabe' })).toHaveValue(
    'Positionen abgleichen',
  );
  await advance();
  expect(dialog().queryByRole('alert')).toBeNull();
  await user.click(
    dialog().getByRole('button', { name: 'Add choices to proposal' }),
  );
  expect(change.mock.calls.map(([field, value]) => [field.id, value])).toEqual([
    ['task', 'Positionen abgleichen'],
    ['model', 'future-model-id'],
    ['tools', []],
    ['knowledge', 'none'],
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('cancels without transferring changes from a partially completed selection', async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(build(change));
  const launcher = screen.getByRole('button', { name: 'Guided selection' });
  await user.click(launcher);
  await user.click(screen.getByRole('radio', { name: 'Vertieft' }));
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(launcher).toHaveFocus();
  expect(change).not.toHaveBeenCalled();
});
