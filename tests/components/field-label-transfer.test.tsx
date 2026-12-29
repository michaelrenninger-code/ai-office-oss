import { ApiClientError } from '@nocobase/app-client';
import { ErrorNotice } from '../../client/components/crm/common.js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FieldLabels } from '../../client/components/crm/field-label-state.js';
import { ImportDialog } from '../../client/components/crm/import-export.js';
import { parseCsv } from '../../client/components/crm/csv.js';
import { Attachments } from '../../client/pages/crm-detail.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('@nocobase/i18n/client', async (load) => ({
  ...(await load<object>()),
  useTranslation: () => ({ i18n: { language: 'de' }, t: (key: string) => key }),
}));
vi.mock('../../client/components/crm/api.js', async (load) => ({
  ...(await load<object>()),
  useCrmApi: () => api,
  useRefresh: () => vi.fn(),
  useCrmQuery: () => ({}),
  useMetadata: () => ({
    data: {
      definitions: {
        companies: { fields: [{ key: 'name' }, { key: 'city' }] },
      },
    },
  }),
}));
const entry = { label: 'Ort', revision: 1, changedAt: '2026-12-25T10:00:00Z' };
const personal = {
  user: 'seller',
  busy: false,
  update: vi.fn(),
  labels: {
    'companies.name': entry,
    'companies.city': entry,
    'companies.attachments': { ...entry, label: 'Firmenbelege' },
    'tasks.attachments': { ...entry, label: 'Aufgabenbelege' },
  },
};

it('uses the owner of the record for the attachment heading', () => {
  const panel = (entity: 'companies' | 'tasks') => (
    <FieldLabels.Provider value={personal}>
      <Attachments
        entity={entity}
        record={{ attachments: [] }}
        editable={false}
        onError={vi.fn()}
      />
    </FieldLabels.Provider>
  );
  const view = render(panel('companies'));
  expect(screen.getByText('Firmenbelege')).toBeTruthy();
  view.rerender(panel('tasks'));
  expect(screen.getByText('Aufgabenbelege')).toBeTruthy();
  expect(screen.queryByText('Firmenbelege')).toBeNull();
});

it('keeps duplicate display labels out of the CSV template and import payload', async () => {
  const actor = userEvent.setup();
  const app = (custom: boolean) => (
    <FieldLabels.Provider value={custom ? personal : undefined}>
      <ImportDialog entity='companies' onClose={vi.fn()} />
    </FieldLabels.Provider>
  );
  const files: Blob[] = [];
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  const create = vi.fn((file: Blob) => {
    files.push(file);
    return 'blob:test';
  });
  const previous = Object.getOwnPropertyDescriptors(URL);
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
  try {
    const view = render(app(false));
    await actor.click(screen.getByText('crm.template'));
    view.rerender(app(true));
    await actor.click(screen.getByText('crm.template'));
    expect(files).toHaveLength(2);
    for (const blob of files) {
      const csv = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
      expect(parseCsv(csv)).toEqual([['name', 'city']]);
    }
    fireEvent.change(screen.getByLabelText('crm.import'), {
      target: {
        files: [{ size: 40, text: async () => 'name,city\r\nAlpha,Berlin' }],
      },
    });
    expect(
      await screen.findAllByRole('columnheader', { name: 'Ort' }),
    ).toHaveLength(2);
    await actor.click(screen.getByText('crm.confirm'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('companies/import', 'POST', {
        rows: [{ name: 'Alpha', city: 'Berlin' }],
      }),
    );
  } finally {
    click.mockRestore();
    for (const key of ['createObjectURL', 'revokeObjectURL'] as const) {
      if (previous[key]) Object.defineProperty(URL, key, previous[key]);
      else Reflect.deleteProperty(URL, key);
    }
  }
});

it('names validation failures by object while preserving the original field and provider detail', () => {
  const server = new ApiClientError('invalid', {
    method: 'POST',
    url: '/companies',
    status: 400,
    payload: {
      error: {
        domain: 'crm',
        reason: 'INVALID_INPUT',
        fieldViolations: [{ field: 'attachments' }],
        metadata: { detail: 'original detail' },
      },
    },
  });
  const local = { code: 'requiredField', field: 'attachments' };
  const panel = (
    entity?: 'companies' | 'tasks',
    error: unknown = local,
    reset = false,
  ) => (
    <FieldLabels.Provider value={reset ? undefined : personal}>
      <ErrorNotice entity={entity} error={error} />
    </FieldLabels.Provider>
  );
  const view = render(panel('companies'));
  expect(screen.getByRole('alert').textContent).toContain('(Firmenbelege)');
  view.rerender(panel('tasks'));
  expect(screen.getByRole('alert').textContent).toContain('(Aufgabenbelege)');
  view.rerender(panel('companies', server));
  expect(screen.getByRole('alert').textContent).toContain('(Firmenbelege)');
  expect(screen.getByRole('alert').textContent).toContain('original detail');
  view.rerender(panel());
  expect(screen.getByRole('alert').textContent).toContain(
    '(crm.fields.attachments)',
  );
  view.rerender(panel('companies', local, true));
  expect(screen.getByRole('alert').textContent).toContain(
    '(crm.fields.attachments)',
  );
  expect(local.field).toBe('attachments');
});
