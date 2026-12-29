import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { AppCommand, CommandError, appPath } from '@nocobase/app-cli';
import { Flags } from '@oclif/core';
import type { Interfaces } from '@oclif/core';
import type { CrmModelService } from '../../server/config/ai.js';
import type { OfficeEditorModelSetupResult } from '../../server/providers/crm/office-editor-model-setup.js';

const maxBytes = 16 * 1024;

function parseStrictJson(text: string): unknown {
  const input: unknown = JSON.parse(text);
  // JSON.parse accepts repeated property names. Inspect the tokens of the
  // already valid JSON so a plan cannot name two different targets.
  const scopes: Array<Set<string> | null> = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]/gsu)) {
    const value = token[0];
    if (value === '{') scopes.push(new Set());
    else if (value === '[') scopes.push(null);
    else if (value === '}' || value === ']') scopes.pop();
    else if (/^\s*:/u.test(text.slice(token.index + value.length))) {
      const current = scopes.at(-1);
      const key = JSON.parse(value) as string;
      if (current?.has(key)) throw new Error();
      current?.add(key);
    }
  }
  return input;
}

async function readPlan(path: string): Promise<unknown> {
  try {
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > maxBytes) throw new Error();
      const contents = Buffer.alloc(maxBytes + 1);
      let position = 0;
      while (position < contents.length) {
        const { bytesRead } = await file.read(
          contents,
          position,
          contents.length - position,
          position,
        );
        if (!bytesRead) break;
        position += bytesRead;
      }
      if (position > maxBytes) throw new Error();
      return parseStrictJson(
        new TextDecoder('utf-8', { fatal: true }).decode(
          contents.subarray(0, position),
        ),
      );
    } finally {
      await file.close();
    }
  } catch {
    throw new CommandError(
      'Supply a regular UTF-8 JSON plan file of at most 16 KiB.',
      { code: 'INVALID_SETUP', exit: 2 },
    );
  }
}

export default class OfficeEditorModelSetup extends AppCommand {
  static override summary =
    'Preview or apply one country-editor model authorization on the server';
  static override examples = [
    '<%= config.bin %> <%= command.id %> --file ./model-plan.json --dry-run --json',
    '<%= config.bin %> <%= command.id %> --file ./model-plan.json --confirm <approval> --json',
  ];
  static override flags: {
    file: Interfaces.OptionFlag<string>;
    'dry-run': Interfaces.BooleanFlag<boolean>;
    confirm: Interfaces.OptionFlag<string | undefined>;
  } = {
    file: appPath({
      required: true,
      description: 'Operator-owned JSON plan without credentials.',
    }),
    'dry-run': Flags.boolean({
      default: false,
      description: 'Preview changes without writing. This is the default.',
    }),
    confirm: Flags.string({
      description:
        'Apply the exact approval from the preview for this file and database.',
    }),
  };

  public async run(): Promise<OfficeEditorModelSetupResult> {
    const { flags } = await this.parse(OfficeEditorModelSetup);
    if (
      flags.confirm !== undefined &&
      (flags['dry-run'] || !/^[a-f0-9]{64}$/u.test(flags.confirm))
    )
      throw new CommandError(
        'Use a current preview approval with --confirm, or request a dry run.',
        { code: 'INVALID_USAGE', exit: 2 },
      );

    const input = await readPlan(flags.file);
    try {
      const [
        { officeEditorModelSetup, parseOfficeEditorModelSetup },
        { OfficeModelSetupError },
      ] = await Promise.all([
        import('../../server/providers/crm/office-editor-model-setup.js'),
        import('../../server/providers/crm/office-model-setup.js'),
      ]);
      try {
        const plan = parseOfficeEditorModelSetup(input);
        const result = await this.withApp(async ({ app }) => {
          const [
            { agentsToken },
            { authorizationToken },
            { databaseManagerToken },
            database,
          ] = await Promise.all([
            import('@nocobase/app-plugin-agents/server/tokens'),
            import('@nocobase/app-plugin-authorization'),
            import('@nocobase/db'),
            import('@nocobase/app-server/database'),
          ]);
          const config =
            app.config.get<
              import('@nocobase/app-server/database').AppDatabaseConfig
            >('database');
          const name = config && database.defaultConnectionName(config);
          if (
            !config ||
            !name ||
            name === 'none' ||
            !(await database.appDatabaseStorageExists(config, app.paths, name))
          )
            throw new CommandError(
              'The configured database must already exist.',
              { code: 'DATABASE_REQUIRED' },
            );

          app.registerProviders();
          const db = app.container.resolve(databaseManagerToken);
          const connection = config.connections[name] as unknown as
            Record<string, unknown> | undefined;
          return officeEditorModelSetup(
            {
              db,
              agents:
                plan.action === 'set' && app.container.has(agentsToken)
                  ? app.container.resolve(agentsToken)
                  : undefined,
              authorization: app.container.resolve(authorizationToken),
              configured:
                app.config.get<Record<string, CrmModelService>>(
                  'ai.llmServices',
                ),
              targetDatabase: [
                app.paths.deploymentRootDir,
                app.paths.storageDir,
                name,
                ...[
                  'dialect',
                  'filename',
                  'host',
                  'port',
                  'database',
                  'schema',
                  'tablePrefix',
                  'socketPath',
                ].map((key) => connection?.[key]),
              ],
            },
            plan,
            flags.confirm,
          );
        });
        if (result.status !== 'applied') this.setStatus('success-noop');
        this.log(
          `Country editor model setup ${result.status}. Authorization: ${result.effects.authorization}. Editor policy: ${result.effects.editorPolicy}. Price: ${result.effects.price}.`,
        );
        if (result.terms) {
          this.log(
            `Model ${result.terms.modelId}. Price version ${result.terms.priceVersion}. Maximum ${result.terms.ceiling} in ledger units.`,
          );
          const { day, mandate, profile, person, run } = result.terms.limits;
          this.log(
            `Limits. Day ${day}. Mandate ${mandate}. Profile ${profile}. Person ${person}. Run ${run}.`,
          );
        }
        this.log(`Approval: ${result.approval}`);
        return result;
      } catch (error) {
        if (error instanceof OfficeModelSetupError) {
          const messages = {
            INVALID_SETUP: 'The plan schema or budget ceiling is invalid.',
            SUBJECT_UNAVAILABLE:
              'The person needs the owned mandate, owned profile and access to company countries.',
            MODEL_UNAVAILABLE:
              'The native model service and provider are unavailable or ambiguous.',
            POLICY_CONFLICT:
              'The existing editor policy conflicts with the requested destination.',
            FOREIGN_AUTHORIZATION:
              'Adding this destination could activate another country authorization.',
            PRICE_CONFLICT:
              'This model and price version already have different rates. Choose a new price version.',
            INVENTORY_LIMIT:
              'The existing authorization inventory exceeds the safe inspection limit.',
            SETUP_CONFLICT:
              'The reviewed state changed or a concurrent operation won. Preview the plan again.',
          };
          throw new CommandError(messages[error.code], {
            code: error.code,
            exit: error.code === 'INVALID_SETUP' ? 2 : 1,
          });
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new CommandError(
        'Country editor model setup could not complete against the configured application.',
        { code: 'SETUP_UNAVAILABLE' },
      );
    }
  }
}
