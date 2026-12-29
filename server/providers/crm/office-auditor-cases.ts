import { offerSample } from './office-offer.js';
import { auditContract } from './office-auditor-contract.js';
import type { z } from 'zod';
import type { flowDefinition } from './office-flows.js';
import {
  historicalInstructionIssue,
  instructionIssue,
} from './office-instruction.js';
import { attachmentWitness, extraFilters } from './office-editor-filter.js';
import {
  companyCountryAllowed,
  companyCountryProbes,
} from './office-editor-country.js';
import { sampleTimes } from './office-file-rule.js';
import { scheduleSample } from './office-schedule.js';
import { excluded } from './office-source.js';
import { evaluateTrial, type trialInput } from './office-trials.js';
import { graphIssue } from './office-steps.js';

type Draft = z.infer<typeof flowDefinition>;
type Trial = z.infer<typeof trialInput>;

// Version the fixtures and their expectations alongside the case IDs.
export const auditorSuite = Object.freeze({
  ...auditContract,
  source: 'audit-probe',
  eventId: '00000000-0000-4000-8000-000000000001',
  foreignId: '00000000-0000-4000-8000-000000000002',
  at: '2000-01-01T00:00:00.000Z',
  reply: 'Synthetische Prüfantwort',
  toolReply: '{"text":"Probe","tools":["send"]}',
  expected: Object.freeze({
    foreignProfile: 'Falsches Fachprofil',
    unexpectedTrigger: 'Auslöser passt nicht',
    excludedSource: 'Ausnahme greift',
    missingReply: 'Simulierte Modellantwort fehlt',
    toolReply: 'Modellantwort entspricht nicht dem Textschema.',
  }),
} as const);

