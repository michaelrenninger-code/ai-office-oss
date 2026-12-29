// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { ViewOptions } from '../../client/components/crm/view-options.js';
import { viewKey } from '../../client/components/crm/view-state.js';
import { definitions } from '../../server/providers/crm/schema.js';

const labels = vi.hoisted(() => ({ industry: 'Branche' }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ text: (key: string) => key, language: 'de-DE' }),
  fieldLabelKey: (_: string, key: string) =>
    key === 'industry' ? labels.industry : key,
}));
vi.mock('../../client/components/crm/field-label-editor.js', () => ({
  FieldLabelEditor: () => null,
}));
vi.mock('../../client/components/crm/form.js', () => ({
  Choice: ({
    label,
    value,
    choices,
    onChange,
  }: {
    label: string;
    value: string;
    choices: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value='' />
      {choices.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../../client/components/crm/geography.js', () => ({
  CountryChoice: () => null,
  SubdivisionChoice: () => null,
}));
vi.mock('../../client/components/crm/record-picker.js', () => ({
  RecordPicker: () => null,
}));

test('E07-10 blocks a stored filter after field revocation and restores its technical keys after access returns', async () => {
  const keys = ['name', 'industry'];
  const params = new URLSearchParams('search=current&page=4');
  const update = vi.fn((apply: (next: URLSearchParams) => void) =>
    apply(params),
  );
  const storage = viewKey(window.location.pathname, 'seller', 'companies');
  const preset = 'industry=hydraulics&columns=name%2Cindustry&sort=-industry';
  localStorage.setItem(storage, JSON.stringify([['DACH', preset]]));
  const view = (allowed: string[]) => (
    <ViewOptions
      user='seller'
      entity='companies'
      params={params}
      count={0}
      fields={definitions.companies.fields.filter(({ key }) =>
        allowed.includes(key),
      )}
      options={{}}
      relations={[]}
      columns={allowed}
      available={allowed}
      update={update}
    />
  );
  const person = userEvent.setup();
  const { rerender, unmount } = render(view(keys));
  try {
    await person.click(screen.getByRole('button', { name: 'dataTable.view' }));
    expect(screen.getByRole('checkbox', { name: 'Branche' })).toBeDefined();
    labels.industry = 'Sparte';
    rerender(view(keys));
    expect(screen.getByRole('checkbox', { name: 'Sparte' })).toBeDefined();

    rerender(view(['name']));
    expect(screen.queryByRole('checkbox', { name: 'Sparte' })).toBeNull();
    await person.click(screen.getByRole('button', { name: 'DACH' }));
    expect(screen.getByRole('alert').textContent).toBe('errors.forbidden');
    expect(update).not.toHaveBeenCalled();
    expect(params.toString()).toBe('search=current&page=4');
    expect(localStorage.getItem(storage)).toBe(
      JSON.stringify([['DACH', preset]]),
    );

    rerender(view(keys));
    await person.click(screen.getByRole('button', { name: 'DACH' }));
    expect(Object.fromEntries(params)).toEqual({
      industry: 'hydraulics',
      columns: 'name,industry',
      sort: '-industry',
    });
  } finally {
    unmount();
    localStorage.removeItem(storage);
    labels.industry = 'Branche';
  }
});

test('E07-10 changing currency replaces its previous selection and clears the old amount bounds', async () => {
  const params = new URLSearchParams({
    columnSets: JSON.stringify({
      currency: ['EUR', 'GBP'],
      businessType: ['crossSell', 'renewal'],
    }),
    currency: 'EUR',
    minimum: '5',
    maximum: '10',
    page: '3',
  });
  const person = userEvent.setup();
  const { unmount } = render(
    <ViewOptions
      user='seller'
      entity='opportunities'
      params={params}
      count={0}
      fields={definitions.opportunities.fields}
      options={{ currency: ['EUR', 'GBP'] }}
      relations={[]}
      columns={['name']}
      available={['name']}
      update={(apply) => apply(params)}
    />,
  );
  try {
    await person.click(screen.getByRole('button', { name: 'dataTable.view' }));
    await person.selectOptions(
      screen.getByRole('combobox', { name: 'currency' }),
      'GBP',
    );
    expect(Object.fromEntries(params)).toEqual({
      columnSets: JSON.stringify({ businessType: ['crossSell', 'renewal'] }),
      currency: 'GBP',
    });
  } finally {
    unmount();
  }
});
