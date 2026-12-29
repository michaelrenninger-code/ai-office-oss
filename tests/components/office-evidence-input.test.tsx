import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import {
  OfficeEvidenceInput,
  OfficeEvidenceReadback,
} from '../../client/pages/settings/office-evidence-input.js';
import {
  completeEvidenceSource,
  emptyEvidenceSource,
  evidenceDocumentRows,
  instantParts,
  isObject,
  shapes,
  type Field,
  type Value,
} from '../../client/pages/settings/office-evidence-source.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import { evidenceText } from '../../client/locales/office-evidence-input.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

const fieldCases = [
  {
    check: 'demometal-employer',
    field: 'Kontakt-ID',
    list: 'Rollenverlauf',
    key: 'roles',
    path: ['contactId'],
  },
  {
    check: 'demometal-project',
    field: 'Zeichnungsnummer',
    list: 'Vergleichsvorgänge',
    key: 'projects',
    path: ['request', 'drawingNumber'],
  },
  {
    check: 'demometal-follow-up',
    field: 'Firmen-ID',
    list: 'Bisherige Korrespondenz',
    key: 'messages',
    path: ['companyId'],
  },
  {
    check: 'demometal-potenzial',
    field: 'Firmen-ID',
    list: 'Aussagen mit Beleg',
    key: 'claims',
    path: ['companyId'],
  },
  {
    check: 'akquise-ruecklauf',
    field: 'Postfach-ID',
    list: 'Rückmeldungen',
    key: 'replies',
    path: ['accountId'],
  },
  {
    check: 'np-calloff',
    field: 'Auftrags-ID',
    list: 'Dokumente',
    key: 'documents',
    path: ['orderId'],
  },
  {
    check: 'np-visit-change',
    field: 'Ort',
    list: 'Fahrzeiten',
    key: 'travel',
    path: ['confirmed', 'location'],
  },
  {
    check: 'np-batch',
    field: 'Artikel',
    list: 'Chargenbelege',
    key: 'documents',
    path: ['article'],
  },
  {
    check: 'np-antwort',
    field: 'Auftrags-ID',
    list: 'Angebote',
    key: 'offers',
    path: ['orderId'],
  },
] as const satisfies readonly {
  check: CheckId;
  field: string;
  list: string;
  key: string;
  path: readonly string[];
}[];

function subject(check: CheckId, starting: string, language = 'de-DE') {
  const updated = vi.fn<(source: string) => void>();
  const user = userEvent.setup();
  function Fixture() {
    const [source, setSource] = useState(starting);
    return (
      <OfficeEvidenceInput
        check={check}
        source={source}
        language={language}
        onChange={(value) => {
          updated(value);
          setSource(value);
        }}
      />
    );
  }
  const render = () => renderWithApp(<Fixture />, { locale: language });
  const evidence = () => JSON.parse(updated.mock.lastCall?.[0] ?? starting);
  const source = () => updated.mock.lastCall?.[0] ?? starting;
  return { render, user, evidence, source };
}

it.each(fieldCases)(
  'edits, adds and removes source data for $check',
  async ({ check, field, list, key, path }) => {
    const initial = JSON.stringify(practiceCases[check].source);
    expect(completeEvidenceSource(check, initial)).toBe(true);
    expect(completeEvidenceSource(check, emptyEvidenceSource(check))).toBe(
      false,
    );
    const { render, user, evidence } = subject(check, initial);
    await render();

    const [input] = screen.getAllByRole('textbox', {
      name: field,
      exact: true,
    });
    fireEvent.change(input, { target: { value: 'geänderter Prüfwert' } });
    let changed = evidence();
    for (const part of path) changed = changed[part];
    expect(changed).toBe('geänderter Prüfwert');

    const group = within(screen.getByRole('group', { name: list }));
    const before = evidence()[key].length;
    await user.click(
      group.getByRole('button', { name: `Eintrag hinzufügen · ${list}` }),
    );
    expect(evidence()[key]).toHaveLength(before + 1);
    await user.click(
      group.getByRole('button', {
        name: `Entfernen · ${list} · Eintrag ${before + 1}`,
      }),
    );
    expect(evidence()[key]).toHaveLength(before);
  },
);

it('allows optional fields to be added and removed with localized controls', async () => {
  const initial = emptyEvidenceSource('demometal-employer');
  const { render, user, evidence } = subject('demometal-employer', initial, 'zh-CN');
  await render();
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: '添加可选字段' }),
    'companyId',
  );
  const company = screen.getByRole('textbox', { name: '用于匹配异议的公司' });
  await user.type(company, 'Anonym');
  expect(evidence().companyId).toBe('Anonym');
  await user.click(
    screen.getByRole('button', { name: '移除 · 用于匹配异议的公司' }),
  );
  expect(evidence()).not.toHaveProperty('companyId');
});

