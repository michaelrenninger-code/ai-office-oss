export default async function ({ page }) {
  page.setDefaultTimeout(11000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/api/crm/'))
      errors.push(String(r.status()));
  });
  await page
    .getByRole('button', { name: /^Ansicht/ })
    .first()
    .click();
  await page.getByPlaceholder('Name der Ansicht').fill('Meine Testansicht');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await page.getByText('Meine Testansicht', { exact: true }).click();
  await page
    .getByRole('button', { name: /^Ansicht/ })
    .first()
    .waitFor();
  if (errors.length) throw Error(errors.join(','));
}