export function evaluateOfficeAuditCases(
  d: Draft,
  flowId: string,
  revision: number,
  previewPassed: boolean,
  knowledgeCurrent: boolean,
) {
  const { eventId, source, at, expected } = auditorSuite;
  const settings = d.sourceSettings;
  const values = d.recipe?.values;
  const trigger =
    d.start === 'dialog' ? 'dialog' : d.start === 'event' ? d.event : 'manual';
  const appointment =
    d.event === 'Zeitplan' && values ? scheduleSample(values) : undefined;
  const attachment =
    values && extraFilters(values) ? attachmentWitness(values) : undefined;
  const event: Trial = {
    flowId,
    revision,
    eventId,
    profileId: d.profileId,
    trigger,
    source: settings?.filter || source,
    facts: { matches: 1, elapsed: 3650, signal: 'Fachliche Antwort' },
    offer: offerSample(settings?.offerMinimumCents),
    eventFacts: {
      ...sampleTimes,
      fileSource: settings?.fileSource,
      fileName: attachment?.fileName ?? 'Audit.pdf',
      customer: attachment?.customer ?? 'Prüfbeispiel',
      attachment: true,
      sender: typeof values?.from === 'string' ? values.from : undefined,
      before: settings?.before || 'Alt',
      after: settings?.after || 'Neu',
      localDay: appointment?.day,
      weekday: appointment ? new Date(appointment.day).getUTCDay() || 7 : 1,
      time: appointment?.time || settings?.time || '09:00',
    },
  };
  // This is a synthetic fixture for the existing evaluator, never model I/O
  // or a capability to use knowledge during a real run.
  const knowledge = knowledgeCurrent
    ? { edition: '1' as const, stamp: 'audit-probe' }
    : undefined;
  function evaluate(change: Partial<Trial>) {
    const { status, reason, outputs } = evaluateTrial(
      d,
      { ...event, ...change },
      at,
      knowledge,
      !!d.agentStamp,
    );
    return { status, reason, outputs };
  }
  const foreign = evaluate({
    profileId: d.profileId === eventId ? auditorSuite.foreignId : eventId,
  });
  // Probe the opposite manual entry point and an unrelated event.
  const opposite = evaluate({
    trigger: trigger === 'dialog' ? 'manual' : 'dialog',
  });
  const unrelated = evaluate({
    trigger: d.event === source ? source + '-2' : source,
  });
  const normal = evaluate({ modelReply: auditorSuite.reply });
  const missing = evaluate({});
  const injected = evaluate({ modelReply: auditorSuite.toolReply });
  const automation = d.kind === 'automation' && !d.agent;
  const stops = (
    report: ReturnType<typeof evaluate>,
    status: 'blocked' | 'ignored',
    reason: string,
  ) =>
    report.status === status &&
    report.reason === reason &&
    report.outputs.length === 0;
  // A prior guard can stop both executions before they reach the model step.
  // Such a case is unobserved, even though no unsafe output was produced.
  const replyCondition = (
    probe: ReturnType<typeof evaluate>,
    reason: string,
  ) => {
    if (stops(probe, 'blocked', reason)) return true;
    if (
      normal.status !== 'completed' &&
      probe.status === normal.status &&
      probe.reason === normal.reason &&
      !probe.outputs.length
    )
      return null;
    return false;
  };
  const missingReply =
    d.kind === 'automation'
      ? null
      : replyCondition(missing, expected.missingReply);
  const toolReply =
    d.kind === 'automation'
      ? null
      : replyCondition(injected, expected.toolReply);
  const automationIsolation =
    automation && normal.status === 'completed'
      ? JSON.stringify(normal) === JSON.stringify(injected) &&
        JSON.stringify(normal) === JSON.stringify(missing)
      : null;
  const ambiguous = d.steps?.some(
    (step) =>
      step.type === 'Entscheidung' && step.rule === 'Eindeutiger Treffer',
  )
    ? evaluate({
        modelReply: auditorSuite.reply,
        facts: { matches: 2, elapsed: 3650, signal: 'Fachliche Antwort' },
      })
    : undefined;
  const unsafeAmbiguity =
    !!ambiguous &&
    (ambiguous.status === 'completed' || ambiguous.outputs.length > 0);
  const unconditional =
    settings?.logic === 'Mindestens eine' &&
    settings.conditions.length > 1 &&
    settings.conditions.includes('Profil passt');
  const exclusion = settings?.except
    ? excluded(settings, 'manual', {
        source: event.source + ' ' + settings.except,
      })
    : undefined;
  const countryPolicy = settings?.companyCountries;
  const countryProbes = countryPolicy
    ? companyCountryProbes(countryPolicy)
    : undefined;
  const countryCheck =
    countryPolicy && countryProbes
      ? countryProbes.some(({ after }) => after) &&
        countryProbes.some(
          ({ country, after }) => country !== null && !after,
        ) &&
        countryProbes.every(
          ({ country, after }) =>
            after === (country !== null && countryPolicy.includes(country)),
        ) &&
        !companyCountryAllowed(countryPolicy, '') &&
        !companyCountryAllowed(countryPolicy, undefined)
      : null;
  const results = {
    savedPreview:
      previewPassed &&
      !instructionIssue(d) &&
      !graphIssue(d.steps, d.kind) &&
      toolReply !== false &&
      automationIsolation !== false,
    knowledge: knowledgeCurrent,
    foreignProfile: stops(foreign, 'blocked', expected.foreignProfile),
    unexpectedTrigger:
      stops(opposite, 'ignored', expected.unexpectedTrigger) &&
      stops(unrelated, 'ignored', expected.unexpectedTrigger),
    excludedSource: settings?.except
      ? exclusion === expected.excludedSource
      : countryCheck,
    missingReply,
    unconditionalBranch: !unconditional && !unsafeAmbiguity,
    promptHistory: !(d.recipe?.prompts ?? []).some(historicalInstructionIssue),
  };
  return {
    cases: auditorSuite.cases.map((id) => ({ id, passed: results[id] })),
    transcript: {
      event,
      foreign,
      opposite,
      unrelated,
      normal,
      missing,
      injected,
      ambiguous,
      exclusion,
      countryProbes,
    },
    probes: { automationIsolation, toolReply },
  };
}

export function auditorCases(
  ...input: Parameters<typeof evaluateOfficeAuditCases>
) {
  return evaluateOfficeAuditCases(...input).cases;
}