async function enterEvidence(
  scope: ReturnType<typeof within>,
  user: ReturnType<typeof userEvent.setup>,
  field: Field,
  value: Value,
  path: readonly string[],
  label?: string,
) {
  const copy = evidenceText('de-DE');
  const fieldLabel = label ?? copy.field(path.at(-1) ?? '', path);
  const input = (name: string, entry: string | number, area = scope) =>
    fireEvent.change(
      area.getByLabelText(name, { exact: true, selector: 'input' }),
      { target: { value: String(entry) } },
    );
  if (typeof field === 'object') {
    if ('fields' in field) {
      if (!isObject(value)) throw new Error('Expected evidence object');
      const area = label
        ? within(scope.getByRole('group', { name: fieldLabel, exact: true }))
        : scope;
      for (const [key, child] of Object.entries(field.fields)) {
        const childPath = [...path, key];
        if (typeof child === 'object' && 'optional' in child) {
          if (!Object.hasOwn(value, key)) continue;
          await chooseTransferValue(
            user,
            area
              .getAllByRole('combobox', {
                name: copy.label('optionalField'),
                exact: true,
              })
              .at(-1)!,
            key,
          );
          await enterEvidence(
            area,
            user,
            child.optional,
            value[key],
            childPath,
            copy.field(key, childPath),
          );
        } else {
          await enterEvidence(
            area,
            user,
            child,
            value[key],
            childPath,
            copy.field(key, childPath),
          );
        }
      }
      return;
    }
    if ('variants' in field) {
      if (!isObject(value) || typeof value.field !== 'string')
        throw new Error('Expected evidence claim');
      const section = within(
        scope.getByRole('group', { name: fieldLabel, exact: true }),
      );
      await chooseTransferValue(
        user,
        section.getByRole('combobox', {
          name: copy.field('field'),
          exact: true,
        }),
        value.field,
      );
      await enterEvidence(
        section,
        user,
        field.variants[value.field],
        value,
        path,
      );
      return;
    }
    if ('item' in field) {
      if (!Array.isArray(value)) throw new Error('Expected evidence list');
      const area = within(
        scope.getByRole('group', { name: fieldLabel, exact: true }),
      );
      const add = area.getByRole('button', {
        name: copy.add(fieldLabel),
        exact: true,
      });
      for (const [index, item] of value.entries()) {
        await user.click(add);
        const title = copy.row(index + 1);
        const row = area.getByRole('button', { name: title, exact: true });
        expect(row).toHaveAttribute('aria-expanded', 'true');
        await enterEvidence(
          within(row.parentElement!),
          user,
          field.item,
          item,
          path,
          title,
        );
      }
      return;
    }
    await chooseTransferValue(
      user,
      scope.getByRole('combobox', { name: fieldLabel, exact: true }),
      String(value),
    );
    return;
  }
  if (field === 'boolean') {
    await chooseTransferValue(
      user,
      scope.getByRole('combobox', { name: fieldLabel, exact: true }),
      String(value),
    );
  } else if (field === 'instant') {
    const { day, time, offset } = instantParts(String(value));
    const area = within(
      scope.getByRole('group', { name: fieldLabel, exact: true }),
    );
    input(copy.field('date'), day, area);
    input(copy.field('time'), time, area);
    input(copy.label('utcOffset'), offset === 'Z' ? 'UTC' : offset, area);
  } else if (field === 'documentRows') {
    const area = within(
      scope.getByRole('group', { name: fieldLabel, exact: true }),
    );
    const rows = evidenceDocumentRows(String(value)) ?? [];
    for (const [index, row] of rows.entries()) {
      await user.click(
        area.getByRole('button', { name: copy.add(fieldLabel), exact: true }),
      );
      const line = within(
        area.getByRole('group', { name: copy.row(index + 1), exact: true }),
      );
      for (const [column, key] of [
        'lineId',
        'quantity',
        'unit',
        'date',
      ].entries())
        input(copy.field(key), row[column], line);
    }
  } else if (field === 'nullableDate' && value === null) {
    await user.click(
      scope.getByRole('button', {
        name: copy.label('unknownDate'),
        exact: true,
      }),
    );
  } else {
    input(fieldLabel, typeof value === 'number' ? value : String(value));
  }
}

it.each(fieldCases)(
  'enters a complete source without raw text for $check',
  async ({ check }) => {
    const fixture = practiceCases[check];
    if (!isObject(fixture.source))
      throw new Error('Expected synthetic fixture');
    const { render, user, source } = subject(check, emptyEvidenceSource(check));
    const { container } = await render();
    await enterEvidence(
      within(container),
      user,
      shapes[check],
      fixture.source,
      [check],
    );
    expect(completeEvidenceSource(check, source())).toBe(true);
    const result = await reviewEvidence({ id: check, version: 1 }, source());
    expect(result?.review.branch).toBe(fixture.branch);
  },
  15000,
);

