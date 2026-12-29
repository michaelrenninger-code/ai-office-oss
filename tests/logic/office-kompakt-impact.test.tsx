// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { vi, it, expect, afterEach } from 'vitest';
import { Expanded } from '../../client/pages/settings/office-expanded.js';
import { fieldSpecs } from '../../client/pages/settings/office-field-data.js';
import { affectedFlows } from '../../client/pages/settings/office-editor-settings.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
afterEach(cleanup);
it.each([
  [1, 'Schlüssel', 'Betroffene Abläufe ansehen'],
  [2, 'Verbindung', 'Auswirkungen prüfen'],
] as const)(
  'opens the exact affected revision in area %s',
  (area, field, label) => {
    const v = fresh('workflow');
    v.definition.name = 'Werk';
    v.definition.event = 'E-Mail eingegangen';
    const versions = [
      { ...v, active: true, revision: 1 },
      { ...v, revision: 2 },
    ];
    const flowNames = affectedFlows(versions, area, {}, {});
    const openFlow = vi.fn();
    const spec = fieldSpecs[area + '.' + field];
    render(
      <Expanded
        spec={spec}
        current={spec.initial}
        field={field}
        values={{}}
        original=''
        flowNames={flowNames}
        onTest={vi.fn()}
        change={vi.fn()}
        tested={false}
        issue=''
        openFlow={openFlow}
      />,
    );
    fireEvent.click(screen.getByText(label));
    fireEvent.click(screen.getByText('Werk · V1'));
    expect(openFlow).toHaveBeenCalledWith(v.flowId + ':1');
    fireEvent.click(screen.getByText('Werk · V2'));
    expect(openFlow).toHaveBeenCalledWith(v.flowId + ':2');
  },
);
import {
  ruleProbe,
  checkEntry,
} from '../../client/pages/settings/office-field-data.js';
it('prüft Rabatt, Frist, Vertretung und fehlende Berechtigung am selben Regelstand', () => {
  const v = {
    'Schwelle in Prozent': '3,25',
    'Rabatt in Prozent': '3.25',
    'Eskalation nach Stunden': '5',
    'Zulässige Genehmiger': 'Teamleitung, Einkaufsleitung',
  };
  expect(checkEntry(7, v, true)).toBe('');
  expect(ruleProbe(v, 4, false)).toBe('Teamleitung');
  expect(ruleProbe(v, 5, false)).toBe('Vertretung · Einkaufsleitung');
  expect(ruleProbe(v, 0, true)).toBe('Vertretung · Einkaufsleitung');
  expect(ruleProbe({ ...v, 'Rabatt in Prozent': '3.24' }, 6, true)).toBe(
    'Unterhalb der Schwelle',
  );
  expect(
    checkEntry(7, { ...v, 'Eskalation nach Stunden': '0' }, true),
  ).toContain('Eskalationsfrist');
  expect(
    checkEntry(7, { ...v, 'Zulässige Genehmiger': 'Teamleitung' }, true),
  ).toContain('zwei verschiedene');
  expect(
    checkEntry(7, { ...v, 'Zulässige Genehmiger': 'Fachagent' }, true),
  ).toContain('Genehmiger prüfen');
});
