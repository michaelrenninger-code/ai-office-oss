import { AppCommand, CommandError } from '@nocobase/app-cli';
import { Flags } from '@oclif/core';
import type { Interfaces } from '@oclif/core';
import type { OfficeModelReceiptResult } from '../../server/providers/crm/office-model-receipts.js';

export default class OfficeModelReceipts extends AppCommand {
  static override summary =
    'Inspect one open personal Office model reservation on the server';
  static override examples = [
    '<%= config.bin %> <%= command.id %> --person PERSON --mandate MANDATE --profile PROFILE --run RUN --json',
  ];
  static override flags: Record<
    'person' | 'mandate' | 'profile' | 'run',
    Interfaces.OptionFlag<string>
  > = {
    person: Flags.string({ required: true, description: 'Exact person ID.' }),
    mandate: Flags.string({ required: true, description: 'Exact mandate ID.' }),
    profile: Flags.string({ required: true, description: 'Exact profile ID.' }),
    run: Flags.string({
      required: true,
      description: 'Exact manual Office run ID.',
    }),
  };

  public async run(): Promise<OfficeModelReceiptResult> {
    const { flags } = await this.parse(OfficeModelReceipts);
    try {
      const { inspectOfficeModelReceipt, officeModelReceiptTarget } =
        await import('../../server/providers/crm/office-model-receipts.js');
      const target = officeModelReceiptTarget.safeParse({
        personId: flags.person,
        mandateId: flags.mandate,
        profileId: flags.profile,
        runId: flags.run,
      });
      if (!target.success)
        throw new CommandError('Supply four exact Office scope IDs.', {
          code: 'INVALID_RECEIPT_SCOPE',
          exit: 2,
        });
      const result = await this.withApp(async ({ app }) => {
        const [
          { authorizationToken },
          { databaseManagerToken },
          database,
          { CrmError },
        ] = await Promise.all([
          import('@nocobase/app-plugin-authorization'),
          import('@nocobase/db'),
          import('@nocobase/app-server/database'),
          import('../../server/providers/crm/schema.js'),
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
            {
              code: 'DATABASE_REQUIRED',
            },
          );

        app.registerProviders();
        try {
          return await inspectOfficeModelReceipt(
            app.container.resolve(databaseManagerToken),
            app.container.resolve(authorizationToken),
            target.data,
          );
        } catch (error) {
          if (error instanceof CrmError && [403, 409].includes(error.status))
            throw new CommandError(
              'The person, profile or current mandate access is unavailable.',
              { code: 'RECEIPT_SCOPE_UNAVAILABLE' },
            );
          throw error;
        }
      });
      if (result.status === 'no-open-receipt') {
        this.setStatus('success-noop');
        this.log('No open reservation matched the supplied scope.');
      } else {
        this.log(
          `Reservation ${result.status} for UTC day ${result.day}. Held maximum ${result.maximum} in ledger units. Provider usage is unverified.`,
        );
        if (result.reason) this.log(`Recorded reason ${result.reason}.`);
      }
      return result;
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new CommandError(
        'The reservation could not be inspected against the configured application.',
        { code: 'RECEIPT_UNAVAILABLE' },
      );
    }
  }
}
