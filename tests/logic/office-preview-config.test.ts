import { it, expect } from 'vitest';
import {
  previewConfig,
  effectiveConfig,
  blocked,
  problem,
  changedConfig,
  editPreview,
  type Config,
} from '../../client/pages/settings/office-preview-config.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
const initial = previewConfig({
  profile: 'P-N',
  account: 'MB-1',
  brand: 'Probe',
  primary: 'Firma',
  addr: 'a@example.org',
  addrB: 'b@example.org',
  validFrom: '2025-01-01',
  validTo: '2028-12-31',
});
const rights = {
  'Rolle der Testperson': 'Eigentümer',
  'Aktionen je Profil':
    'Mailtext, Anhänge, Tabelle lesen, Tabelle ändern, Datei ablegen, Aufgabe, Entwurf',
};
const links = { 'Verbundene Dienste': 'Mail, Drive, Kalender' };
const all = [0, 1, 2, 3, 4, 5];
const check = (c: Config) => all.filter((i) => !blocked(c, i));
it('begrenzt alle Vorschauaktionen durch Profil und Dienste', () => {
  expect(check(effectiveConfig(initial, rights, links, []))).toEqual(all);
  expect(check(effectiveConfig(initial, {}, links, []))).toEqual([]);
  expect(check(effectiveConfig(initial, rights, {}, []))).toEqual([]);
  expect(
    check(
      effectiveConfig(
        initial,
        { ...rights, 'Rolle der Testperson': 'Leser' },
        links,
        [],
      ),
    ),
  ).toEqual([]);
  expect(
    check(
      effectiveConfig(initial, rights, { 'Verbundene Dienste': 'Mail' }, []),
    ),
  ).toEqual([1, 2, 3, 5]);
  expect(
    check(
      effectiveConfig(
        initial,
        { ...rights, 'Aktionen je Profil': 'Mailtext, Tabelle lesen, Aufgabe' },
        links,
        [],
      ),
    ),
  ).toEqual([2, 4]);
  expect(
    effectiveConfig({ ...initial, allowPrice: '1' }, rights, links, [])
      .allowPrice,
  ).toBe('0');
});
it('verwendet nur die aktive Fassung und sperrt fehlende Bindungen', () => {
  const v: Version = {
    flowId: 'test',
    revision: 4,
    active: true,
    definition: {
      name: 'Bestellung',
      kind: 'automation',
      profileId: 'x',
      profileName: 'Firma',
      start: 'event',
      event: 'E-Mail gesendet',
      instructions: 'prüfen',
      goals: ['O1'],
      mapping: [],
    },
  };
  const next = { ...initial, 'a1.flow': 'test' };
  expect(effectiveConfig(next, rights, links, [v])).toMatchObject({
    'a1.source': '1',
    'a1.mode': '1',
    'a1.version': '4',
  });
  for (const inactive of [[], [{ ...v, active: false }]])
    expect(effectiveConfig(next, rights, links, inactive)['a1.enabled']).toBe(
      '0',
    );
  expect(initial['a1.version']).toBe('1');
});
it('verwirft fremde Schlüssel und behält die Profilkennung', () => {
  const c = previewConfig(initial, { profile: 'P-S', raw: 'No', kind: '99' });
  expect(c.profile).toBe('P-N');
  expect(c.raw).toBeUndefined();
  expect(c.kind).not.toBe('99');
});
it('prüft Zeiträume, Berechtigungen und eindeutige Adressen', () => {
  expect(problem(initial, initial)).toBe('');
  for (const change of [
    { zone: 'x' },
    { minutes: '0' },
    { validFrom: '2030-01-01' },
    { addr: 'B@EXAMPLE.ORG' },
    { primary: 'Neue Firma' },
  ])
    expect(
      problem({ ...initial, ...change }, { ...initial, allowRules: '0' }),
    ).toBeTruthy();
});
it('erhöht nur geänderte Kachelversionen', () => {
  expect(
    changedConfig({ ...initial, 'a3.label': 'Anders' }, initial),
  ).toMatchObject({ 'a3.version': '2', 'a0.version': '1', revision: '2' });
});

it('trennt Absender, Alias und Signatur beim Wechsel und erneutem Laden des Kontos', () => {
  const base = {
    ...initial,
    sender: 'Nord',
    alias: 'n@example.invalid',
    signature: 'Team Nord',
  };
  const empty = editPreview(base, 'account', 'S', base);
  expect(empty).toMatchObject({ sender: '', signature: '', alias: '' });
  expect(editPreview(empty, 'account', base.account, base)).toEqual(base);
  const south = {
    ...empty,
    sender: 'Süd',
    signature: 'Team Süd',
    alias: 's@example.invalid',
  };
  const stored = changedConfig(south, base);
  expect(previewConfig(base, stored)).toMatchObject({
    account: 'S',
    sender: 'Süd',
    signature: 'Team Süd',
    alias: south.alias,
  });
  for (const v of [
    { ...base, account: 'S' },
    { ...stored, account: 'Anderes Konto' },
  ])
    expect(previewConfig(base, v)).toMatchObject({
      sender: '',
      signature: '',
      alias: '',
    });
});
