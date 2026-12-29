import { expect, it } from 'vitest';
import { requestedFolders } from '../../server/providers/crm/office-developer-folders.js';

it('keeps only explicit relative draft patterns in request order', () => {
  expect(
    requestedFolders(
      'Ordner „Privat/{id}“, Ordner „Privat/{id}“ oder Zielordner: "Team/{datum}"',
    ),
  ).toEqual(['Privat/{id}', 'Team/{datum}']);
  expect(requestedFolders('folder “Draft/{kunde}”')).toEqual(['Draft/{kunde}']);
  expect(requestedFolders('文件夹：“草稿/{id}”')).toEqual(['草稿/{id}']);
  expect(requestedFolders('Der Text enthält „Ablage“.')).toEqual([]);
});

it('does not silently select the remainder after a conflicting or invalid alternative', () => {
  for (const name of [
    '',
    '/A',
    'B//C',
    '..',
    'Vorschau/{name}',
    'PRIVAT',
    'Entwurf/.',
    'Z'.repeat(141),
  ]) {
    expect(
      requestedFolders('Ordner „Privat“ oder Ordner „' + name + '“'),
    ).toEqual([]);
  }
  expect(
    requestedFolders(
      Array.from({ length: 6 }, (_, i) => 'Ordner „D' + i + '“').join(' '),
    ),
  ).toEqual([]);
});
