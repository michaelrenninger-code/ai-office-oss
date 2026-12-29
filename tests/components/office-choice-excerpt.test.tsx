import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficeOriginalExcerpt } from '../../client/pages/settings/office-original-excerpt.js';
import type { OfficeOriginal } from '../../client/pages/settings/office-original-picker.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

function mail(version: string): OfficeOriginal {
  return {
    id: 'm1',
    kind: 'mail',
    label: 'Synthetische Zeichnungsanfrage',
    version,
    refs: ['m1'],
    source: JSON.stringify(practiceCases['demometal-project'].source),
    token: 'm1-' + version,
  };
}

it('opens an exact demometal-project mail as plain text and returns by Escape to the same trigger', async () => {
  const user = userEvent.setup();
  const version = mail('v1');
  const body =
    'Zeichnung Z42\n<img src="https://test.invalid/pixel">\n' +
    'Longline'.repeat(120);
  const verify = vi.fn(async () => true);
  render(
    <OfficeOriginalExcerpt
      kind='mail'
      original={version}
      title='Anhang · Zeichnung Z42'
      excerpt={body}
      language='de-DE'
      disabled={false}
      verify={verify}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Mailauszug öffnen' });
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Auszug aus der Originalmail' }),
  );
  const region = dialog.getByRole('region', { name: 'Anhang · Zeichnung Z42' });
  await waitFor(() => expect(region).toHaveFocus());
  expect(dialog.getByText(version.label)).toBeVisible();
  expect(region).toHaveTextContent('Longline'.repeat(120));
  expect(dialog.queryByRole('img')).toBeNull();
  expect(dialog.queryByRole('link')).toBeNull();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(verify.mock.calls).toEqual([[version], [version]]);
});

it('shows missing np-batch excerpts, conceals the excerpt during return verification and drops stale versions', async () => {
  const user = userEvent.setup();
  const original: OfficeOriginal = {
    id: 'Z4',
    kind: 'document',
    label: 'Zeugnis Z4',
    version: 'v1',
    refs: ['Seite 2, Zeile 6'],
    source: JSON.stringify(practiceCases['np-batch'].source),
    token: 'Z4-v1',
  };
  let resolve: (value: boolean) => void = () => undefined;
  const waiting = new Promise<boolean>((done) => {
    resolve = done;
  });
  const verify = vi.fn(() => waiting).mockResolvedValueOnce(true);
  const view = (selected: OfficeOriginal, excerpt: string) => (
    <OfficeOriginalExcerpt
      kind='certificate'
      original={selected}
      title='Z4 · Seite 2, Zeile 6'
      excerpt={excerpt}
      language='de-DE'
      disabled={false}
      verify={verify}
    />
  );
  const rendered = render(view(original, '   '));
  expect(screen.getByRole('status')).toHaveTextContent('kein lesbarer Auszug');
  expect(screen.queryByRole('button')).toBeNull();
  expect(verify).not.toHaveBeenCalled();

  const content = 'Charge · C3';
  rendered.rerender(view(original, content));
  await user.click(screen.getByRole('button', { name: 'Fundstelle ansehen' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(content)).toBeVisible();
  await user.click(dialog.getByRole('button', { name: 'Zur Auswertung' }));
  expect(dialog.getByRole('status')).toHaveTextContent('Rückkehr wird geprüft');
  expect(dialog.queryByText(content)).toBeNull();

  const refreshed = { ...original, token: 'Z4-v2', version: 'v2' };
  rendered.rerender(view(refreshed, 'Charge · C4'));
  await act(async () => {
    resolve(true);
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(/Charge · C[34]/u)).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Fundstelle ansehen' }),
  ).not.toHaveFocus();
  expect(verify.mock.calls).toEqual([[original], [original]]);
});

function deferredVerification() {
  let resolve: (value: boolean) => void = () => undefined;
  const waiting = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { waiting, resolve };
}

const focusCases = [
  ['mail', 'demometal-project', 'Mailauszug öffnen'],
  ['calendar', 'np-visit-change', 'Kalendertermin öffnen'],
] as const;

it.each(focusCases)(
  'restores a %s trigger only after the parent re-enables it',
  async (kind, check, action) => {
    const user = userEvent.setup();
    const original = {
      ...mail('same'),
      kind,
      source: JSON.stringify(practiceCases[check].source),
    };
    const returning = deferredVerification();
    const verify = vi
      .fn(async () => true)
      .mockReturnValueOnce(Promise.resolve(true))
      .mockReturnValueOnce(returning.waiting);
    const scene = (disabled: boolean) => (
      <OfficeOriginalExcerpt
        kind={kind}
        original={original}
        title='Geprüfte Fundstelle'
        excerpt='Synthetischer Originalauszug'
        language='de-DE'
        disabled={disabled}
        verify={verify}
      />
    );
    const view = render(scene(false));
    const trigger = screen.getByRole('button', { name: action });
    await user.click(trigger);
    const dialog = within(await screen.findByRole('dialog'));
    view.rerender(scene(true));
    const back = dialog.getByRole('button', { name: 'Zur Auswertung' });
    await user.click(back);
    await user.click(back);
    expect(verify).toHaveBeenCalledTimes(2);
    await act(async () => {
      returning.resolve(true);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
    });
    expect(trigger).toBeDisabled();
    expect(trigger).not.toHaveFocus();
    view.rerender(scene(false));
    await waitFor(() => expect(trigger).toHaveFocus());
  },
);

it('does not pull focus back after the user moves or access is denied and can return on a new opening', async () => {
  const user = userEvent.setup();
  const original = mail('focus-scope');
  const returning = deferredVerification();
  const verify = vi
    .fn(async () => true)
    .mockReturnValueOnce(Promise.resolve(true))
    .mockReturnValueOnce(returning.waiting);
  const scene = (disabled: boolean) => (
    <>
      <button type='button'>Anderer Arbeitsort</button>
      <OfficeOriginalExcerpt
        kind='mail'
        original={original}
        title='Geprüfte Fundstelle'
        excerpt='Synthetischer Originalauszug'
        language='de-DE'
        disabled={disabled}
        verify={verify}
      />
    </>
  );
  const view = render(scene(false));
  const trigger = screen.getByRole('button', { name: 'Mailauszug öffnen' });
  async function close() {
    await user.click(trigger);
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Zur Auswertung' }));
  }
  await close();
  view.rerender(scene(true));
  await act(async () => {
    returning.resolve(true);
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const other = screen.getByRole('button', { name: 'Anderer Arbeitsort' });
  await user.click(other);
  expect(other).toHaveFocus();
  other.blur();
  view.rerender(scene(false));
  expect(trigger).not.toHaveFocus();

  verify.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await close();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(trigger).not.toHaveFocus();

  await close();
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(verify).toHaveBeenCalledTimes(6);
});
