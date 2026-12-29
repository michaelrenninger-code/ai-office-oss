import { expect, test } from '@playwright/test';
import { inspectTextContrast } from './office-text-contrast.js';

test('measures letters on gradients after transitions and retains uncertain paint', async ({
  page,
}) => {
  await page.setContent(`<style>
body{font:16px sans-serif}
p{background:linear-gradient(to right,#fff,#eee);color:#333;transition:all .8s}
input{background:radial-gradient(#fff,#ddd)}
input::placeholder{color:#999}
</style>
<p>Transition</p>
<p style="color:#aaa">Too faint</p>
<p style="background:linear-gradient(white,white);color:white">Invisible</p>
<p style="opacity:.5">Transparent group</p>
<input placeholder="Faint hint">
`);
  const result = await inspectTextContrast(page);
  expect(result.checkedGradients).toBe(3);
  expect(result.skippedGradients).toBe(2);
  expect(result.failures).toHaveLength(2);
  expect(
    result.failures.every(
      (f) => f.source === 'gradient' && f.contrast < f.minimum,
    ),
  ).toBe(true);
  expect(JSON.stringify(result)).not.toContain('Faint hint');
  expect(
    await page
      .locator('p')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
  ).toBe('0.8s');
});
