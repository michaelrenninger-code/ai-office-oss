import { entities, fieldsFor } from '../../server/providers/crm/schema.js';
import { expect, it, vi } from 'vitest';
import { screen, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FieldLabels } from '../../client/components/crm/field-label-state.js';
import { useCrmText, fieldLabelKey } from '../../client/components/crm/api.js';
import { FieldLabelEditor } from '../../client/components/crm/field-label-editor.js';
const locale = vi.hoisted(() => ({ language: 'de' }));
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({
    i18n: locale,
    t: (k: string) =>
      locale.language === 'de' ? k : locale.language + ':' + k,
  }),
}));
function Row() {
  const { text } = useCrmText();
  return (
    <>
      <span>{text(fieldLabelKey('companies', 'city', text))}</span>
      <span>{text(fieldLabelKey('contacts', 'city', text))}</span>
      <FieldLabelEditor entity='companies' field='city' user='one' />
    </>
  );
}
it('edits one field for one user while preserving the original field and entity', async () => {
  const update = vi.fn().mockResolvedValue(undefined);
  const state = {
    user: 'one',
    labels: {
      'companies.city': {
        label: 'Standort',
        revision: 4,
        changedAt: '2026-12-24T12:00:00Z',
      },
    },
    update,
    busy: false,
  };
  const actor = userEvent.setup();
  const view = render(
    <FieldLabels.Provider value={state}>
      <Row />
    </FieldLabels.Provider>,
  );
  expect(screen.getByText('Standort')).toBeTruthy();
  expect(screen.getByText('crm.fields.city')).toBeTruthy();
  await actor.click(screen.getByRole('button'));
  const input = screen.getByRole('textbox');
  await actor.clear(input);
  await actor.type(input, 'Niederlassung');
  await actor.click(screen.getByText('crm.save'));
  expect(update).toHaveBeenCalledWith(
    {
      entity: 'companies',
      field: 'city',
      label: 'Niederlassung',
      revision: 4,
    },
    expect.objectContaining({ run: expect.any(Function) }),
  );
  view.rerender(
    <FieldLabels.Provider value={undefined}>
      <Row />
    </FieldLabels.Provider>,
  );
  expect(screen.queryByText('Standort')).toBeNull();
  expect(screen.getAllByText('crm.fields.city')).toHaveLength(2);
});

it('resolves every native field by entity and key across duplicate names, accounts and locale changes', () => {
  const sources = entities.flatMap((entity) =>
    fieldsFor(entity).map((field) => ({
      entity,
      field,
      id: entity + '.' + field,
    })),
  );
  function Inventory() {
    const { text } = useCrmText();
    return (
      <>
        {sources.map(({ entity, field, id }) => (
          <span key={id} data-testid={id}>
            {text(fieldLabelKey(entity, field, text, 'fields.' + field))}
          </span>
        ))}
      </>
    );
  }
  const labels = Object.fromEntries(
    sources.map(({ id }) => [
      id,
      {
        label: 'Gleicher Name',
        revision: 1,
        changedAt: '2026-12-25T10:00:00Z',
      },
    ]),
  );
  const app = (user: string) => (
    <FieldLabels.Provider
      value={{
        user,
        labels: user === 'one' ? labels : {},
        update: vi.fn(),
        busy: false,
      }}
    >
      <Inventory />
    </FieldLabels.Provider>
  );
  const view = render(app('one'));
  try {
    expect(screen.getAllByText('Gleicher Name')).toHaveLength(sources.length);
    locale.language = 'en';
    view.rerender(app('one'));
    expect(screen.getAllByText('Gleicher Name')).toHaveLength(sources.length);
    view.rerender(app('two'));
    for (const { id, field } of sources)
      expect(screen.getByTestId(id).textContent).toBe('en:crm.fields.' + field);
    expect(screen.queryByText('Gleicher Name')).toBeNull();
  } finally {
    locale.language = 'de';
  }
});
