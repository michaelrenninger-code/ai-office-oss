// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('blocks unknown clusters and local color replacements, including plugin overrides', () => {
  const script = resolve('scripts/inspect-office-surfaces.mjs');
  const cwd = mkdtempSync(resolve('node_modules/.surface-check-'));
  const check = (...args: string[]) =>
    spawnSync(process.execPath, [script, '--strict', '--summary', ...args], {
      cwd,
      encoding: 'utf8',
    });
  try {
    mkdirSync(resolve(cwd, 'client/theme/themes'), { recursive: true });
    mkdirSync(resolve(cwd, 'client/overrides/example'), { recursive: true });
    writeFileSync(
      resolve(cwd, 'client/theme/themes/surfaces.css'),
      ':root { --ai-office-surface-control: #fff }',
    );
    const page = resolve(cwd, 'client/overrides/example/page.tsx');
    writeFileSync(page, 'export default () => <button />');
    expect(check().status).toBe(0);
    for (const dir of ['server', 'shared', 'docs/ai-office'])
      mkdirSync(resolve(cwd, dir), { recursive: true });
    const register = resolve(cwd, 'docs/ai-office/CODING06.json');
    const changed = 'client/overrides/example/page.tsx';
    const inspect = (roots: string[]) => {
      writeFileSync(
        register,
        JSON.stringify({
          uiReview: {
            views: [
              {
                id: 'settings',
                deviceScope: 'desktop-only',
                roots,
                routes: ['/settings/users'],
              },
            ],
          },
        }),
      );
      return check('--impact', changed);
    };
    const unmapped = inspect([]);
    expect(unmapped.status).toBe(1);
    expect(JSON.parse(unmapped.stdout).impact.unassigned).toEqual([changed]);
    const covered = inspect([changed]);
    expect(covered.status).toBe(0);
    expect(JSON.parse(covered.stdout).impact.routes).toEqual([
      '/settings/users',
    ]);
    expect(inspect([changed, 'client/pages/gone.tsx']).status).toBe(1);
    expect(check('--impact', 'client/pages/mistyped.tsx').status).toBe(1);

    writeFileSync(
      page,
      'export function MailReview(){return <div className="flex"><button aria-pressed={false}/></div>}',
    );
    const dir = resolve(cwd, 'client/pages/profile-preview');
    mkdirSync(dir, { recursive: true });
    const picker = resolve(dir, 'picker.tsx');
    writeFileSync(
      picker,
      "import { NativeSelect as Picker } from '#components/ui/native-select'; export default () => <Picker data-office-cluster='control'/>",
    );
    const pickerCheck = check();
    expect(pickerCheck.status).toBe(1);
    expect(JSON.parse(pickerCheck.stdout).nativeChoices).toEqual([
      {
        file: 'client/pages/profile-preview/picker.tsx',
        line: 1,
        component: 'Picker',
        regression: true,
      },
    ]);
    rmSync(picker);
    const settings = resolve(cwd, 'client/pages/settings');
    mkdirSync(settings, { recursive: true });
    const future = resolve(settings, 'office-future.tsx');
    writeFileSync(
      future,
      "import * as Pick from '#components/ui/native-select'; export default () => <><select data-office-cluster='control'/><Pick.NativeSelect data-office-cluster='control'/></>",
    );
    const settingsCheck = check();
    expect(settingsCheck.status).toBe(1);
    expect(JSON.parse(settingsCheck.stdout).nativeChoices).toMatchObject([
      { component: 'select', regression: true },
      { component: 'Pick.NativeSelect', regression: true },
    ]);
    rmSync(future);
    const catalog = check();
    expect(catalog.status).toBe(0);
    expect(JSON.parse(catalog.stdout)).toMatchObject({
      catalogVersion: 6,
      count: { control: 2 },
    });
    writeFileSync(
      page,
      'export function NewUntestedSurface(){return <div className="flex"><button><MysteryWidget/></button></div>}',
    );
    expect(JSON.parse(check().stdout).missing).toEqual([
      'MysteryWidget',
      'div',
    ]);
    writeFileSync(
      page,
      'export function MailReview(){return <div className="bg-white"/>}',
    );
    expect(check().status).toBe(1);
    writeFileSync(
      page,
      'export default () => <button data-office-cluster="unknown" />',
    );
    const result = check();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ missing: ['unknown'] });
    const palette = resolve(cwd, 'client/theme/themes/surfaces.css');
    const valid =
      ':root { --ai-office-surface-control: #fff; --ai-office-surface-navigation: #fff }';
    writeFileSync(palette, valid + ':root { --ai-office-surface-panel: #fff }');
    writeFileSync(
      page,
      'export function SenderTrial(){return <div className="grid"><SenderVote/></div>}',
    );
    const trial = check();
    expect(trial.status).toBe(0);
    expect(JSON.parse(trial.stdout).count).toMatchObject({
      panel: 1,
      control: 1,
    });
    writeFileSync(
      page,
      'export function SenderTrial(){return <div className="grid"><UnknownChoice/></div>}',
    );
    expect(JSON.parse(check().stdout).missing).toEqual(['UnknownChoice']);
    writeFileSync(palette, valid);
    writeFileSync(
      page,
      'import {Route} from "react-router";export const App=()=> <Route><button/></Route>',
    );
    expect(check().status).toBe(0);
    for (const source of [
      'import {Fragment} from "foreign";export const App=()=> <Fragment/>',
      'import {X as Fragment} from "react";export const App=()=> <Fragment/>',
      'export const App=()=> <NewProvider/>',
      'export const ActionHost=()=> <Component/>',
      'import {Route} from "react-router";export const App=()=> <Route className="flex"/>',
      'import {Route} from "react-router";export const App=()=> <Route><Mystery/></Route>',
    ]) {
      writeFileSync(page, source);
      expect(check().status).toBe(1);
    }
    writeFileSync(page, 'export default () => <button />');
    for (const invalid of [
      ':root { --office-fill:#fff; --office-fill:#eee }',
      'button { color:var(--office-unregistered) }',
      'button { color:var(--ai-office-surface-missing) }',
      'button { background: hwb(90 10% 15%) }',
    ]) {
      writeFileSync(palette, valid + invalid);
      expect(check().status).toBe(1);
    }
    writeFileSync(palette, valid);
    writeFileSync(page, 'export default () => <button className="bg-white" />');
    expect(check().status).toBe(1);
    writeFileSync(page, 'export default () => <button />');
    writeFileSync(
      resolve(cwd, 'client/overrides/example/local.css'),
      'button {background: #ffeedd}',
    );
    const styles = check();
    expect(styles.status).toBe(1);
    expect(JSON.parse(styles.stdout)).toMatchObject({
      literals: ['client/overrides/example/local.css:1'],
      paintCount: { control: 1 },
    });
    writeFileSync(
      resolve(cwd, 'client/overrides/example/local.css'),
      '.sample:focus-visible {outline:1px solid var(--ring, color(display-p3 1 0 0))}\n.office-scene{--scene-unknown:#ffbd42}',
    );
    const fallback = check();
    expect(fallback.status).toBe(1);
    expect(JSON.parse(fallback.stdout)).toMatchObject({
      paintCount: { focus: 1, artwork: 1 },
      literals: [
        'client/overrides/example/local.css:1',
        'client/overrides/example/local.css:2',
      ],
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

it('B01.11 requires device scope before adding any desktop, plugin or redirected destination', () => {
  const script = resolve('scripts/inspect-office-surfaces.mjs');
  const cwd = mkdtempSync(resolve('node_modules/.surface-check-'));
  try {
    for (const dir of [
      'client/theme/themes',
      'docs/ai-office',
      'server',
      'shared',
    ])
      mkdirSync(resolve(cwd, dir), { recursive: true });
    const write = (path: string, source: string) =>
      writeFileSync(resolve(cwd, path), source);
    write(
      'client/theme/themes/surfaces.css',
      ':root { --ai-office-surface-page: var(--background) }',
    );
    const setPolicy = (deviceScope?: string) =>
      write(
        'docs/ai-office/CODING06.json',
        JSON.stringify({
          uiReview: {
            views: [
              {
                id: 'K12-ADMIN',
                deviceScope,
                roots: ['client/routes.ts'],
                routes: ['/settings', '/settings/users'],
              },
            ],
          },
        }),
      );
    const errors = () => {
      const result = spawnSync(
        process.execPath,
        [script, '--strict', '--summary', '--impact', 'client/routes.ts'],
        { cwd, encoding: 'utf8' },
      );
      const { deviceErrors } = JSON.parse(result.stdout) as {
        deviceErrors: string[];
      };
      expect(result.status).toBe(deviceErrors.length ? 1 : 0);
      return deviceErrors.join(' ');
    };
    const declaration =
      "export const pages=[{path:'/settings',componentLoader:load,children:[{path:'users',componentLoader:load}]}]";
    write('client/routes.ts', declaration);
    setPolicy();
    expect(errors()).toContain('invalid device scope');
    setPolicy('isolated-chat');
    expect(errors()).toContain('invalid device scope');
    setPolicy('desktop-only');
    expect(errors()).toBe('');
    write('client/routes.ts', declaration.replace("'users'", "'future'"));
    expect(errors()).toContain('/settings/future');
    write('client/routes.ts', declaration.replace("'users'", 'externalPath'));
    expect(errors()).toContain('dynamic route');
    write('client/routes.ts', declaration);
    write(
      'client/plugins.ts',
      "import newPlugin from '@nocobase/app-plugin-future/client'; newPlugin()",
    );
    expect(errors()).toContain('unassigned plugin');
    write('client/plugins.ts', '');
    write(
      'client/route-overrides.ts',
      "export const item={routeId:'example:future',componentLoader:load}",
    );
    expect(errors()).toContain('unassigned override');
    write('client/route-overrides.ts', '');
    write('client/index.tsx', 'export const desktop=window.innerWidth>768;');
    write(
      'server/office-device.ts',
      "const allow=request.headers.get('user-agent');",
    );
    expect(errors().split('device heuristic')).toHaveLength(3);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30000);

it('B01.11 resolves the current shell, chat, legacy and plugin consumers in strict mode', () => {
  const result = spawnSync(
    process.execPath,
    [
      resolve('scripts/inspect-office-surfaces.mjs'),
      '--strict',
      '--summary',
      '--impact',
      'client/index.tsx',
      'client/routes.ts',
      'client/plugins.ts',
      'client/route-overrides.ts',
      'client/pages/crm-legacy-redirect.tsx',
      'client/office-entry.tsx',
      'client/office-chat/index.tsx',
    ],
    { encoding: 'utf8' },
  );
  const summary = JSON.parse(result.stdout) as {
    deviceErrors: string[];
    impact: {
      affected: string[];
      routes: string[];
      unassigned: string[];
      unresolved: string[];
    };
  };
  expect(summary.deviceErrors).toEqual([]);
  expect(summary.impact.affected).toHaveLength(36);
  expect(summary.impact.routes).toHaveLength(101);
  expect(summary.impact.unassigned).toEqual([]);
  expect(summary.impact.unresolved).toEqual([]);
  expect(result.status).toBe(0);
}, 60000);
