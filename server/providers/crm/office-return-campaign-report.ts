import { z } from 'zod';

export const campaignStages = [
  'accepted',
  'delivered',
  'personalReply',
  'interest',
  'inquiry',
  'offer',
  'order',
] as const;

export type CampaignStage = (typeof campaignStages)[number];

export type CampaignStageProof = {
  source: 'mailSubmission' | 'reviewedReply';
  reference: string;
  at: string;
};

export type CampaignCompanyEvidence = {
  id: string;
  name: string;
  proofs: CampaignStageProof[];
};

export type CampaignOutcomeReport = {
  stages: {
    stage: CampaignStage;
    source: CampaignStageProof['source'] | null;
    companies: CampaignCompanyEvidence[];
  }[];
};

const stageSource = z.enum(['mailSubmission', 'reviewedReply']);
const stageProof = z.object({
  source: stageSource,
  reference: z.string(),
  at: z.iso.datetime(),
});
export const campaignOutcomeReport = z.object({
  stages: z.array(
    z.object({
      stage: z.enum(campaignStages),
      source: stageSource.nullable(),
      companies: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          proofs: stageProof.array(),
        }),
      ),
    }),
  ),
});
