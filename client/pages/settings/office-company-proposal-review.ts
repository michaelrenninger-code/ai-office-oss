import type { z } from 'zod';
import type {
  manualProposalRequest,
  proposalPreview,
  reviewBlock,
} from '../../../server/providers/crm/office-manual-proposal.js';
import type { useCrmApi } from '../../components/crm/api.js';

type Command = z.infer<typeof manualProposalRequest>;
type Preview = z.infer<typeof proposalPreview>;
export type Knowledge = NonNullable<Preview['knowledge']>;
export type ReviewedCompanyProposal = Command & { preview: Preview };

export function hasReviewedKnowledge(command: Command, preview: Preview) {
  const subject = preview.knowledge?.subject;
  const request = command.request;
  return (
    !!subject &&
    /^[a-f0-9]{64}$/u.test(preview.reviewId) &&
    /^[a-f0-9]{64}$/u.test(preview.knowledge?.version ?? '') &&
    !!preview.knowledge?.evidence.length &&
    subject.companyId === request.context.id &&
    subject.profileId === request.profileId &&
    subject.flowId === request.flowId &&
    subject.revision === request.revision &&
    subject.sequence === request.sequence
  );
}

export async function revalidateCompanyKnowledge(
  api: ReturnType<typeof useCrmApi>,
  path: string,
  reviewed: ReviewedCompanyProposal,
  signal: AbortSignal,
) {
  const { preview, ...command } = reviewed;
  const verification = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  try {
    const { data } = await api<{
      data: Preview | z.infer<typeof reviewBlock> | null;
    }>(
      path,
      'POST',
      { ...command, revalidateKnowledgeReview: preview.reviewId },
      undefined,
      verification,
    );
    return (
      !verification.aborted &&
      !!data &&
      !('reason' in data) &&
      hasReviewedKnowledge(command, data) &&
      data.reviewId === preview.reviewId &&
      data.knowledge?.version === preview.knowledge?.version &&
      data.ceiling === preview.ceiling &&
      data.name === preview.name
    );
  } catch {
    return false;
  }
}
