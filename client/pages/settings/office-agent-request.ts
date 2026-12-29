import { settingRequest } from './office-setting-request.js';
import type { OfficeAgentProposalResult } from '../../../server/providers/crm/office-editor-store-agent-proposal.js';

type Description = Extract<
  OfficeAgentProposalResult,
  { status: 'description' }
>;

// Local, explicit assignments only. A caption may identify an option only if
// it has exactly one match in the user's current server description.
export async function proposeAgentFields(
  request: string,
  description: Description,
) {
  const changes = new Map<string, string | string[]>();
  const matches = (value: string, input: string) =>
    value.toLowerCase() === input.toLowerCase();
  for (const line of request.split(/\r?\n/u).filter((line) => line.trim())) {
    const parts = settingRequest(line);
    if (!parts) throw Error();
    const { key, value } = parts;
    const fields = description.fields.filter(
      (f) => matches(f.id, key.trim()) || matches(f.field, key.trim()),
    );
    if (fields.length !== 1 || changes.has(fields[0].id)) throw Error();
    const field = fields[0];

    if (field.kind === 'text') changes.set(field.id, value);
    else {
      const ids = value
        ? value.split(',').map((token) => {
            const found = field.options?.filter(
              (o) =>
                matches(o.id, token.trim()) || matches(o.label, token.trim()),
            );
            if (found?.length !== 1) throw Error();
            return found[0].id;
          })
        : [];
      if (field.kind === 'select' && ids.length !== 1) throw Error();
      if (new Set(ids).size !== ids.length) throw Error();
      changes.set(field.id, field.kind === 'select' ? ids[0] : ids);
    }
  }
  if (!changes.size) throw Error();
  return Object.fromEntries(changes);
}
