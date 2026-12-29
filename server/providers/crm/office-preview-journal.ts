import { z } from 'zod';

// Synthetic user-owned scratch data only. It never grants access or acts as
// an execution receipt and must never be merged into the profile's real proof.
const message = z.string().regex(/^M-8[2-9]$/);
const company = z.enum(['B-17', 'B-42']);
const text = z.string().max(4096);
const item = z.strictObject({
  message: message.optional(),
  key: z.string().min(1).max(2048),
  view: z.number().int().min(1).max(20),
  summary: text,
  status: z.string().max(60).optional(),
});
const proposal = z.strictObject({
  message,
  index: z.number().int().min(0).max(5),
  event: z.boolean(),
  version: z.string().max(32),
  flow: z.string().max(80),
  company,
  a: z.boolean(),
  b: z.boolean(),
  format: z.number().int().min(0).max(4),
  recipient: z.number().int().min(-1).max(2),
  price: z.boolean(),
  attach: z.boolean(),
  quoted: z.boolean(),
  unknown: z.boolean(),
  fail: z.enum(['0', '1', '2']),
  minutes: z.number().int().min(0).max(9999),
  changed: z.boolean(),
  values: z.record(z.string().regex(/^[a-z][a-z0-9]{0,20}$/), text),
});
export const previewJournal = z
  .strictObject({
    account: z.string().min(1).max(220),
    revision: z.string().regex(/^\d{1,15}$/),
    answers: z.record(message, company),
    rules: z.record(z.string().min(1).max(1024), company),
    questions: z.array(message).max(8),
    results: z.array(item).max(500),
    pending: z.array(proposal).max(48),
    work: z.strictObject({
      visit: z.enum(['Geplant', 'Besucht', 'Verschoben']),
      report: text,
      switched: z.boolean(),
      merged: z.boolean(),
      archived: z.boolean(),
    }),
  })
  .refine(
    (data) =>
      new Set(data.results.map((r) => r.key)).size === data.results.length &&
      new Set(data.pending.map((r) => r.message + '-' + r.index)).size ===
        data.pending.length &&
      JSON.stringify(data).length <= 200000,
  );
