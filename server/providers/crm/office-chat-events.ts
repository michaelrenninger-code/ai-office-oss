import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { originalEvidence } from './acquisition-mail-access.js';
import type { TimelineEvent } from './acquisition-timeline.js';
import { currentTimelineEvidence } from './acquisition.js';
import {
  projectMailScope,
  type ConsumerProject,
} from './office-campaign-project.js';
import { chatPolicy } from './office-chat-destination.js';
import type { ChatTarget } from './office-chat.js';

const eventDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const maxEvents = 24;
type Note = {
  id: string;
  revision: number;
  at: string;
  companyId: string;
  kind: 'crmRecord' | 'mailOriginal';
};

export async function chatEventEvidence(
  q: QueryAdapter,
  owner: string,
  project: ConsumerProject,
  target: ChatTarget,
  timeline: TimelineEvent[],
  companyAllowed: (id: string) => boolean,
  contactAllowed: (id: string) => boolean,
) {
  const events: Note[] = [];
  const originalProofs: string[] = [];
  const selected = new Set(project.definition.events);
  if (!selected.size)
    return { status: 'notConfigured', events, originalProofs };

  const profile = await projectMailScope(q, owner, project);
  const allowMail =
    profile.accounts.size > 0 &&
    !!(await chatPolicy({ query: () => q }, owner, target, false, true, true));
  const seen = new Set<string>();
  for (const event of timeline) {
    if (
      !selected.has(event.id) ||
      seen.has(event.id) ||
      !event.companyId ||
      !companyAllowed(event.companyId) ||
      event.people.some(
        ({ contactId, companyId }) =>
          (contactId && !contactAllowed(contactId)) ||
          (companyId && !companyAllowed(companyId)),
      )
    )
      continue;
    const evidence = currentTimelineEvidence(event);
    if (
      !evidence ||
      !Number.isSafeInteger(evidence.revision) ||
      evidence.revision < 1
    )
      continue;
    const at = eventDate.safeParse(evidence.at).data;
    if (!at) continue;
    const original = allowMail && originalEvidence(event);
    const mailProof =
      original &&
      event.proof === 'ORIGINAL' &&
      original.id &&
      original.updatedAt &&
      profile.accounts.has(original.account) &&
      JSON.stringify([
        event.id,
        original.account,
        original.id,
        original.updatedAt,
      ]);
    if (!evidence.internal && !mailProof) continue;
    if (events.length === maxEvents) break;
    seen.add(event.id);
    events.push({
      id: event.id,
      revision: evidence.revision,
      at,
      companyId: event.companyId,
      kind: mailProof ? 'mailOriginal' : 'crmRecord',
    });
    if (mailProof) originalProofs.push(mailProof);
  }
  return {
    status: !events.length
      ? 'noAuthorizedCurrentEvidence'
      : events.length < selected.size
        ? 'partial'
        : 'available',
    events,
    originalProofs,
  };
}
