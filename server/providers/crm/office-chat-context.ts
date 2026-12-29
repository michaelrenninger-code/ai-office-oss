import { activeKnowledge } from './acquisition-process.js';
import type { ConsumerProject } from './office-campaign-project.js';

// Resolve only the saved, explicitly assigned, read-only chat step.
export function projectChatContext(
  definition: ConsumerProject['definition'],
  today = new Date().toISOString().slice(0, 10),
) {
  const { process } = definition;
  const flowId = definition.chats[0];
  if (!process || !flowId) return;
  const steps = process.steps.filter(
    ({ active, kind }) => active && kind === 'chat',
  );
  if (steps.length !== 1) return;
  const [step] = steps;
  if (
    step.source !== 'events' ||
    step.target !== 'replyBrief' ||
    step.trigger !== 'manual'
  )
    return;
  const skills = process.skills.filter(
    ({ active, name }) => active && name === step.skill,
  );
  if (skills.length !== 1) return;
  const [skill] = skills;
  const knowledge = activeKnowledge(process, today).map(
    ({ name, content, source }) => ({ name, content, source }),
  );
  return {
    flowId,
    businessContext: {
      principal: process.principal,
      offer: process.offer,
      territory: process.territory,
      roles: process.roles,
      limits: process.limits,
      knowledge,
    },
    reviewedSkill: { name: skill.name, instruction: skill.instruction },
  };
}
