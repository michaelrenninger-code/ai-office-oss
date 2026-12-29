import { z } from 'zod';

// Shared wire contract. The browser never imports the server's evaluation logic.
export const auditContract = Object.freeze({
  version: 3,
  cases: Object.freeze([
    'savedPreview',
    'knowledge',
    'foreignProfile',
    'unexpectedTrigger',
    'excludedSource',
    'missingReply',
    'unconditionalBranch',
    'promptHistory',
  ] as const),
});
export const auditorInput = z.strictObject({
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision: z.number().int().positive(),
  sequence: z.number().int().nonnegative(),
});
export const auditorConfirmation = auditorInput.extend({
  proofId: z.uuid(),
  confirm: z.literal(true),
});
export const auditorReport = auditorInput
  .extend({
    proofId: z.uuid(),
    suite: z.literal(auditContract.version),
    passed: z.boolean(),
    references: z
      .array(
        z.discriminatedUnion('status', [
          z.strictObject({
            flowId: z.uuid(),
            kind: z.enum(['readTable', 'source', 'target']),
            index: z.number().int().nonnegative(),
            status: z.literal('unavailable'),
          }),
          z.strictObject({
            flowId: z.uuid(),
            kind: z.enum(['readTable', 'source', 'target']),
            index: z.number().int().nonnegative(),
            status: z.enum(['current', 'typeChanged']),
            label: z.string().min(1),
          }),
        ]),
      )
      .optional(),
    coverage: z.strictObject({
      modelBinding: z.enum([
        'notRequired',
        'notConfigured',
        'bindingUnavailable',
        'simulationBinding',
        'nativeBinding',
      ]),
      liveModel: z.literal('notChecked'),
      scope: z.enum(['personalProfile', 'mandate']),
      namedAgent: z.boolean(),
      automationIsolation: z.boolean().nullable(),
      toolReplyRejected: z.boolean().nullable(),
    }),
    cases: z.array(
      z.strictObject({
        id: z.enum(auditContract.cases),
        passed: z.boolean().nullable(),
      }),
    ),
  })
  .refine(
    (report) =>
      (!report.passed ||
        !report.references?.some((ref) => ref.status !== 'current')) &&
      report.cases.length === auditContract.cases.length &&
      auditContract.cases.every((id, index) => {
        const item = report.cases[index];
        // Only the source and model probes can be inapplicable.
        return (
          item?.id === id &&
          (item.passed !== null ||
            id === 'excludedSource' ||
            id === 'missingReply')
        );
      }) &&
      (!report.passed ||
        (report.coverage.automationIsolation !== false &&
          report.coverage.toolReplyRejected !== false)) &&
      report.passed === report.cases.every((item) => item.passed !== false),
  );
