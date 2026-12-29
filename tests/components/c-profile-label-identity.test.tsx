import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { Label } from '../../client/c-contract.js';
import { editorText } from '../../client/locales/c-editor.js';
import { EditorTypes } from '../../client/pages/profile-preview/EditorTypes.js';

it.each(['field', 'company'] as const)(
  'keeps the selected %s ID when duplicate names and references are filtered',
  async (kind) => {
    const user = userEvent.setup();
    const label = (
      id: string,
      name: string,
      type: Label['kind'],
      related: string[] = [],
    ): Label => ({
      id,
      name,
      kind: type,
      related,
      active: true,
      color: 'copper',
      icon: 'neutral',
    });
    const initial = [
      label('north', 'Einkauf', 'area', ['owner']),
      label('south', 'QS', 'area'),
      label('owner', 'Qualität', kind),
      label('other', 'Qualität', kind, ['south']),
    ];
    let last = initial;
    function Harness({ disabled }: { disabled: boolean }) {
      const [rows, setRows] = useState(initial);
      return (
        <EditorTypes
          labels={rows}
          setLabels={(next) => {
            last = next;
            setRows(next);
          }}
          recent={[]}
          rememberIcon={() => {}}
          t={editorText()}
          disabled={disabled}
        />
      );
    }
    const view = render(<Harness disabled={false} />);
    await user.click(screen.getByRole('button', { name: editorText()(kind) }));
    await screen.findByRole('button', { name: 'Qualität #1 · Einkauf Aktiv' });
    await user.type(
      screen.getByRole('textbox', { name: 'Bezeichnungen suchen' }),
      'QS',
    );
    await user.click(
      screen.getByRole('button', { name: 'Qualität #2 · QS Aktiv' }),
    );
    const input = screen.getByRole('textbox', { name: 'Bezeichnung' });
    await user.clear(input);
    await user.type(input, 'Prüfstatus');
    expect(last).toEqual([
      ...initial.slice(0, 3),
      { ...initial[3], name: 'Prüfstatus' },
    ]);
    view.rerender(<Harness disabled />);
    expect(screen.getByRole('textbox', { name: 'Bezeichnung' })).toBeDisabled();
  },
);
