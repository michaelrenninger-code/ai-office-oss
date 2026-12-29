import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { officeBusinessRecordText } from '../../client/locales/office-business-records.js';
import { PageControls } from '../../client/pages/settings/office-record-pages.js';

const props = {
  text: officeBusinessRecordText('de'),
  current: 2,
  last: 4,
  count: 41,
  size: 10,
};
it('navigates the exact range by pointer and keyboard without accepting modified shortcuts', () => {
  const onPage = vi.fn();
  render(<PageControls {...props} onPage={onPage} />);
  const buttons = screen.getAllByRole('button');
  expect(buttons).toHaveLength(4);
  for (const button of buttons) fireEvent.click(button);
  for (const key of ['Home', 'PageUp', 'PageDown', 'End'])
    fireEvent.keyDown(buttons[1]!, { key });
  fireEvent.keyDown(buttons[1]!, { key: 'Home', ctrlKey: true });
  expect(onPage.mock.calls.flat()).toEqual([0, 1, 3, 4, 0, 1, 3, 4]);
});
it('keeps focus in the picker and refuses to wrap at either end', () => {
  const onPage = vi.fn();
  const show = (current: number) => (
    <PageControls
      {...props}
      inPicker
      current={current}
      last={1}
      count={11}
      onPage={onPage}
    />
  );
  const { rerender } = render(show(0));
  const [prev, next] = screen.getAllByRole('button');
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(fireEvent.pointerDown(next!)).toBe(false);
  fireEvent.click(prev!);
  fireEvent.keyDown(next!, { key: 'PageUp' });
  rerender(show(1));
  fireEvent.click(next!);
  fireEvent.keyDown(prev!, { key: 'PageDown' });
  expect(onPage).not.toHaveBeenCalled();
});