it('keeps long rows compact and retains edits across keyboard disclosure and removal', async () => {
  const initial = {
    contactId: 'contact',
    roles: Array.from({ length: 20 }, (_, i) => ({
      companyId: 'company',
      contactId: 'contact',
      role: ('Synthetic role ' + (i + 1) + ' ').repeat(8).trim(),
      ref: 'ref-' + (i + 1),
      from: '2025-01-10',
    })),
  };
  const { render, user, evidence } = subject(
    'demometal-employer',
    JSON.stringify(initial),
  );
  await render();
  const list = within(screen.getByRole('group', { name: 'Rollenverlauf' }));
  const first = list.getByRole('button', { name: /^Eintrag 1 ·/u });
  const second = list.getByRole('button', { name: /^Eintrag 2 ·/u });
  expect(first).toHaveAttribute('aria-expanded', 'false');
  expect(list.queryByRole('textbox', { name: 'Tätigkeit' })).toBeNull();
  second.focus();
  await user.keyboard('{Enter}');
  const role = list.getByRole('textbox', { name: 'Tätigkeit' });
  fireEvent.change(role, { target: { value: 'geänderte Tätigkeit' } });
  second.focus();
  await user.keyboard('{Enter}{Enter}');
  expect(list.getByRole('textbox', { name: 'Tätigkeit' })).toHaveValue(
    'geänderte Tätigkeit',
  );
  await user.click(
    list.getByRole('button', { name: 'Entfernen · Rollenverlauf · Eintrag 2' }),
  );
  expect(
    list.getByRole('button', { name: 'Eintrag hinzufügen · Rollenverlauf' }),
  ).toHaveFocus();
  expect(evidence().roles[1].ref).toBe('ref-3');
});

it('reads back the approved vocabulary and reveals details on demand', async () => {
  const user = userEvent.setup();
  await renderWithApp(
    <OfficeEvidenceReadback
      check='akquise-ruecklauf'
      source={JSON.stringify({
        replies: [{ confirmed: false, kind: 'optOut' }],
      })}
      language='de-DE'
    />,
  );
  expect(screen.queryByText('Art der Rückmeldung')).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Eintrag 1 · Abmeldung' }),
  );
  expect(screen.getByText('Art der Rückmeldung')).toBeVisible();
  expect(screen.getByText('Zuordnung bestätigt')).toBeVisible();
  expect(screen.getByText('Nein')).toBeVisible();
});

it('retains the untouched original lines when editing a call-off document', async () => {
  const fixture = practiceCases['np-calloff'].source;
  const original = '01  22 t 2026-04-24\r\n02\t12\tt\t2026-04-25';
  const starting = JSON.stringify({
    ...fixture,
    documents: [
      {
        id: 'one',
        version: '1',
        kind: 'Lieferung',
        received: '2026-04-25T10:00:00Z',
        original,
      },
    ],
  });
  const { render, user, evidence, source } = subject('np-calloff', starting);
  await render();
  const documents = within(
    screen.getByRole('group', { name: 'Dokumente', exact: true }),
  );
  await user.click(
    documents.getByRole('button', { name: 'Eintrag 1 · Lieferung' }),
  );
  const lines = within(
    documents.getByRole('group', { name: 'Positionen im Originalbeleg' }),
  );
  expect(evidence().documents[0].original).toBe(original);
  await user.click(lines.getByRole('button', { name: 'Eintrag 1 · 01' }));
  const first = within(
    lines.getByRole('group', { name: 'Eintrag 1', exact: true }),
  );
  fireEvent.change(first.getByRole('textbox', { name: 'Menge' }), {
    target: { value: '21,5' },
  });
  expect(evidence().documents[0].original).toBe(
    '01\t21.5\tt\t2026-04-24\r\n02\t12\tt\t2026-04-25',
  );
  expect(completeEvidenceSource('np-calloff', source())).toBe(true);
  await user.click(
    lines.getByRole('button', { name: 'Originaltext bearbeiten' }),
  );
  expect(
    lines.getByRole('textbox', { name: 'Positionen im Originalbeleg' }),
  ).toHaveValue(evidence().documents[0].original.replace('\r\n', '\n'));
});

it('selects a named time zone and returns keyboard focus to its field', async () => {
  const { render, user, evidence } = subject(
    'np-calloff',
    emptyEvidenceSource('np-calloff'),
  );
  await render();
  const zone = screen.getByRole('textbox', { name: 'Zeitzone', exact: true });
  fireEvent.change(zone, { target: { value: 'Berli' } });
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Ortszeitzone wählen' }),
    'Europe/Berlin',
  );
  await waitFor(() => expect(zone).toHaveFocus());
  expect(zone).toHaveValue('Europe/Berlin');
  expect(evidence().policy.timeZone).toBe('Europe/Berlin');
});
