// @vitest-environment jsdom
import { test, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ViewOptions } from '../../client/components/crm/view-options.js';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ text: (key: string) => key, language: 'de-DE' }),
  fieldLabelKey: (_: string, key: string) => key,
}));
vi.mock('../../client/components/crm/form.js', () => ({ Choice: () => null }));
vi.mock('../../client/components/crm/geography.js', () => ({
  CountryChoice: () => null,
  SubdivisionChoice: () => null,
}));
vi.mock('../../client/components/crm/record-picker.js', () => ({
  RecordPicker: () => null,
}));
vi.mock('../../client/components/date-picker.js', () => ({
  DatePicker: () => null,
}));
vi.mock('../../client/components/crm/date-locale.js', () => ({
  dateLocale: () => undefined,
}));

function Example({ user }: { user: string }) {
  const [params, setParams] = useState(new URLSearchParams('page=8&search=test'));
  return (
    <>
      <ViewOptions
        user={user}
        entity='companies'
        params={params}
        count={0}
        fields={[]}
        options={{}}
        relations={[]}
        columns={(params.get('columns') ?? 'name,city,country').split(',')}
        available={['name', 'city', 'country', 'industry']}
        update={(fn) => {
          const next = new URLSearchParams(params);
          fn(next);
          setParams(next);
        }}
      />
      <output data-testid='query'>{params.toString()}</output>
    </>
  );
}
test('reorder, sort, save and restore columns without showing them to a different user', async () => {
  const person = userEvent.setup();
  const click = async (name: string) =>
    person.click(await screen.findByRole('button', { name }));
  const query = () =>
    new URLSearchParams(screen.getByTestId('query').textContent ?? '');
  try {
    render(<Example user='user1' />);
    await click('dataTable.view');
    await click('crmViews.up country');
    expect(query().get('columns')).toBe('name,country,city');
    await person.click(screen.getByRole('checkbox', { name: 'industry' }));
    await click('country dataTable.sortDescending');
    expect(query().has('page')).toBe(false);
    expect(query().get('sort')).toBe('-country');
    await person.type(screen.getByRole('textbox'), 'DACH');
    await click('save');
    await click('crmViews.reset');
    expect(query().has('columns')).toBe(false);
    await click('DACH');
    expect(query().get('columns')).toBe('name,country,city,industry');
    expect(query().get('sort')).toBe('-country');
    cleanup();
    render(<Example user='user2' />);
    await click('dataTable.view');
    await screen.findByRole('textbox');
    expect(screen.queryByText('DACH')).toBeNull();
  } finally {
    cleanup();
    localStorage.clear();
  }
});
