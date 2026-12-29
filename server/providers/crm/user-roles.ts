import {
  activeMandateRole,
  assignmentOptions,
  mandatePrefix,
} from './acquisition-access.js';
import { isUniqueConstraintViolation } from '@nocobase/db';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import { pageGrant } from './resources.js';
import type {
  DatabaseConnection,
  QueryAdapter,
  DatabaseManager,
} from '@nocobase/db';
import type { AppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  UserManagementError,
  UserRoleScopeError,
  type UserRoleScope,
  type UserRoleValue,
} from '@nocobase/app-plugin-users/server/tokens';
import { roleKey, roles } from './authorization.js';

// The CRM's roles in the Users page (Settings → Users), replacing the
// template's generic provider: Member is a visible, removable creation
// default alongside the three CRM roles. Empty roles grant no business
// access. The last administrator can neither lose the role nor be disabled.
// The permission sets stay the source of truth.
const ADMINISTRATOR = 'system-administrator';

// Whether a user still owns, created or decides a CRM record: deleting them
// would leave it without its person, so such an account is disabled instead.
const CRM_TABLES = [
  'crmLeads',
  'crmCompanies',
  'crmContacts',
  'crmOpportunities',
  'crmTasks',
  'crmApprovals',
] as const;
export async function holdsCrmRecords(
  query: QueryAdapter,
  userId: string,
): Promise<boolean> {
  for (const table of CRM_TABLES) {
    const row = await query
      .selectFrom(table)
      .select('id')
      .where((eb) =>
        eb.or([
          eb('ownerId', '=', userId),
          eb('createdById', '=', userId),
          ...(table === 'crmApprovals' ? [eb('approverId', '=', userId)] : []),
        ]),
      )
      .executeTakeFirst();
    if (row) return true;
  }
  return false;
}

// The installed application also owns records outside the six CRM objects.
// Test only existence. The account manager never receives profile names or data.
async function holdsOfficeRecords(q: QueryAdapter, userId: string) {
  for (const table of [
    'officeProfileData',
    'officeProfileBindings',
    'officeFlowVersions',
    'officeFlowStates',
    'officeDocuments',
    'officeTrials',
    'officeFieldLabels',
    'officeAcqMandates',
    'officeProfileHistory',
    'officeContactProfiles',
    'officeProfileTransferPlans',
    'officeAssignmentLog',
    'officeMessageTargets',
    'officeProfileShares',
    'officeInboxAccess',
  ] as const) {
    const row = await q
      .selectFrom(table)
      .select('ownerId')
      .where((eb) =>
        eb.or([
          eb('ownerId', '=', userId),
          ...(table === 'officeProfileShares'
            ? [eb('recipient', '=', userId)]
            : []),
          ...(table === 'officeInboxAccess'
            ? [eb('delegateId', '=', userId)]
            : []),
        ]),
      )
      .executeTakeFirst();
    if (row) return true;
  }
  return Boolean(
    await q
      .selectFrom('mailAccounts')
      .select('id')
      .where('userId', '=', userId)
      .executeTakeFirst(),
  );
}

