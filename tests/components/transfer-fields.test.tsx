import { OfficeSelect } from '../../client/components/office/OfficeSelect.js';
import { createRef, useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TransferSelect } from '../../client/pages/profile-preview/TransferFields.js';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';

const label = 'Choose a destination';
const placeholder = 'All authorized destinations';
const entries = Array.from({ length: 60 }, (_, index) => ({
  id: `destination-${index + 1}`,
  name: `Office location ${index + 1} with a long display name`,
}));

it('selects a distant option with the keyboard, restores focus, and allows clearing to the placeholder', async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  function Controlled() {
    const [value, setValue] = useState('');
    return (
      <TransferSelect
        label={label}
        value={value}
        placeholder={placeholder}
        options={entries}
        onChange={(id) => {
          setValue(id);
          onChange(id);
        }}
      />
    );
  }
  render(<Controlled />);
  const trigger = screen.getByRole('combobox', { name: label });
  expect(trigger).toHaveTextContent(placeholder);
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  const popup = within(await screen.findByRole('listbox'));
  expect(popup.getAllByRole('option')).toHaveLength(61);
  await user.keyboard('{End}{Enter}');
  expect(onChange).toHaveBeenLastCalledWith('destination-60');
  expect(trigger).toHaveTextContent(entries[59].name);
  expect(trigger).toHaveFocus();
  await chooseTransferOption(user, trigger, placeholder);
  expect(onChange).toHaveBeenLastCalledWith('');
  expect(trigger).toHaveTextContent(placeholder);
  expect(trigger).toHaveFocus();
});

it('withdraws an open option and its selected label as soon as the permitted options change', async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  const select = (options: typeof entries) => (
    <TransferSelect
      label={label}
      value={entries[0].id}
      placeholder={placeholder}
      options={options}
      onChange={onChange}
    />
  );
  const { rerender } = render(select(entries.slice(0, 2)));
  const trigger = screen.getByRole('combobox', { name: label });
  const popup = await openTransferSelect(user, trigger);
  expect(popup.getByRole('option', { name: entries[0].name })).toBeVisible();
  rerender(select(entries.slice(1, 2)));
  expect(trigger).toHaveTextContent(placeholder);
  expect(popup.queryByRole('option', { name: entries[0].name })).toBeNull();
  expect(screen.queryByText(entries[0].name)).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  await user.click(popup.getByRole('option', { name: entries[1].name }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(entries[1].id);
});

it('excludes disabled choices and keeps empty and disabled controls from opening', async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  const select = (
    options: ((typeof entries)[number] & { disabled?: boolean })[],
    disabled = false,
  ) => (
    <TransferSelect
      label={label}
      value=''
      placeholder={placeholder}
      options={options}
      onChange={onChange}
      disabled={disabled}
    />
  );
  const { rerender } = render(select([]));
  let trigger = screen.getByRole('combobox', { name: label });
  expect(trigger).toBeDisabled();
  expect(trigger).toHaveTextContent(placeholder);
  await user.click(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();

  rerender(select(entries, true));
  expect(trigger).toBeDisabled();
  rerender(<fieldset disabled>{select(entries)}</fieldset>);
  trigger = screen.getByRole('combobox', { name: label });
  expect(trigger).toBeDisabled();
  await user.click(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();

  rerender(select([{ ...entries[0], disabled: true }, entries[1]]));
  await user.tab();
  expect(screen.getByRole('combobox', { name: label })).toHaveFocus();
  await user.keyboard('{Enter}');
  const options = within(await screen.findByRole('listbox'));
  const disabled = options.getByRole('option', { name: entries[0].name });
  expect(disabled).toHaveAttribute('aria-disabled', 'true');
  await waitFor(() =>
    expect(options.getByRole('option', { name: placeholder })).toHaveFocus(),
  );
  await user.keyboard('{End}');
  await waitFor(() =>
    expect(
      options.getByRole('option', { name: entries[1].name }),
    ).toHaveFocus(),
  );
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledExactlyOnceWith(entries[1].id);
});

it('keeps the placeholder out of a required menu while displaying it before selection', async () => {
  const user = userEvent.setup();
  render(
    <TransferSelect
      label={label}
      value=''
      placeholder={placeholder}
      options={entries.slice(0, 2)}
      onChange={vi.fn()}
      required
    />,
  );
  const trigger = screen.getByRole('combobox', { name: label });
  expect(trigger).toHaveTextContent(placeholder);
  expect(trigger).toHaveAttribute('aria-required', 'true');
  const menu = await openTransferSelect(user, trigger);
  expect(menu.queryByRole('option', { name: placeholder })).toBeNull();
  expect(menu.getAllByRole('option')).toHaveLength(2);
});

it('allows a required draft to be cleared for validation and keeps the reason accessible', async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <>
      <p id='scope-hint'>Select an authorized mandate</p>
      <TransferSelect
        label={label}
        value={entries[0].id}
        placeholder={placeholder}
        required
        clearable
        options={entries}
        aria-invalid
        aria-describedby='scope-hint'
        onChange={change}
      />
    </>,
  );
  const trigger = screen.getByRole('combobox', { name: label });
  expect(trigger).toHaveAttribute('aria-invalid', 'true');
  expect(trigger).toHaveAccessibleDescription('Select an authorized mandate');
  expect(trigger).toHaveAttribute('aria-required', 'true');
  await chooseTransferOption(user, trigger, placeholder);
  expect(change).toHaveBeenCalledExactlyOnceWith('');
});

