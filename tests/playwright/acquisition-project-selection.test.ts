import { expect, test, type Page } from '@playwright/test';
import { summarizeCompany } from '../../server/providers/crm/acquisition-model.js';
import { origin, serveSurface } from './acquisition-areas-browser.mjs';

const projectA = '00000000-0000-4000-8000-000000000001';
const projectB = '00000000-0000-4000-8000-000000000002';
const profileId = '00000000-0000-4000-8000-000000000003';
const secondProfile = '00000000-0000-4000-8000-000000000008';
const companyId = '00000000-0000-4000-8000-000000000004';
const taskId = '00000000-0000-4000-8000-000000000005';
const mandate = 'pruefung';
const logo =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=';
const activeLogo = (page: Page) =>
  page.locator('.workspace-choice [data-slot="input-group"] img');
const chat = (page: Page, name: string) =>
  page.getByRole('button', { name: 'Fachchat · ' + name });
const company = summarizeCompany(
  {
    id: companyId,
    name: 'Gemeinsame Firma',
    industry: 'Hydraulik',
    description: '',
  },
  [],
  [],
  [],
);

const href = (projectId?: string, acquisitionView = 'list') =>
  origin +
  '/kaltakquise?' +
  new URLSearchParams({
    user: 'reader',
    ...(projectId ? { projectId } : {}),
    acquisitionView,
  });

const search = (page: Page) =>
  page.getByRole('textbox', {
    name: 'Unternehmen, Kontakt oder Quelllabel suchen',
  });
const project = (page: Page) =>
  page.getByRole('combobox', { name: 'Kaltakquiseprojekt' });
const workProfile = (page: Page) =>
  page.getByRole('combobox', { name: 'Arbeitsprofil' });
async function choose(page: Page, name: string) {
  await workProfile(page).click();
  await workProfile(page).fill(name);
  await page.getByRole('option', { name, exact: true }).click();
}

test('labels the unassigned slice and links only to authorized inventory', async ({
  context,
}) => {
  await context.route('**/*', async (route) => {
    if (await serveSurface(route)) return;
    const url = new URL(route.request().url());
    const json = (data: unknown) => route.fulfill({ json: { data } });
    if (url.pathname === '/api/authorization/permissions')
      return json({ unrestricted: false, permissions: [] });
    if (url.pathname === '/api/workspace/accessRevision') return json('1');
    if (url.pathname === '/api/workspace/acquisition/projects')
      return json({ profiles: [], projects: [], canManage: false });
    if (url.pathname === '/api/workspace/acquisition') {
      if (url.searchParams.get('timeline')) return json([]);
      const current = url.searchParams.get('mandate') === '' ? '' : 'demometal';
      return json({
        active: current,
        mandates: [{ slug: 'demometal', label: 'DEMOMETAL', programIndustries: [] }],
        nativeInventory: true,
        contactsKnown: true,
        rows: [],
        opportunities: [],
        importEnabled: false,
        sample: false,
        pipelineKnown: true,
      });
    }
    return route.fulfill({ status: 404 });
  });
  const a = await context.newPage();
  await a.goto(origin + '/kaltakquise?user=reader');
  const mandate = a.getByRole('combobox', { name: 'Mandat' });
  await expect(mandate).toHaveValue('DEMOMETAL');
  await mandate.click();
  await mandate.fill('Ohne Mandatszuordnung');
  await a.getByRole('option', { name: 'Ohne Mandatszuordnung' }).click();
  await expect(mandate).toHaveValue('Ohne Mandatszuordnung');
  await expect(
    a.getByText('DEMOMETAL und andere Mandate sind ausgeblendet.', { exact: false }),
  ).toBeVisible();
  await expect(a.getByRole('link', { name: 'Unternehmen' })).toHaveAttribute(
    'href',
    '/companies',
  );
  await expect(a.getByRole('link', { name: 'Kontakte' })).toHaveAttribute(
    'href',
    '/contacts',
  );
  const limited = await context.newPage();
  await limited.goto(origin + '/kaltakquise?user=no-contacts&mandate=');
  await expect(
    limited.getByRole('link', { name: 'Unternehmen' }),
  ).toHaveAttribute('href', '/companies');
  await expect(limited.getByRole('link', { name: 'Kontakte' })).toHaveCount(0);
});

