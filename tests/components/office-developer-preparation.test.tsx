import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { DeveloperPreparation } from '../../client/pages/settings/office-developer-preparation.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import {
  formulaOptions,
  draftFormula,
} from '../../client/pages/settings/office-formula-model.js';
import type {
  Column,
  NativeFormulaOperand,
} from '../../client/pages/settings/use-office-profile.js';
import type { PreparationCommand } from '../../server/providers/crm/office-developer-preparation.js';
import type { Unit } from '../../server/providers/crm/office-measure.js';
import metadata from '../../package.json' with { type: 'json' };
import {
  chooseTransferOption,
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';

const goal = 'Prepare a mass field for the packing review.';
const questionId = 'a'.repeat(64);
const proof = 'b'.repeat(64);
const fields = [
  measureColumn('76a671df-c2ed-4db4-b6c0-6535d4fb2ad8', 'Net mass', 'kg'),
  measureColumn('25a55742-db98-4a05-8b2f-fcbf30267faa', 'Crate mass', 't'),
];
const destination = {
  id: 'profile:75430269-256a-4803-97cc-e4f42c422f49',
  label: 'Packing',
};
const secondary = {
  id: 'profile:9785e39e-a86a-426b-bb65-757c71b20245',
  label: 'Receiving',
};
const unqualified = {
  id: 'profile:b540676b-9992-4237-9c71-00dff7211d52',
  label: 'Notes',
};

function measureColumn(id: string, name: string, unit: Unit): Column {
  const { formula: _formula, ...options } = formulaOptions(
    undefined,
    draftFormula,
  );
  return {
    id,
    name,
    type: 'Dezimalzahl',
    read: true,
    write: false,
    options: {
      ...options,
      measure: { version: 1, original: unit, display: unit, precision: 3 },
    },
  };
}

async function showPreparation(
  formulaTables: {
    id: string;
    fields: Column[];
    native?: NativeFormulaOperand[];
  }[],
) {
  const version = fresh('automation');
  const user = userEvent.setup();
  const commands: PreparationCommand[] = [];
  const question = {
    phase: 'question',
    kind: 'field',
    questionId,
    existing: [],
    saved: [],
    targets: [destination, secondary, unqualified],
    choices: [{ id: 'Text', label: 'Text' }],
    formulaTables,
  };
  const session = { data: { user: { id: 'synthetic-designer' } } };
  let saved:
    Extract<PreparationCommand, { action: 'accept' }>['changes'] | undefined;
  await renderWithApp(
    <DeveloperPreparation
      version={version}
      goal={goal}
      context='fixture-context'
      available={{ field: true, agent: false }}
      busy={false}
      onOpen={vi.fn()}
    />,
    {
      application: { namespace: metadata.name, resources: enUS },
      locale: 'en-US',
      fetch: answerApi(({ path, json }) => {
        if (path !== 'systemSettings/officeFlows/proposal/develop')
          throw new Error('Unexpected request');
        const { prepare } = json as { prepare: PreparationCommand };
        commands.push(prepare);
        const result = (preparation: object) => ({
          data: {
            version: 1,
            status: 'catalog',
            context: 'fixture-context',
            preparation,
          },
        });
        if (prepare.action === 'ask') return result(question);
        if (prepare.action === 'resume' && saved)
          return result({
            ...question,
            seed: { origin: prepare.origin, changes: saved },
          });
        if (
          (prepare.action !== 'preview' && prepare.action !== 'accept') ||
          prepare.changes.kind !== 'field' ||
          !prepare.changes.formula
        )
          throw new Error('Expected formula');
        const changes = prepare.changes;
        if (prepare.action === 'accept') saved = changes;
        return result({
          phase: prepare.action === 'accept' ? 'accepted' : 'preview',
          questionId,
          proof,
          profileId: version.definition.profileId,
          revision: 1,
          receipt:
            prepare.action === 'accept'
              ? {
                  revision: 1,
                  originalFlow: true,
                  flowRevision: version.revision,
                }
              : undefined,
          active: false,
          goal,
          criteria: changes.criteria,
          draft: {
            kind: 'field',
            table: destination,
            field: {
              id: '58bde95d-f5e1-4de4-98aa-991c9089ef77',
              name: changes.name,
              type: 'Formel',
              read: true,
              write: false,
              options: formulaOptions(undefined, prepare.changes.formula),
            },
          },
        });
      }),
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        } as never);
      },
    },
  );

  await user.click(
    screen.getByRole('button', { name: 'Prepare or reopen a field' }),
  );
  return { user, commands };
}

