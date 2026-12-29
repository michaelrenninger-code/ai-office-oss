import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UploadZone } from '../../client/components/crm/attachments.js';
import { crmEn } from '../../client/locales/crm/index.js';

const state = vi.hoisted(() => ({
  api: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('../../client/components/crm/api.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../client/components/crm/api.js')>();
  return {
    ...actual,
    useLiveSessionUserId: () => 'synthetic-owner',
    useCrmApi: () => state.api,
    useRefresh: () => state.refresh,
    useCrmText: () => ({
      text: (key: string): string => {
        const value = key
          .split('.')
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)?.[part],
            crmEn,
          );
        return typeof value === 'string' ? value : key;
      },
      language: 'en-US',
    }),
  };
});

const file = (name: string): File =>
  new File(['name,amount\nA,1\n'], name, { type: 'text/csv' });

function renderZone(busy = false) {
  const setBusy = vi.fn();
  const onError = vi.fn();
  const view = render(
    <UploadZone
      entity='leads'
      record={{ id: 'lead-1', attachments: ['old-file'] }}
      busy={busy}
      setBusy={setBusy}
      onError={onError}
    />,
  );
  return { ...view, setBusy, onError, zone: screen.getByRole('button') };
}

beforeEach(() => {
  state.api.mockReset();
  state.refresh.mockReset();
  state.api.mockImplementation(async (path: string) =>
    path.startsWith('attachments/upload')
      ? { data: [{ id: 'new-file' }] }
      : true,
  );
});

describe('UploadZone', () => {
  it('uploads dropped files and appends them to the record', async () => {
    const { setBusy, zone } = renderZone();
    fireEvent.drop(zone, { dataTransfer: { files: [file('a.csv')] } });
    await waitFor(() => expect(state.refresh).toHaveBeenCalled());
    const [upload, patch] = state.api.mock.calls;
    expect(upload[0]).toBe('attachments/upload?entity=leads');
    expect(upload[1]).toBe('POST');
    expect(upload[2]).toBeInstanceOf(FormData);
    expect((upload[2] as FormData).getAll('file')).toHaveLength(1);
    expect(patch).toEqual([
      'leads/lead-1',
      'PATCH',
      { attachments: ['old-file', 'new-file'] },
    ]);
    expect(setBusy.mock.calls).toEqual([[true], [false]]);
  });

  it('highlights while a drag is over it and clears on leave', () => {
    const { zone } = renderZone();
    fireEvent.dragEnter(zone, { dataTransfer: { files: [] } });
    expect(zone.className).toContain('border-primary');
    fireEvent.dragLeave(zone);
    expect(zone.className).not.toContain('border-primary ');
  });

  it('uploads files picked through the hidden input', async () => {
    const { zone } = renderZone();
    const input = zone.parentElement!.querySelector(
      'input[type=file]',
    ) as HTMLInputElement;
    const pick = vi.spyOn(input, 'click');
    fireEvent.click(zone);
    expect(pick).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { files: [file('b.csv')] } });
    await waitFor(() => expect(state.refresh).toHaveBeenCalled());
    expect(state.api.mock.calls[1][2]).toEqual({
      attachments: ['old-file', 'new-file'],
    });
  });

  it('reports a failed upload and does not touch the record', async () => {
    state.api.mockRejectedValueOnce(new Error('nope'));
    const { onError, zone } = renderZone();
    fireEvent.drop(zone, { dataTransfer: { files: [file('c.csv')] } });
    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(state.api).toHaveBeenCalledTimes(1);
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it('ignores drops while an upload is in flight', () => {
    const { zone } = renderZone(true);
    fireEvent.drop(zone, { dataTransfer: { files: [file('d.csv')] } });
    expect(state.api).not.toHaveBeenCalled();
    expect(zone).toHaveAttribute('aria-disabled', 'true');
  });
});

it('reuses the upload key after losing the response and links the recovered file just once', async () => {
  const { zone, onError } = renderZone();
  state.api.mockRejectedValueOnce(new TypeError('response lost'));
  const drop = () =>
    fireEvent.drop(zone, { dataTransfer: { files: [file('retry.csv')] } });
  drop();
  await waitFor(() => expect(onError).toHaveBeenCalledOnce());
  drop();
  await waitFor(() => expect(state.refresh).toHaveBeenCalledOnce());
  const [first, again] = state.api.mock.calls;
  expect(first[3]).toMatch(/^\d+\.[\w-]+$/u);
  expect(again[3]).toBe(first[3]);
  expect((again[2] as FormData).get('expectedUserId')).toBe('synthetic-owner');
  expect(state.api).toHaveBeenCalledTimes(3);
});

it('does not link a malformed upload receipt', async () => {
  const { zone, onError } = renderZone();
  state.api.mockResolvedValueOnce({ data: [] });
  fireEvent.drop(zone, { dataTransfer: { files: [file('no-receipt.csv')] } });
  await waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(state.api).toHaveBeenCalledTimes(1);
  expect(state.refresh).not.toHaveBeenCalled();
});

it('cancels the upload when the record closes and ignores a late receipt', async () => {
  let finish!: () => void;
  state.api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ data: [{ id: 'late' }] });
      }),
  );
  const { zone, unmount, onError } = renderZone();
  fireEvent.drop(zone, { dataTransfer: { files: [file('late.csv')] } });
  await waitFor(() => expect(state.api).toHaveBeenCalledOnce());
  const signal = state.api.mock.calls[0][4] as AbortSignal;
  unmount();
  expect(signal.aborted).toBe(true);
  finish();
  await waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(state.api).toHaveBeenCalledOnce();
  expect(state.refresh).not.toHaveBeenCalled();
});
