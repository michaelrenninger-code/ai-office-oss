import { z } from 'zod';
import { CrmError } from './schema.js';

const label = z.string().trim().min(1).max(100);
const field = z.string().trim().max(2000);
const required = field.min(1);
const base = { name: label, active: z.boolean() };
export const logoSchema = z
  .string()
  .max(24000)
  .refine((value) => {
    if (!value) return true;
    if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(value))
      return false;
    const png = Buffer.from(value.slice(22), 'base64');
    return (
      png.length > 44 &&
      png.subarray(0, 16).toString('hex') ===
        '89504e470d0a1a0a0000000d49484452' &&
      [16, 20].every(
        (offset) =>
          png.readUInt32BE(offset) > 0 && png.readUInt32BE(offset) <= 64,
      ) &&
      png.subarray(-12).toString('hex') === '0000000049454e44ae426082'
    );
  });
export const processSchema = z
  .strictObject({
    principal: field,
    offer: field,
    territory: field,
    roles: field,
    limits: field,
    knowledge: z
      .array(
        z.strictObject({
          ...base,
          content: required,
          source: required,
          validUntil: z.union([z.literal(''), z.iso.date()]),
        }),
      )
      .max(20),
    skills: z.array(z.strictObject({ ...base, instruction: required })).max(20),
    steps: z
      .array(
        z.strictObject({
          ...base,
          kind: z.enum(['workflow', 'agent', 'automation', 'chat']),
          skill: z.string().trim().max(100),
          source: z.enum(['companies', 'contacts', 'events', 'sources']),
          target: z.enum([
            'assessment',
            'taskProposal',
            'opportunityProposal',
            'replyBrief',
          ]),
          trigger: z.enum(['manual', 'onReview']),
          after: z.string().trim().max(100).optional(),
        }),
      )
      .max(20),
  })
  .refine((x) =>
    [x.skills, x.steps, x.knowledge].every(
      (list) =>
        new Set(list.map((item) => item.name.normalize('NFKC').toLowerCase()))
          .size === list.length,
    ),
  );
export type ProcessDefinition = z.infer<typeof processSchema>;
export function activeKnowledge(
  p: ProcessDefinition,
  today = new Date().toISOString().slice(0, 10),
) {
  return p.knowledge.filter(
    (k) => k.active && (!k.validUntil || k.validUntil >= today),
  );
}
export function validateProcess(
  p: ProcessDefinition | undefined,
  chats: string[],
) {
  if (!p) return;
  const steps = p.steps.filter((x) => x.active);
  if (!steps.length) return;
  if (
    !activeKnowledge(p).length ||
    steps.filter((x) => x.kind === 'chat').length > 1 ||
    steps.some(
      (step) =>
        !p.skills.some((skill) => skill.active && skill.name === step.skill) ||
        (step.trigger === 'manual' && !!step.after) ||
        (step.trigger === 'onReview' &&
          (step.kind !== 'automation' ||
            steps.filter(
              (parent) =>
                parent.trigger === 'manual' &&
                parent.kind !== 'chat' &&
                parent.source === step.source &&
                (!step.after || parent.name === step.after),
            ).length !== 1)) ||
        (step.kind === 'chat' &&
          (!chats.length ||
            step.source !== 'events' ||
            step.target !== 'replyBrief')),
    )
  )
    throw new CrmError('invalidInput', 400);
}
export function copyProcess(p?: ProcessDefinition) {
  if (!p) return;
  return {
    ...p,
    principal: '',
    offer: '',
    territory: '',
    roles: '',
    limits: '',
    knowledge: [],
    steps: p.steps.map((step) => ({ ...step, active: false })),
  };
}