it('selects same-table formula operands, rejects incompatible units and reopens the inactive draft', async () => {
  const { user, commands } = await showPreparation([
    { id: destination.id, fields },
    {
      id: secondary.id,
      fields: [
        measureColumn(
          '1df07a67-d8ae-40b5-b181-295ddc0857bb',
          'Incoming mass',
          'kg',
        ),
      ],
    },
  ]);
  const target = await screen.findByRole('combobox', {
    name: 'Destination table',
  });
  expect(screen.getByRole('textbox', { name: 'Draft name' })).toHaveFocus();
  const type = screen.getByRole('combobox', { name: 'Data type' });
  const first = () => screen.getByRole('combobox', { name: 'First field' });
  const second = () => screen.getByRole('combobox', { name: 'Second field' });
  expect(
    (await openTransferSelect(user, type)).queryByRole('option', {
      name: 'Formula',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferOption(user, target, unqualified.label);
  expect(
    (await openTransferSelect(user, type)).queryByRole('option', {
      name: 'Formula',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferOption(user, target, destination.label);
  await chooseTransferOption(user, type, 'Formula');
  await chooseTransferValue(user, first(), fields[0].id);
  await chooseTransferOption(user, target, secondary.label);
  expect(first()).toHaveAttribute('data-value', '');
  expect(
    (await openTransferSelect(user, first())).queryByRole('option', {
      name: 'Net mass',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferOption(user, target, destination.label);
  await chooseTransferValue(user, first(), fields[0].id);
  await chooseTransferOption(user, type, 'Text');
  await chooseTransferOption(user, type, 'Formula');
  expect(first()).toHaveAttribute('data-value', '');

  await user.type(
    screen.getByRole('textbox', { name: 'Draft name' }),
    'Total mass',
  );
  await user.type(
    screen.getByRole('textbox', { name: /What makes/ }),
    'Use kilograms',
  );
  await chooseTransferValue(user, first(), fields[0].id);
  await chooseTransferValue(user, second(), fields[1].id);
  const check = screen.getByRole('button', { name: 'Check draft' });
  expect(check).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'The units are incompatible for this calculation.',
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Result unit' }),
    'kg',
  );
  expect(check).toBeEnabled();
  expect(commands.map(({ action }) => action)).toEqual(['ask']);
  await user.click(check);
  expect(await screen.findByText('Net mass')).toBeVisible();
  expect(
    screen.getByRole('heading', { name: /Checked proposal · profile/ }),
  ).toHaveFocus();
  expect(screen.getByText('Crate mass')).toBeVisible();
  expect(commands[1]).toMatchObject({
    action: 'preview',
    changes: {
      kind: 'field',
      table: destination.id,
      formula: { left: fields[0].id, right: fields[1].id, unit: 'kg' },
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Save inactive draft in this profile' }),
  );
  expect(
    await screen.findByText('Saved in this profile. The flow is unchanged.'),
  ).toBeVisible();
  expect(commands[2]).toMatchObject({ action: 'accept', confirm: true, proof });
  expect(
    screen.getByRole('heading', { name: /Inactive draft · profile/ }),
  ).toHaveFocus();

  await user.click(
    screen.getByRole('button', { name: 'Edit in original request' }),
  );
  expect(
    await screen.findByRole('combobox', { name: 'First field' }),
  ).toHaveAttribute('data-value', fields[0].id);
  expect(second()).toHaveAttribute('data-value', fields[1].id);
  expect(screen.getByRole('combobox', { name: 'Result unit' })).toHaveAttribute(
    'data-value',
    'kg',
  );
  expect(commands.map(({ action }) => action)).toEqual([
    'ask',
    'preview',
    'accept',
    'resume',
  ]);
});

it('prepares an inactive CRM formula from an allowed operand without previewing a native amount', async () => {
  const revenue = 'crm:companies.annualRevenue';
  const factor: Column = {
    id: 'b6f7778b-2e5a-4df1-94ec-e57c07aa02e8',
    name: 'Multiplier',
    type: 'Dezimalzahl',
    read: true,
    write: false,
  };
  const { user, commands } = await showPreparation([
    { id: destination.id, fields: [factor], native: [revenue] },
    { id: secondary.id, fields: [factor] },
  ]);
  const table = await screen.findByRole('combobox', {
    name: 'Destination table',
  });
  const type = screen.getByRole('combobox', { name: 'Data type' });
  const left = () => screen.getByRole('combobox', { name: 'First field' });
  await chooseTransferOption(user, table, secondary.label);
  await chooseTransferOption(user, type, 'Formula');
  expect(
    (await openTransferSelect(user, left())).queryByRole('option', {
      name: 'CRM company · Annual revenue',
    }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await chooseTransferOption(user, table, destination.label);
  const choices = await openTransferSelect(user, left());
  expect(
    choices.getByRole('option', { name: 'CRM company · Annual revenue' }),
  ).toBeVisible();
  expect(
    choices.queryByRole('option', { name: 'CRM opportunity · Amount' }),
  ).toBeNull();
  await user.keyboard('{Escape}');
  await user.type(
    screen.getByRole('textbox', { name: 'Draft name' }),
    'Revenue share',
  );
  await user.type(
    screen.getByRole('textbox', { name: /What makes/ }),
    'Use current annual revenue',
  );
  await chooseTransferValue(user, left(), revenue);
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Second field' }),
    factor.id,
  );
  const unit = screen.getByRole('combobox', { name: 'Result unit' });
  await chooseTransferValue(user, unit, 'EUR');
  const check = screen.getByRole('button', { name: 'Check draft' });
  expect(check).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'The units are incompatible for this calculation.',
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Operator' }),
    'multiply',
  );
  expect(
    screen.getByRole('combobox', { name: 'Decimal places' }),
  ).toHaveAttribute('data-value', '2');
  expect(screen.queryByLabelText('Formula result')).toBeNull();
  expect(
    screen.getByText(
      'The result is calculated on the business record using its matching CRM original.',
    ),
  ).toBeVisible();
  expect(check).toBeEnabled();
  await user.click(check);
  expect(await screen.findByText('CRM company · Annual revenue')).toBeVisible();
  expect(screen.getByText('Multiplier')).toBeVisible();
  expect(commands[1]).toMatchObject({
    action: 'preview',
    changes: {
      kind: 'field',
      formula: {
        left: revenue,
        right: factor.id,
        unit: 'EUR',
        operator: 'multiply',
        precision: 2,
      },
    },
  });
  await user.click(
    screen.getByRole('button', { name: 'Save inactive draft in this profile' }),
  );
  expect(
    await screen.findByText('Saved in this profile. The flow is unchanged.'),
  ).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Edit in original request' }),
  );
  expect(
    await screen.findByRole('combobox', { name: 'First field' }),
  ).toHaveAttribute('data-value', revenue);
  expect(screen.getByRole('combobox', { name: 'Result unit' })).toHaveAttribute(
    'data-value',
    'EUR',
  );
});