test('keeps acquisition profile routes, filters and delayed evidence separate per browser tab', async ({
  context,
}) => {
  let revoked = false;
  let renamed = false;
  let missingRoom = false;
  let delayA = false;
  let releaseA: (() => void) | undefined;
  let waitForA: (() => void) | undefined;
  const startedA = new Promise<void>((resolve) => {
    waitForA = resolve;
  });
  let readCount = 0;
  await context.route('**/*', async (route) => {
    if (await serveSurface(route)) return;
    const url = new URL(route.request().url());
    const selected = url.searchParams.get('projectId');
    const json = (data: unknown) => route.fulfill({ json: { data } });
    if (url.pathname === '/api/workspace/accessRevision')
      return json(revoked ? '2' : '1');
    if (url.pathname === '/api/workspace/acquisition/projects')
      return json({
        profiles: [
          {
            id: profileId,
            name: renamed ? 'DEMOMETAL Nord' : 'DEMOMETAL',
            mandate,
            logo,
          },
          { id: secondProfile, name: 'DEMOPOLY', mandate, logo },
        ],
        projects: [
          ...(!revoked
            ? [
                {
                  id: projectA,
                  name: renamed ? 'Projekt Nord' : 'Projekt A',
                  profileId,
                  mandate,
                  revision: renamed ? 2 : 1,
                  status: 'active',
                  logo,
                },
              ]
            : []),
          {
            id: projectB,
            name: 'Projekt B',
            logo,
            profileId: secondProfile,
            mandate,
            revision: 1,
            status: 'active',
          },
        ],
        canManage: false,
      });
    if (url.pathname === '/api/workspace')
      return json({ settingsAccess: true });
    if (url.pathname === '/api/officeChat') {
      if (missingRoom) return json({ chats: [] });
      return json({
        chats: [
          {
            id: 'general',
            kind: 'general',
            name: 'AI Office',
            profile: 'Vertrieb',
          },
          ...(!revoked
            ? [
                {
                  id: renamed ? 'a2' : 'a1',
                  kind: 'specialist',
                  name: 'Angebot',
                  profile: 'Vertrieb',
                  projectId: projectA,
                  projectName: renamed ? 'Projekt Nord' : 'Projekt A',
                  workspaceRevision: renamed ? 2 : 1,
                },
              ]
            : []),
          {
            id: 'b1',
            kind: 'specialist',
            name: 'Material',
            profile: 'Vertrieb',
            projectId: projectB,
            projectName: 'Projekt B',
            workspaceRevision: 1,
          },
        ],
      });
    }
    if (url.pathname === '/api/officeChat/history') {
      const { id } = route.request().postDataJSON();
      return json({
        messages: [
          {
            id: id + '-answer',
            role: 'assistant',
            text:
              id === 'b1' ? 'Freigegebene Antwort B' : 'Freigegebene Antwort A',
          },
        ],
      });
    }
    if (url.pathname === '/api/workspace/acquisition') {
      if (revoked && selected === projectA)
        return route.fulfill({ status: 403 });
      if (url.searchParams.get('timeline')) {
        if (selected === projectA && delayA) {
          delayA = false;
          await new Promise<void>((resolve) => {
            releaseA = resolve;
            waitForA?.();
          });
        }
        if (!selected) return json([]);
        return json([
          {
            id: selected,
            companyId,
            companyName: company.name,
            title: selected === projectA ? 'Beleg A' : 'Beleg B',
            at: '2026-12-29',
            kind: 'DETAIL',
            detail: '',
            summary: '',
            labels: [],
            people: [],
            hints: [],
            proof: 'Testbeleg',
          },
        ]);
      }
      readCount++;
      return json({
        active: mandate,
        mandates: [{ slug: mandate, label: 'Prüfmandat' }],
        contactsKnown: true,
        rows: selected === projectA || selected === projectB ? [company] : [],
        opportunities: [],
        projectTasks:
          selected === projectA
            ? [
                {
                  id: taskId,
                  name: 'Rückruf planen',
                  companyId,
                  calendarDay: '2027-01-03',
                },
              ]
            : [],
        projectReports: selected === projectA ? ['Branchen'] : [],
        importEnabled: false,
        sample: false,
        pipelineKnown: true,
      });
    }
    if (url.pathname === '/api/authorization/permissions')
      return json({ unrestricted: false, permissions: [] });
    return route.fulfill({ status: 404 });
  });
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto(href(projectA));
  await b.goto(href(projectB));
  await expect(workProfile(a)).toHaveValue('DEMOMETAL');
  await expect(workProfile(b)).toHaveValue('DEMOPOLY');
  await expect(activeLogo(a)).toHaveAttribute('src', logo);
  await expect(activeLogo(b)).toHaveAttribute('src', logo);
  await workProfile(a).click();
  await workProfile(a).fill('DEMOPOLY');
  await expect(
    a.getByRole('option', { name: 'DEMOPOLY' }).locator('img'),
  ).toHaveAttribute('src', logo);
  await a.keyboard.press('Escape');
  await chat(a, 'Angebot').click();
  await expect(a.getByText('Freigegebene Antwort A')).toBeVisible();
  await expect(a.getByText('Freigegebene Antwort B')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await chat(b, 'Material').click();
  await expect(b.getByText('Freigegebene Antwort B')).toBeVisible();
  await expect(b.getByText('Freigegebene Antwort A')).toHaveCount(0);
  await b.keyboard.press('Escape');
  await expect(a.getByRole('tab', { name: 'Unternehmen' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(a.getByRole('link', { name: company.name })).toBeVisible();
  await a.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(
    a.getByRole('link', { name: 'Rückruf planen', exact: true }),
  ).toHaveAttribute(
    'href',
    new RegExp('^/tasks/' + taskId + '[?]acquisitionReturn='),
  );
  const calendar = a.getByRole('link', {
    name: 'Im Kalender öffnen · Rückruf planen',
  });
  const calendarUrl = new URL((await calendar.getAttribute('href'))!, origin);
  expect(calendarUrl.pathname).toBe('/tasks');
  expect(calendarUrl.searchParams.get('ids')).toBe(taskId);
  expect(calendarUrl.searchParams.get('day')).toBe('2027-01-03');
  expect(calendarUrl.searchParams.get('acquisitionReturn')).toContain(projectA);
  await a.keyboard.press('Escape');
  await search(a).fill('Gemeinsame');
  await search(b).fill('separat');
  await choose(a, 'DEMOPOLY');
  await expect(workProfile(a)).toHaveValue('DEMOPOLY');
  await expect(search(a)).toHaveValue('');
  await expect(chat(a, 'Angebot')).toHaveCount(0);
  await chat(a, 'Material').click();
  await expect(a.getByText('Freigegebene Antwort B')).toBeVisible();
  await expect(a.getByText('Freigegebene Antwort A')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(search(b)).toHaveValue('separat');
  await choose(a, 'DEMOMETAL');
  await expect(search(a)).toHaveValue('Gemeinsame');
  const native = a.getByRole('link', { name: company.name });
  const nativeUrl = new URL((await native.getAttribute('href'))!, origin);
  expect(nativeUrl.pathname).toBe('/companies/' + companyId);
  expect(nativeUrl.searchParams.get('acquisitionReturn')).toBe(
    '/kaltakquise?projectId=' +
      projectA +
      '&profileId=' +
      profileId +
      '&mandate=' +
      mandate +
      '&acquisitionView=list',
  );
  await native.click();
  await expect(
    a.getByRole('heading', { name: 'CRM-Ziel ' + companyId }),
  ).toBeVisible();
  await a.goBack();
  await expect(search(a)).toHaveValue('Gemeinsame');

  await a.getByRole('tab', { name: 'Auswertung' }).click();
  const reports = a.getByRole('group', { name: 'Auswertungen' });
  await expect(reports.getByRole('button')).toHaveCount(1);
  await expect(
    reports.getByRole('button', { name: 'Branchen' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await a.getByRole('button', { name: 'Ziel & Frist' }).click();
  await choose(a, 'DEMOPOLY');
  await expect(a.getByRole('status')).toHaveText(
    'Schließe zuerst die offene Eingabe, um das Arbeitsprofil zu wechseln.',
  );
  await expect(a).toHaveURL(new RegExp('projectId=' + projectA));
  await a.getByRole('button', { name: 'Schließen', exact: true }).click();

  delayA = true;
  await a.getByRole('tab', { name: 'Verlauf' }).click();
  await startedA;
  await choose(a, 'DEMOPOLY');
  await expect(a.getByText('Beleg B')).toBeVisible();
  releaseA?.();
  await expect(a.getByText('Beleg A')).toHaveCount(0);
  await expect(b.getByRole('tab', { name: 'Unternehmen' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  renamed = true;
  await a.reload();
  await choose(a, 'DEMOMETAL Nord');
  await expect(a.getByText('Beleg A')).toBeVisible();
  await expect(a).toHaveURL(new RegExp('projectId=' + projectA));
  revoked = true;
  await a.getByRole('button', { name: 'Aktualisieren', exact: true }).click();
  await expect(a.getByRole('alert')).toHaveText(
    'Für dieses Arbeitsprofil ist die Kaltakquise nicht verfügbar.',
  );
  await expect(a.getByText('Beleg A')).toHaveCount(0);
  await expect(chat(a, 'Angebot')).toHaveCount(0);
  await expect(b).toHaveURL(new RegExp('projectId=' + projectB));

  await a.goto(href());
  await expect(a.getByRole('status')).toHaveText('Arbeitsprofil wählen');
  await expect(a.getByRole('link', { name: company.name })).toHaveCount(0);
  missingRoom = true;
  const manager = await context.newPage();
  const managementUrl = new URL(href(projectB));
  managementUrl.searchParams.set('user', 'manager');
  await manager.goto(managementUrl.toString());
  await expect(
    manager.getByRole('link', { name: 'Fachchat einrichten' }),
  ).toHaveAttribute('href', '/ablaeufe?profile=' + secondProfile);
  expect(readCount).toBeGreaterThan(2);
});

test('opens each profile directly and refuses mixed or private bookmarks', async ({
  context,
}) => {
  const other = '00000000-0000-4000-8000-000000000006';
  const privateId = '00000000-0000-4000-8000-000000000007';
  const profiles = [
    { id: profileId, name: 'DEMOMETAL', mandate },
    { id: other, name: 'DEMOPOLY', mandate },
    { id: privateId, name: 'Privat', mandate: '' },
  ];
  let needsReview = false;
  const reads: string[] = [];
  const picker: string[] = [];
  await context.route('**/*', async (route) => {
    if (await serveSurface(route)) return;
    const url = new URL(route.request().url());
    const json = (data: unknown) => route.fulfill({ json: { data } });
    if (url.pathname === '/api/workspace/accessRevision') return json('1');
    if (url.pathname === '/api/authorization/permissions')
      return json({ unrestricted: false, permissions: [] });
    if (url.pathname === '/api/workspace')
      return json({ settingsAccess: false });
    if (url.pathname === '/api/officeChat') return json({ chats: [] });
    const p = url.searchParams.get('profileId');
    const chosen = url.searchParams.get('projectId');
    if (url.pathname === '/api/workspace/acquisition/projects') {
      picker.push(url.searchParams.get('picker') ?? '');
      if (needsReview)
        return json({
          canManage: false,
          profiles: [],
          projects: [],
          profileRequired: true,
          needsReview: true,
        });
      // Deliberately return an over-broad catalog to exercise the UI boundary.
      return json({
        canManage: false,
        profiles,
        projects: [
          {
            id: projectA,
            name: 'Metall',
            profileId,
            mandate,
            status: 'active',
            revision: 1,
          },
          {
            id: projectB,
            name: 'Kunststoff',
            profileId: other,
            mandate,
            status: 'active',
            revision: 1,
          },
          {
            id: privateId,
            name: 'Persönlich',
            profileId: privateId,
            mandate: '',
            status: 'active',
            revision: 1,
          },
        ],
      });
    }
    if (url.pathname === '/api/workspace/acquisition') {
      reads.push([p, chosen].join('/'));
      if (url.searchParams.get('timeline')) return json([]);
      const row = {
        ...company,
        name: chosen === projectA ? 'Firma Metall' : 'Firma Kunststoff',
      };
      return json({
        active: mandate,
        mandates: [{ slug: mandate, label: 'Prüfmandat' }],
        contactsKnown: true,
        rows: [row],
        opportunities: [],
        importEnabled: false,
        sample: false,
        pipelineKnown: true,
      });
    }
    return route.fulfill({ status: 404 });
  });
  const a = await context.newPage();
  const profile = a.getByRole('combobox', { name: 'Arbeitsprofil' });
  await a.goto(href());
  await expect(profile).toBeVisible();
  await expect(project(a)).toHaveCount(0);
  await profile.click();
  await expect(a.getByRole('option', { name: 'Privat' })).toHaveCount(0);
  await a.getByRole('option', { name: 'DEMOMETAL' }).click();
  await expect(profile).toHaveValue('DEMOMETAL');
  await expect(project(a)).toHaveCount(0);
  await a.getByRole('tab', { name: 'Unternehmen' }).click();
  await expect(a.getByRole('link', { name: 'Firma Metall' })).toBeVisible();
  await search(a).fill('Metall');
  await profile.click();
  await profile.fill('DEMOPOLY');
  await a.getByRole('option', { name: 'DEMOPOLY' }).click();
  await expect(profile).toHaveValue('DEMOPOLY');
  await expect(project(a)).toHaveCount(0);
  await expect(search(a)).toHaveValue('');
  await expect(a.getByText('Firma Metall')).toHaveCount(0);
  await a.getByRole('tab', { name: 'Unternehmen' }).click();
  await expect(a.getByRole('link', { name: 'Firma Kunststoff' })).toBeVisible();
  const before = reads.length;
  for (const suffix of [
    projectA + '&profileId=' + other,
    projectA + '&profileId=' + profileId + '&mandate=other',
    privateId + '&profileId=' + privateId,
  ]) {
    await a.goto(href() + '&projectId=' + suffix);
    await expect(a.getByRole('alert')).toHaveText(
      'Für dieses Arbeitsprofil ist die Kaltakquise nicht verfügbar.',
    );
    await expect(a.getByText('Firma Metall')).toHaveCount(0);
    await expect(a.getByText('Firma Kunststoff')).toHaveCount(0);
  }
  needsReview = true;
  await a.goto(href());
  await expect(a.getByRole('status')).toContainText('nicht eindeutig');
  await expect(project(a)).toHaveCount(0);
  await expect(profile).toHaveCount(0);
  expect(reads).toHaveLength(before);
  expect([...new Set(reads)]).toEqual([
    profileId + '/' + projectA,
    other + '/' + projectB,
  ]);
  expect([...new Set(picker)]).toEqual(['1']);
});
