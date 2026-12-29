import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Sources } from '../../client/pages/settings/office-recipe-sources.js';
import type { Recipe } from '../../client/pages/settings/office-recipe.js';

const source = {
  id: 'd0f0daff-b4a8-4865-8e4a-9cf19c0445cb',
  name: 'Archivregeln',
  text: 'Nur für den erlaubten Vorgang.',
  read: true,
  version: 1,
};
const draft: Recipe = {
  id: 'recipe-1',
  values: { knowledgeText: 'Alter Wissenspuffer' },
  sources: [source],
};

it('binds replacement to the original source ID and increments the revision on rename', () => {
  const update = vi.fn();
  render(<Sources draft={draft} update={update} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ersetzen' }));
  const editor = screen.getByRole('dialog', { name: 'Textquelle' });
  fireEvent.change(within(editor).getByLabelText('Name der Quelle'), {
    target: { value: 'Archivregeln Nord' },
  });
  fireEvent.click(
    within(editor).getByRole('button', { name: 'Text übernehmen' }),
  );
  expect(update).toHaveBeenCalledWith({
    ...draft,
    sources: [{ ...source, name: 'Archivregeln Nord', version: 2 }],
  });
});

it('closes the old text and staged preview after the source loses read access', () => {
  const update = vi.fn();
  const ui = render(<Sources draft={draft} update={update} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ersetzen' }));
  fireEvent.click(screen.getByRole('button', { name: 'Vorschau' }));
  expect(
    screen.getByRole('dialog', { name: 'Quellenvorschau' }),
  ).toHaveTextContent(source.text);

  ui.rerender(
    <Sources
      draft={{ ...draft, sources: [{ ...source, read: false }] }}
      update={update}
    />,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(source.text)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ersetzen' })).toBeNull();
  expect(update).not.toHaveBeenCalled();
});
