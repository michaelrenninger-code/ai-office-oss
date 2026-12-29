import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Dashboard } from '../../client/pages/settings/office-sales-dashboard.js';
import { goals } from '../../server/providers/crm/office-round-data.js';
import { specimen } from '../../server/providers/crm/office-sales-fixture.js';
import { project } from '../../server/providers/crm/office-sales-logic.js';
import { exampleMail } from '../../server/providers/crm/office-sales-mail.js';

it('counts native firms once in the sample report and keeps its contact signals separate', () => {
  const industry = specimen(1).sector;
  const rows = project({
    plan: { goal: goals[0], holiday: false, delay: 1 },
    tasks: {},
    replies: {},
    signals: {},
    history: [],
    appointments: {},
    progress: {},
    activities: {},
    revision: 1,
    records: ['first', 'first', 'second'].map((companyId, index) => {
      const id = index + 1;
      return {
        ...specimen(id),
        firm: 'Same display name',
        sector: industry,
        companyId,
        contactId: 'contact-' + id,
        deal: undefined,
        stage: undefined,
        messages: exampleMail(id, id === 3),
      };
    }),
  });
  const go = vi.fn();
  const open = vi.fn();
  const view = render(
    <Dashboard rows={rows} go={go} open={open} report='Branchen' />,
  );
  const firmCount = screen.getByRole('button', { name: new RegExp(industry) });
  expect(firmCount).toHaveTextContent(/2$/);
  fireEvent.click(firmCount);
  expect(go).toHaveBeenCalledWith('Firmen', undefined, [rows[0], rows[2]]);

  view.rerender(
    <Dashboard rows={rows} go={go} open={open} report='Zustellung' />,
  );
  expect(
    screen.getByRole('button', { name: /Erstversand erfasst/ }),
  ).toHaveTextContent(/3$/);
  expect(
    screen.getByRole('button', { name: /Zustellung ungeklärt/ }),
  ).toHaveTextContent(/2$/);
  expect(
    screen.getByRole('button', { name: /Persönlich beantwortet/ }),
  ).toHaveTextContent(/1$/);
  expect(screen.queryByRole('button', { name: /^Zugestellt/ })).toBeNull();

  view.rerender(
    <Dashboard rows={rows} go={go} open={open} report='Anfragen & Angebote' />,
  );
  expect(
    screen.getByRole('button', { name: /^Anfragen\s*1$/ }),
  ).toHaveTextContent(/1$/);
  expect(
    screen.getByRole('button', { name: /^Belegte Angebote/ }),
  ).toHaveTextContent(/0$/);
});
