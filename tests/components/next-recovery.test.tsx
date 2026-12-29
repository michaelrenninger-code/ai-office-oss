import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NextEditor } from '../../client/pages/settings/next-editor.js';
import { PrivateImport } from '../../client/pages/settings/next-evidence.js';

const mock = vi.hoisted(() => ({
  api: vi.fn(),
  refresh: vi.fn(),
  reader: 'alice',
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useLiveSessionUserId: () => mock.reader,
  useCrmApi: () => mock.api,
  useCrmText: () => ({ text: (key: string) => key }),
  useEvidenceQuery: () => ({}),
  useRefresh: () => mock.refresh,
}));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.resetAllMocks();
  mock.reader = 'alice';
});

const row = {
  id: 'one',
  sheet: 'tasks',
  headers: [],
  values: [],
  work: { revision: 0, note: '', changes: {}, changedAt: '' },
};

it('replays the original private edit even after a refresh shows the new version', async () => {
  mock.api
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: {} });
  const view = render(<NextEditor row={row} />);
  fireEvent.click(screen.getByText('Bearbeiten'));
  fireEvent.change(screen.getByLabelText('Arbeitsnotiz'), {
    target: { value: 'My private note' },
  });
  fireEvent.click(screen.getByText('Speichern'));
  await screen.findByText('nextSaveUnknown');
  expect(JSON.stringify(sessionStorage)).not.toContain('My private note');
  view.rerender(
    <NextEditor row={{ ...row, work: { ...row.work, revision: 1 } }} />,
  );
  fireEvent.click(screen.getByText('globalSearch.retry'));
  await waitFor(() => expect(mock.refresh).toHaveBeenCalledOnce());
  expect(mock.api.mock.calls[0][3]).toBeTruthy();
  expect(mock.api.mock.calls[1].slice(2, 4)).toEqual(
    mock.api.mock.calls[0].slice(2, 4),
  );
});

function selectFile(raw: string) {
  const file = Object.assign(new File([], 'tasks.json'), {
    text: async () => raw,
  });
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
}
function openImport() {
  const view = render(<PrivateImport />);
  fireEvent.click(screen.getByText('Geprüften Datenbereich übernehmen'));
  return view;
}
it('recovers the original import after remount and blocks a different file and reader', async () => {
  const receipt = {
    token: 'a'.repeat(64),
    before: { free: 100 },
    after: { free: 80 },
    committed: false,
  };
  mock.api
    .mockResolvedValueOnce({ data: receipt })
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: { ...receipt, committed: true } });
  const view = openImport();
  selectFile('private file');
  fireEvent.click(await screen.findByText('Diesen Bereich übernehmen'));
  await screen.findByText('importRetry');
  expect(mock.api.mock.calls[0][3]).toBeUndefined();
  expect(JSON.stringify(sessionStorage)).not.toContain('private file');
  view.unmount();
  mock.reader = 'other';
  const other = openImport();
  expect(screen.queryByText('importUnknown')).toBeNull();
  other.unmount();
  mock.reader = 'alice';
  openImport();
  selectFile('wrong file');
  fireEvent.click(await screen.findByText('importRetry'));
  await screen.findByText('importOriginal');
  expect(mock.api).toHaveBeenCalledTimes(2);
  selectFile('private file');
  fireEvent.click(await screen.findByText('importRetry'));
  await screen.findByText(/Übernahme geprüft/);
  expect(mock.api.mock.calls[1][3]).toBeTruthy();
  expect(mock.api.mock.calls[2].slice(2, 4)).toEqual(
    mock.api.mock.calls[1].slice(2, 4),
  );
});

it('matches a saved version against the original base revision after reopening', async () => {
  mock.api
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: {} });
  const initial = render(<NextEditor row={row} />);
  fireEvent.click(screen.getByText('Bearbeiten'));
  fireEvent.change(screen.getByLabelText('Arbeitsnotiz'), {
    target: { value: 'Original note' },
  });
  fireEvent.click(screen.getByText('Speichern'));
  await screen.findByText('nextSaveUnknown');
  initial.unmount();
  render(
    <NextEditor
      row={{
        ...row,
        work: { ...row.work, revision: 1, note: 'Original note' },
      }}
    />,
  );
  fireEvent.click(screen.getByText('Bearbeiten'));
  fireEvent.click(screen.getByText('globalSearch.retry'));
  await waitFor(() => expect(mock.refresh).toHaveBeenCalledOnce());
  expect(mock.api.mock.calls[1].slice(2, 4)).toEqual(
    mock.api.mock.calls[0].slice(2, 4),
  );
  expect(
    sessionStorage.getItem(
      JSON.stringify(['alice', 'next.edit', 'one']) + '.revision',
    ),
  ).toBeNull();
});

it('discards a pending file read on a live account change', async () => {
  const view = openImport();
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const file = { name: 'tasks.json', text: () => pending };
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: [file] },
  });
  mock.reader = 'other';
  view.rerender(<PrivateImport />);
  await act(async () => finish('private content'));
  expect(mock.api).not.toHaveBeenCalled();
});
