import { expect } from '@playwright/test';
import { languageModelOf } from '../setup/model-fake.js';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    const request = 'Rename this task to Local review';
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const prompts: string[] = [];
    const model = languageModelOf(
      { model: 'synthetic-review' },
      async (call) => {
        prompts.push(call.prompt);
        return JSON.stringify({ name: 'Local review' });
      },
    );
    await page.exposeFunction('localModel', async (goal: string) => {
      const response = await model.doGenerate({
        prompt: [{ role: 'user', content: [{ type: 'text', text: goal }] }],
      });
      const answer = response.content[0];
      if (answer.type !== 'text') throw Error('Missing fixture response');
      return JSON.parse(answer.text);
    });
    const calls = () =>
      page.evaluate(
        () =>
          Reflect.get(window, 'calls') as {
            ok: boolean;
            path: string;
            method: string;
          }[],
      );
    try {
      for (const mode of ['stale', 'accept']) {
        prompts.length = 0;
        await mount('/ablaeufe?workspace&simulation=' + mode);
        await page
          .locator('section.launch [data-control-id=new]')
          .first()
          .click();
        await page.locator('#guide-name').fill('Before review');
        await button('Send · Use name').click();
        await page.locator('#guide-search').fill(request);
        await button('Clarify with model').click();
        await expect(button('Confirm model request')).toBeVisible();
        expect(prompts).toEqual([]);
        await button('Confirm model request').click();
        const apply = button('Apply checked change to draft');
        await expect(apply).toBeEnabled();
        expect(prompts).toEqual([request]);
        await expect(page.locator('#flow-name')).toHaveValue('Before review');
        await apply.click();
        if (mode === 'stale')
          await expect(
            page.getByText(
              'Access or version changed. Reopen the current version.',
            ),
          ).toBeVisible();
        await button('Manual').click();
        await expect(
          page.getByRole('textbox', { name: 'Bezeichnung' }),
        ).toHaveValue(mode === 'stale' ? 'Before review' : 'Local review');
        expect(prompts).toEqual([request]);
        const log = await calls();
        expect(log.filter((c) => !c.ok)).toEqual([]);
        expect(
          log.filter((c) => c.method !== 'GET').map((c) => c.path),
        ).toEqual([
          'systemSettings/officeFlows/proposal/develop',
          'systemSettings/officeFlows/proposal/develop',
          'systemSettings/officeFlows/proposal',
        ]);
        console.log(width, mode, 'simulation ok');
      }
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(-1400),
        await calls(),
      );
      throw e;
    }
  },
);
