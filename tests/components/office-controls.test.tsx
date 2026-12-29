import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ValidatedInput } from '../../client/components/office/validated-input.js';
import { Disclosure } from '../../client/components/office/disclosure.js';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '../../client/components/ui/collapsible.js';
import { ChoiceList } from '../../client/components/office/choice-list.js';
import { OfficeDialog } from '../../client/components/office/office-dialog.js';
import { industryKey } from '../../client/components/crm/industry-key.js';
import { INDUSTRIAL_INDUSTRIES } from '../../server/providers/crm/industry-catalog.js';

it('keeps required and range checks when a form is submitted by keyboard', async () => {
  const submit = vi.fn((e) => e.preventDefault());
  const user = userEvent.setup();
  render(
    <form onSubmit={submit}>
      <ValidatedInput
        aria-label='Amount'
        type='number'
        mandatory
        lower={1}
        upper={20}
      />
      <button type='submit'>Save</button>
    </form>,
  );
  const field = screen.getByLabelText('Amount');
  await user.click(field);
  await user.keyboard('{Enter}');
  expect(submit).not.toHaveBeenCalled();
  expect(field).toHaveAttribute('aria-invalid', 'true');
  await user.type(field, '25{Enter}');
  expect(submit).not.toHaveBeenCalled();
  await user.clear(field);
  await user.type(field, '12{Enter}');
  expect(submit).toHaveBeenCalledTimes(1);
});
it('keeps drafts when folding and reopening a settings group', async () => {
  const user = userEvent.setup();
  render(
    <Disclosure defaultOpen>
      <CollapsibleTrigger>Details</CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        <input aria-label='Draft' />
      </CollapsibleContent>
    </Disclosure>,
  );
  await user.type(screen.getByLabelText('Draft'), 'Saved locally');
  const toggle = screen.getByRole('button', { name: 'Details' });
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByLabelText('Draft')).toHaveValue('Saved locally');
});
it('navigates choices and skips disabled options', () => {
  render(
    <ChoiceList>
      <button role='option'>A</button>
      <button role='option' disabled>
        B
      </button>
      <button role='option'>C</button>
    </ChoiceList>,
  );
  const [a, , c] = screen.getAllByRole('option');
  a.focus();
  fireEvent.keyDown(a, { key: 'ArrowDown' });
  expect(c).toHaveFocus();
  fireEvent.keyDown(c, { key: 'Home' });
  expect(a).toHaveFocus();
});
it('routes escape through the owning dialog close guard', async () => {
  const close = vi.fn();
  const user = userEvent.setup();
  render(
    <OfficeDialog aria-label='Change settings' close={close}>
      <input aria-label='Setting' />
    </OfficeDialog>,
  );
  await user.click(await screen.findByLabelText('Setting'));
  await user.keyboard('{Escape}');
  expect(close).toHaveBeenCalledOnce();
  expect(screen.getByRole('dialog')).toBeVisible();
});
it('uses a stable colour key for each industry across source codes, translations and CRM fields', () => {
  for (const item of INDUSTRIAL_INDUSTRIES) {
    for (const name of [item.code, item.sourceCode, item.de, item.en, item.zh])
      expect(industryKey(name)).toBe(item.sourceCode);
  }
  expect(industryKey('Hydraulik')).not.toBe(industryKey('Automotive'));
});
