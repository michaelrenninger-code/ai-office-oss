// C_WIDTHS=390,1280 C_VIEWS=reassign pnpm exec tsx tests/playwright/c-profile.mts
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';

export async function checkReassignment(
  page: Page,
  width: number,
  withRole = false,
  dir?: string,
  linked = false,
) {
  const press = async (element: Locator) => {
    await expect(element).toBeEnabled();
    if (width < 1024) return element.tap();
    await element.focus();
    await expect(element).toBeFocused();
    await element.press('Enter');
  };
  const opener = page.getByRole('button', {
    name: 'Zugeordnete Mails',
    exact: true,
  });
  const dialog = page.getByRole('dialog');
  const button = (name: string) =>
    dialog.getByRole('button', { name, exact: true });
  const source = dialog.getByRole('combobox', { name: 'Bisheriges Profil' });
  const stats = page.locator('body');
  const fit = async () => {
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    const bounds = await dialog.boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
  };
  const review = async (target: string) => {
    await press(button('Profil ändern'));
    const select = dialog.getByRole('combobox', { name: 'Neues Profil' });
    await expect(select).not.toContainText('Planung');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    if (withRole && target === 'target-0') {
      await press(
        dialog.getByRole('button', { name: /Vorherige Zuordnung auswählen/ }),
      );
      await expect(button('Profilwechsel prüfen')).toBeFocused();
      await expect(select).toContainText('Planung 0');
    } else {
      if (width < 1024) await press(select);
      else await select.press('ArrowDown');
      await expect(page.getByRole('option', { name: /Vorschlag/ })).toHaveCount(
        1,
      );
      await press(
        page.getByRole('option', {
          name: new RegExp('Planung ' + target.slice(-1)),
        }),
      );
      await expect(page.getByRole('listbox')).toHaveCount(0);
      if (withRole) {
        await expect(button('Profilwechsel prüfen')).toBeDisabled();
        const roles = dialog.getByRole('combobox', {
          name: 'Rolle im neuen Profil',
        });
        await dialog
          .getByRole('searchbox', { name: /Auswahl filtern/ })
          .fill('prüfung 64');
        await press(roles);
        await expect(
          page.getByRole('option', { name: /Vertragsprüfung/ }),
        ).toHaveCount(1);
        await press(page.getByRole('option', { name: /Vertragsprüfung 64 / }));
        if (linked) {
          await expect(page.getByRole('listbox')).toHaveCount(0);
          await expect(button('Profilwechsel prüfen')).toBeDisabled();
          await press(
            dialog.getByRole('combobox', {
              name: 'Kontaktart im neuen Profil',
            }),
          );
          await expect(
            page.getByRole('option', { name: 'Einkauf' }),
          ).toHaveCount(0);
          await press(
            page.getByRole('option', { name: 'Vertrieb', exact: true }),
          );
          await expect(page.getByRole('listbox')).toHaveCount(0);
          await expect(button('Profilwechsel prüfen')).toBeDisabled();
          await press(
            dialog.getByRole('combobox', { name: 'Firmenart im neuen Profil' }),
          );
          await expect(
            page.getByRole('option', { name: 'Lieferant' }),
          ).toHaveCount(0);
          await press(page.getByRole('option', { name: 'Kunde', exact: true }));
        }
      }
    }
    await press(button('Profilwechsel prüfen'));
    await expect(button('Mail neu zuordnen')).toBeVisible();
    if (linked) {
      await expect(dialog.getByText('Firma · Beispielwerk Nord')).toBeVisible();
      await expect(dialog.getByText('Kontakt · Kim Beispiel')).toBeVisible();
      await expect(dialog.getByText('Firmenart · Kunde')).toHaveCount(2);
      await expect(dialog.getByText('Kontaktart · Vertrieb')).toHaveCount(2);
    }
    await expect(dialog.getByText(/keine Kopie erstellt/)).toBeVisible();
    await fit();
    if (withRole && dir && target === 'target-0')
      await page.screenshot({
        path: join(
          dir,
          (linked ? 'linked-return-' : 'role-return-') + width + '.png',
        ),
      });
  };
  await press(opener);
  if (width >= 1024) {
    await source.press('ArrowDown');
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(
      page.getByRole('listbox').locator('[role=option]:focus'),
    ).toHaveCount(1);
    await page.keyboard.press('End');
    await expect(
      page.getByRole('option', { name: /^Planung 2 / }),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(source).toBeFocused();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  }
  await press(source);
  await press(page.getByRole('option', { name: /^Planung 0 / }));
  await review('target-1');
  await press(button('Wechsel abbrechen'));
  await expect(source).toContainText('Planung 0');
  await expect(stats).toHaveAttribute('data-moves', '0');
  await expect(dialog.getByText('Muster im Dezember')).toHaveCount(1);
  await review('target-1');
  await press(button('Mail neu zuordnen'));
  await expect(
    dialog.getByText(/Mail neu zugeordnet · Planung 1/),
  ).toBeVisible();
  await expect(source).toContainText('Planung 1');
  await press(button('Originalnachricht öffnen'));
  await expect(dialog.getByText('Originaltext Dezember')).toBeVisible();
  await expect(stats).toHaveAttribute('data-original', 'a/mail/r2/target-1');
  await fit();
  await press(button('Zurück'));
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await press(opener);
  await press(source);
  await press(page.getByRole('option', { name: /^Planung 0 / }));
  await expect(dialog.getByText('Kein Eintrag verfügbar.')).toBeVisible();
  await press(source);
  await press(page.getByRole('option', { name: /^Planung 1 / }));
  await review('target-0');
  await press(button('Mail neu zuordnen'));
  await expect(dialog.getByRole('alert')).toContainText('nicht verfügbar');
  await expect(button('Mail neu zuordnen')).toHaveCount(0);
  await expect(dialog.getByText('Muster im Dezember')).toHaveCount(0);
  await expect(stats).toHaveAttribute('data-moves', '1');
  await expect(stats).toHaveAttribute('data-reviews', '3');
  await press(button('Zurück'));
  await expect(opener).toBeFocused();
}

export async function checkGroupReassignment(
  page: Page,
  width: number,
  dir?: string,
  rule = false,
  shared = false,
) {
  const dialog = page.getByRole('dialog');
  const press = async (locator: Locator) =>
    width < 1024 ? locator.tap() : locator.press('Enter');
  const button = (name: string) =>
    dialog.getByRole('button', { name, exact: true });
  const approve = async () => {
    if (!rule) return;
    const check = dialog.getByRole('checkbox', {
      name: 'Absenderregel ins Zielprofil übernehmen',
    });
    await expect(check).not.toBeChecked();
    await expect(button('Profilwechsel prüfen')).toBeDisabled();
    if (width < 1024) await check.tap();
    else await check.press('Space');
    await expect(check).toBeChecked();
    if (shared) {
      const keep = dialog.getByRole('checkbox', {
        name: 'Bestehende Freigaben beibehalten',
      });
      await expect(keep).not.toBeChecked();
      await expect(button('Profilwechsel prüfen')).toBeDisabled();
      if (width < 1024) await keep.tap();
      else await keep.press('Space');
      await expect(keep).toBeChecked();
    }
    await expect(button('Profilwechsel prüfen')).toBeEnabled();
  };
  const submit = button(
    shared
      ? 'Wechsel mit Regel und Freigaben bestätigen'
      : rule
        ? '31 Mails und Regel übertragen'
        : 'Alle 31 Mails neu zuordnen',
  );
  const group = button('Gruppe wechseln · 31 Mails');
  const choose = async (name: string, index: number) => {
    const picker = dialog.getByRole('combobox', { name });
    await press(picker);
    await press(
      page.getByRole('option', { name: new RegExp('^Planung ' + index + ' ') }),
    );
    await expect(page.getByRole('listbox')).toHaveCount(0);
  };
  const opener = page.getByRole('button', {
    name: 'Zugeordnete Mails',
    exact: true,
  });
  await press(opener);
  await choose('Bisheriges Profil', 0);
  await expect(group).toHaveCount(1);
  const filter = dialog.getByRole('searchbox', {
    name: 'Betreff, Absender oder Adresse suchen',
  });
  if (rule) {
    await expect(
      dialog.getByText('Folgeauftrag Nummer 25', { exact: true }),
    ).toHaveCount(0);
    await press(button('Weitere Nachrichten laden'));
    await expect(
      dialog.getByText('Folgeauftrag Nummer 25', { exact: true }),
    ).toBeVisible();
    await filter.fill('Auftrag 31');
    await expect(dialog.getByText(/^Auftrag 31 ·/)).toBeVisible();
    await expect(
      dialog.getByText('Passende Einträge · 1', { exact: true }),
    ).toBeVisible();
  }
  await press(group);
  await press(button('Originale prüfen · 31'));
  const search = dialog.getByRole('searchbox', {
    name: 'Betreff in der Gruppe suchen',
  });
  await search.fill('Auftrag 31');
  await expect(dialog.getByText('1 / 31', { exact: true })).toBeVisible();
  await press(button('Originalnachricht öffnen'));
  await expect(dialog.getByText('Einzelansicht message-31')).toBeVisible();
  await press(button('Originalnachricht schließen'));
  if (rule) {
    await press(button('Originale prüfen · 31'));
    await press(button('Automatisch zugeordnete Mails · 65'));
    await dialog
      .getByRole('searchbox', { name: 'Automatische Zuordnungen durchsuchen' })
      .fill('Nummer 65');
    await press(button('Originalnachricht öffnen'));
    await expect(dialog.getByText('Einzelansicht auto-64')).toBeVisible();
    await press(button('Originalnachricht schließen'));
    await press(button('Automatisch zugeordnete Mails · 65'));
  }
  if (shared) {
    await press(button('Profile mit Zugriff · 38'));
    await dialog
      .getByRole('searchbox', { name: 'Freigaben durchsuchen' })
      .fill('Servicebereich 38');
    await expect(dialog.getByText('1 / 38', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Freigegebene Anhänge · 2')).toBeVisible();
    await press(button('Originale prüfen · 1'));
    await press(button('Originalnachricht öffnen'));
    await expect(dialog.getByText('Einzelansicht message-07')).toBeVisible();
    await press(button('Originalnachricht schließen'));
    await press(button('Profile mit Zugriff · 38'));
  }
  await choose('Neues Profil', 1);
  await approve();
  await press(button('Profilwechsel prüfen'));
  await expect(
    dialog.getByRole('heading', { name: 'Gemeinsam zugeordnet · 31 Mails' }),
  ).toBeFocused();
  await expect(submit).toBeEnabled();
  await expect(dialog.getByRole('searchbox')).toHaveCount(0);
  await expect
    .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  if (dir)
    await page.screenshot({
      path: join(
        dir,
        (shared ? 'share-' : rule ? 'rule-' : 'group-') + width + '.png',
      ),
    });
  await press(button('Wechsel abbrechen'));
  await expect(group).toBeFocused();
  if (rule) await expect(filter).toHaveValue('Auftrag 31');
  await expect(page.locator('body')).toHaveAttribute('data-moves', '0');
  await press(group);
  await choose('Neues Profil', 1);
  await approve();
  await press(button('Profilwechsel prüfen'));
  await press(submit);
  await expect(
    dialog.getByText(
      shared
        ? /Zuordnung und Regel übertragen, Freigaben erhalten · Planung 1/
        : rule
          ? /Zuordnung und Regel übertragen · Planung 1/
          : /Gruppe neu zugeordnet · Planung 1/,
    ),
  ).toBeVisible();
  await press(group);
  await press(
    dialog.getByRole('button', { name: /Vorherige Zuordnung auswählen/ }),
  );
  await approve();
  await press(button('Profilwechsel prüfen'));
  await press(submit);
  await expect(
    dialog.getByText(
      shared
        ? /Zuordnung und Regel übertragen, Freigaben erhalten · Planung 0/
        : rule
          ? /Zuordnung und Regel übertragen · Planung 0/
          : /Gruppe neu zugeordnet · Planung 0/,
    ),
  ).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-moves', '2');
  await press(button('Zurück'));
  await expect(opener).toBeFocused();
}
