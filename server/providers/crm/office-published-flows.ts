import type { QueryAdapter } from '@nocobase/db';

// Read the owner’s published revisions in one query. A later pause or archive
// shadows the old active row, and a saved draft cannot replace a live writer.
export async function published(q: QueryAdapter, owner: string) {
  return q
    .selectFrom('officeFlowStates as state')
    .leftJoin('officeFlowStates as later', (join) =>
      join
        .onRef('later.ownerId', '=', 'state.ownerId')
        .onRef('later.flowId', '=', 'state.flowId')
        .onRef('later.sequence', '>', 'state.sequence'),
    )
    .innerJoin('officeFlowVersions as version', (join) =>
      join
        .onRef('version.ownerId', '=', 'state.ownerId')
        .onRef('version.flowId', '=', 'state.flowId')
        .onRef('version.revision', '=', 'state.revision'),
    )
    .select([
      'state.flowId',
      'state.sequence',
      'state.revision',
      'version.id',
      'version.definition',
    ])
    .where('state.ownerId', '=', owner)
    .where('state.state', '=', 'active')
    .where('later.sequence', 'is', null)
    .orderBy('state.flowId')
    .execute();
}
