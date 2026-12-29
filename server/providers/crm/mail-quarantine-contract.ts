import { z } from 'zod';

const reference = z.string().min(1).max(128);
const target = { accountId: reference, messageId: reference };
export const mailQuarantineRequest = z.discriminatedUnion('action', [
  z.strictObject({ ...target, action: z.literal('preview') }),
  z.strictObject({ ...target, action: z.literal('reconcile') }),
  z.strictObject({
    ...target,
    action: z.enum(['quarantine', 'except', 'restore']),
    ticket: z.uuid(),
  }),
]);

export const mailQuarantineResponse = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ready'),
    action: z.enum(['quarantine', 'restore']),
    ticket: z.uuid(),
    mailbox: z.string(),
    fromFolder: z.string(),
    toFolder: z.string(),
    sender: z.string(),
    recipient: z.string(),
    subject: z.string(),
  }),
  z.strictObject({
    status: z.enum([
      'protected',
      'unavailable',
      'changed',
      'pending',
      'notRecorded',
      'excepted',
      'quarantined',
      'restored',
    ]),
  }),
]);
export type MailQuarantineRequest = z.infer<typeof mailQuarantineRequest>;
export type MailQuarantineResult = z.infer<typeof mailQuarantineResponse>;
