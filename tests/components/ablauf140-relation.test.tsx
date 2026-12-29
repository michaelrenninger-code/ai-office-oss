import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { officeBusinessRecordText } from '../../client/locales/office-business-records.js';
import { BusinessRelationMapping } from '../../client/pages/settings/office-business-relation-mapping.js';

const sourceName = 'GeschäftspartnerMitSehrLangerBezeichnung'.repeat(5);
const targetName = 'AbweichenderZieldatensatzMitLangerBezeichnung'.repeat(5);

function MappingExample({ disabled }: { disabled: boolean }) {
  const [pairs, setPairs] = useState(new Map([['source', 'target']]));
  const [candidate, setCandidate] = useState<{ from: string; to: string }>();
  return (
    <BusinessRelationMapping
      options={{
        sources: [{ id: 'source', name: sourceName, count: 1 }],
        targets: [{ id: 'target', name: targetName }],
      }}
      mapping={pairs}
      candidate={candidate}
      disabled={disabled}
      onChoose={setCandidate}
      onMap={(from, to) => {
        setPairs((previous) => {
          const next = new Map(previous);
          if (to) next.set(from, to);
          else next.delete(from);
          return next;
        });
      }}
      text={officeBusinessRecordText('en-US')}
    />
  );
}

it('keeps long relationship names readable during review and returns focus after local removal', async () => {
  const user = userEvent.setup();
  const view = render(<MappingExample disabled={false} />);
  const review = screen.getByRole('button', { name: 'Applied mappings · 1' });
  await user.click(review);
  expect(screen.getByText(sourceName)).toBeVisible();
  expect(screen.getByText(targetName)).toBeVisible();
  const open = screen.getByRole('button', {
    name: 'Edit mapping · ' + sourceName,
  });
  await user.click(open);
  const target = screen.getByRole('combobox', { name: 'New record' });
  await waitFor(() => expect(target).toHaveFocus());
  expect(target).toHaveValue(targetName);

  view.rerender(<MappingExample disabled />);
  expect(screen.getByRole('button', { name: 'Remove mapping' })).toBeDisabled();

  view.rerender(<MappingExample disabled={false} />);
  await user.click(screen.getByRole('button', { name: 'Remove mapping' }));
  expect(screen.getByText('Mappings · 0 of 1')).toBeVisible();
  expect(review).not.toBeInTheDocument();
  await waitFor(() => expect(target).toHaveFocus());
  expect(target).toHaveValue('');
});

it('shows full identities when identical names share an ID suffix on different pages', async () => {
  const user = userEvent.setup();
  const targets = Array.from({ length: 41 }, (_, index) => ({
    id: 'target-' + String(index) + '-00000001',
    name: targetName,
  }));
  render(
    <BusinessRelationMapping
      options={{
        sources: [{ id: 'source', name: sourceName, count: 1 }],
        targets,
      }}
      mapping={new Map([['source', 'target-0-00000001']])}
      disabled={false}
      onChoose={() => {}}
      onMap={() => {}}
      text={officeBusinessRecordText('en-US')}
    />,
  );
  await user.click(
    screen.getByRole('button', { name: 'Applied mappings · 1' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Edit mapping · ' + sourceName }),
  );
  const detail = await screen.findByRole('button', {
    name: 'Record ID (UUID) · target-0-00000001',
  });
  await user.click(detail);
  expect(screen.getByText('target-0-00000001')).toBeVisible();
});
