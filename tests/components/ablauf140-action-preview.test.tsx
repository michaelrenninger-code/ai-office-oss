import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ActionPreviewDetails } from '../../client/pages/settings/office-preview-action.js';
import type { ActionPreviewResult } from '../../server/providers/crm/office-preview-action-schema.js';

it.each([
  {
    action: 'archive',
    adapter: 'file',
    readback: 'verified',
    effect: 'fileCopy',
    label: 'Archive attachment',
    status: 'Readback matched',
  },
  {
    action: 'reserve',
    adapter: 'calendar',
    readback: 'wrongTarget',
    effect: 'tentativeSlot',
    label: 'Reserve time',
    status: 'Different target',
  },
] as const)(
  'shows the scoped result and keeps technical source details available for $action',
  async (entry) => {
    const user = userEvent.setup();
    const id = 'source-technical-id';
    const reference = 'GebundenerSynthetischerZielbezug'.repeat(5);
    const result: ActionPreviewResult = {
      scope: 'synthetic',
      action: entry.action,
      readback: entry.readback,
      effect: entry.effect,
      flowRevision: 7,
      source: { id, object: 'Business object', revision: 'r2' },
      target: { adapter: entry.adapter, id: 'target-id', reference },
    };
    render(<ActionPreviewDetails value={result} language='en-US' />);
    const region = screen.getByRole('region', { name: 'Action preview' });
    expect(region).toHaveTextContent(entry.label);
    expect(region).toHaveTextContent(entry.status);
    expect(region).toHaveTextContent(/Workflow revision 7/);
    expect(region).toHaveTextContent(reference);
    expect(region).toHaveTextContent('Live handoff is blocked.');
    expect(within(region).queryByText(id)).toBeNull();

    const disclosure = within(region).getByRole('button', {
      name: 'Show source identifier',
    });
    await user.click(disclosure);
    expect(within(region).getByText(id)).toBeVisible();
    await user.keyboard('{Escape}');
    expect(disclosure).toHaveFocus();
    expect(within(region).queryByText(id)).toBeNull();
  },
);