export function createCrmUserRoleScope(
  authorization: Pick<AppAuthorization, 'permissionSets'>,
  database?: DatabaseManager,
): UserRoleScope {
  const managed = ['member', ...roles.map(roleKey)];
  const options = async (connection?: DatabaseConnection) =>
    database ? assignmentOptions(connection?.query ?? database.query()) : [];
  const sets = (connection?: DatabaseConnection) =>
    connection
      ? authorization.permissionSets.withTransaction(connection)
      : authorization.permissionSets;
  // The CRM roles a user holds, in the roles' own order.
  const assignedRoles = (
    assignments: readonly {
      permissionSet: string;
      subject: { type: string; id: string };
    }[],
    userId: string,
  ): string[] =>
    [
      ...managed,
      ...assignments
        .filter(
          (a) =>
            a.permissionSet.startsWith(mandatePrefix) &&
            a.subject.id === userId &&
            a.subject.type === 'user',
        )
        .map((a) => a.permissionSet),
    ].filter((key) =>
      assignments.some(
        (a) =>
          a.subject.type === 'user' &&
          a.subject.id === userId &&
          a.permissionSet === key,
      ),
    );
  const administrators = (
    assignments: readonly {
      permissionSet: string;
      subject: { type: string; id: string };
    }[],
  ): string[] =>
    assignments
      .filter(
        (a) =>
          a.subject.type === 'user' &&
          a.permissionSet === roleKey(ADMINISTRATOR),
      )
      .map((a) => a.subject.id);
  async function lastAdministrator(
    connection: DatabaseConnection,
    userId: string,
    admins: string[],
  ) {
    if (!admins.includes(userId)) return false;
    const peers = admins.filter((id) => id !== userId);
    if (!peers.length) return true;
    if (!database) return false;
    const q = connection.query;
    // All three ways to lose an administrator share a revision in the
    // Users transaction. Concurrent removals cannot rely on each other.
    const stream = 'office-user-scope-active-administrators';
    const head = await ledgerHead(q, stream);
    const other = await q
      .selectFrom('authorizationPermissionSetAssignments as assignment')
      .innerJoin('user as person', 'person.id', 'assignment.subjectId')
      .select('person.id')
      .where('assignment.subjectType', '=', 'user')
      .where('assignment.permissionSetKey', '=', roleKey(ADMINISTRATOR))
      .where('person.id', '!=', userId)
      .where('person.deletedAt', 'is', null)
      .where('person.disabledAt', 'is', null)
      .executeTakeFirst();
    if (!other) return true;
    try {
      await appendLedger(q, stream, (head?.revision ?? 0) + 1, 'fence', {});
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      return true;
    }
    return false;
  }
  return {
    key: 'app',
    label: 'Roles',
    // The CRM's own word: the users plugin's pages, and their `page.roles`,
    // went with its 2.0.
    labelI18nKey: 'crm.admin.users.fields.roles',
    labelI18nNs: 'crm',
    selection: 'multiple',
    defaultValue: ['member'],
    hasAuthenticatedDefaultAccess: async () =>
      (await authorization.permissionSets.listAssignments()).some(
        ({ subject }) => subject.type === 'authenticated' && subject.id === '*',
      ),
    async options() {
      const all = await authorization.permissionSets.list();
      return [
        {
          value: 'member',
          label: 'Member',
          labelI18nKey: 'permissionSets.builtIn.member',
          labelI18nNs: '@nocobase/app-plugin-authorization',
        },
        ...roles.map((role) => {
          const set = all.find((s) => s.key === roleKey(role));
          return {
            value: roleKey(role),
            // The permission set's title is bilingual because the
            // Authorization pages do not translate; the Users page does, so
            // it shows the CRM's own wording in the current language.
            label:
              (typeof set?.title === 'string' ? set.title.trim() : '') ||
              roleKey(role),
            labelI18nKey: `crm.options.${role}`,
            labelI18nNs: 'crm',
          };
        }),
        ...(await options()),
      ];
    },
    async get(userId, connection) {
      return assignedRoles(
        await sets(connection).listAssignments(),
        userId,
      ).filter(activeMandateRole);
    },
    async getMany(userIds, connection) {
      const assignments = await sets(connection).listAssignments();
      return Object.fromEntries(
        userIds.map((id) => [
          id,
          assignedRoles(assignments, id).filter(activeMandateRole),
        ]),
      );
    },
    async findUserIds(role, connection) {
      if (
        !managed.includes(role) &&
        !(await options(connection)).some((o) => o.value === role)
      )
        throw new UserManagementError(
          'INVALID_ROLE_SCOPE_VALUE',
          `Unknown CRM role: ${role}`,
        );
      return (await sets(connection).listAssignments())
        .filter((a) => a.permissionSet === role && a.subject.type === 'user')
        .map((a) => a.subject.id);
    },
    async replace(userId, value: UserRoleValue, connection) {
      const chosen = [...new Set(typeof value === 'string' ? [value] : value)];
      const offered = await options(connection);
      for (const role of chosen)
        if (!managed.includes(role) && !offered.some((o) => o.value === role))
          throw new UserManagementError(
            'INVALID_ROLE_SCOPE_VALUE',
            `Unknown CRM role: ${role}`,
          );
      const assignments = await sets(connection).listAssignments();
      const admins = administrators(assignments);
      if (
        !chosen.includes(roleKey(ADMINISTRATOR)) &&
        (await lastAdministrator(connection, userId, admins))
      )
        throw new UserRoleScopeError(
          'LAST_ADMINISTRATOR',
          'The last administrator keeps the administrator role',
          409,
        );
      const ledger = sets(connection);
      for (const option of offered) {
        if (
          chosen.includes(option.value) &&
          !(await ledger.get(option.value))
        ) {
          await ledger.create({
            key: option.value,
            title: option.label,
            grants: [pageGrant('crm-sales-round')],
          });
        }
      }
      await ledger.replaceSubjectAssignments({
        subject: { type: 'user', id: userId },
        managedPermissionSets: [
          ...new Set([
            ...managed,
            ...assignedRoles(assignments, userId),
            ...chosen,
          ]),
        ],
        permissionSets: chosen,
      });
    },
    // Deleting a user (the Users page, or removing the demo data): never the
    // last administrator, and never someone a CRM record still names as its
    // owner, creator or approver; their CRM roles go with them.
    async assertCanDelete(userId, _actorId, connection) {
      const admins = administrators(await sets(connection).listAssignments());
      if (await lastAdministrator(connection, userId, admins))
        throw new UserRoleScopeError(
          'LAST_ADMINISTRATOR',
          'The last administrator cannot be deleted',
          409,
        );
      if (
        (await holdsCrmRecords(connection.query, userId)) ||
        (database && (await holdsOfficeRecords(connection.query, userId)))
      )
        throw new UserRoleScopeError(
          'USER_HAS_CRM_RECORDS',
          'This user still owns, created or decides CRM records; disable the account instead',
          409,
        );
    },
    async onDelete(userId, connection) {
      await sets(connection).replaceSubjectAssignments({
        subject: { type: 'user', id: userId },
        managedPermissionSets: [
          ...new Set([
            ...managed,
            ...assignedRoles(await sets(connection).listAssignments(), userId),
          ]),
        ],
        permissionSets: [],
      });
    },
    async assertCanDisable(userId, connection) {
      const admins = administrators(await sets(connection).listAssignments());
      if (await lastAdministrator(connection, userId, admins))
        throw new UserRoleScopeError(
          'LAST_ADMINISTRATOR',
          'The last administrator cannot be disabled',
          409,
        );
    },
  };
}