it('retains the original key on rename and reorder, dropping a revoked choice without selecting its namesake', async () => {
  const ref = createRef<HTMLButtonElement>();
  const change = vi.fn();
  const user = userEvent.setup();
  const first = { id: 'a', name: 'Shared' };
  const second = { id: 'b', name: 'Shared' };
  const renderField = (options: (typeof first)[]) => (
    <form aria-label='Example'>
      <OfficeSelect
        label='Destination'
        hideLabel
        id='linked-field'
        triggerRef={ref}
        data-control-id='profile.destination'
        name='destinationId'
        value='b'
        options={options}
        placeholder='Choose'
        onChange={change}
      />
    </form>
  );
  const app = render(renderField([first, second]));
  const trigger = screen.getByRole('combobox', { name: 'Destination' });
  expect(ref.current).toBe(trigger);
  expect(trigger).toHaveAttribute('id', 'linked-field');
  expect(trigger).toHaveAttribute('data-control-id', 'profile.destination');
  const submitted = () =>
    new FormData(screen.getByRole<HTMLFormElement>('form')).get(
      'destinationId',
    );
  expect(submitted()).toBe('b');
  app.rerender(renderField([{ ...second, name: 'Renamed' }, first]));
  expect(trigger).toHaveTextContent('Renamed');
  expect(submitted()).toBe('b');
  const list = await openTransferSelect(user, trigger);
  expect(list.getByRole('option', { name: 'Renamed' })).toHaveAttribute(
    'data-value',
    'b',
  );
  app.rerender(renderField([first]));
  expect(trigger).toHaveTextContent('Choose');
  expect(trigger).toHaveAttribute('data-value', '');
  expect(submitted()).not.toBe('b');
  expect(screen.queryByText('Renamed')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
});

it('retains the distinguishing suffix and text direction for long record and profile names', async () => {
  const long = 'مشروع ' + 'Nordwerk'.repeat(12);
  const options = ['A', 'B'].map((id) => ({ id, name: long + ' · ' + id }));
  const user = userEvent.setup();
  const change = vi.fn();
  const { rerender } = render(
    <OfficeSelect
      label={label}
      value='A'
      options={options}
      placeholder={placeholder}
      onChange={change}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: label });
  expect(within(trigger).getByText(options[0].name)).toHaveAttribute(
    'dir',
    'auto',
  );
  await chooseTransferOption(user, trigger, options[1].name);
  expect(change).toHaveBeenCalledExactlyOnceWith('B');
  rerender(
    <OfficeSelect
      label={label}
      value='B'
      options={options}
      placeholder={placeholder}
      onChange={change}
    />,
  );
  expect(trigger).toHaveTextContent(options[1].name);
  expect(trigger).toHaveFocus();
});
