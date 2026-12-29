import { z } from 'zod';

const identity = z.uuid();
const question = { questionId: identity };
export const officeOrderAnswer = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('chooseCustomer'),
    ...question,
    choiceId: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({
    action: z.literal('enterNumber'),
    ...question,
    customerNumber: z.string().trim().min(1).max(128),
  }),
  z.strictObject({ action: z.literal('later'), ...question }),
]);
export const officeOrderConfirmation = z.strictObject({
  token: identity,
  confirm: z.literal(true),
});
export const officeOrderCancellation = z.union([
  z.strictObject({ token: identity }),
  z.strictObject(question),
]);
export type OfficeOrderAnswer = z.infer<typeof officeOrderAnswer>;
export type OfficeOrderConfirmation = z.infer<typeof officeOrderConfirmation>;
export type OfficeOrderCancellation = z.infer<typeof officeOrderCancellation>;

export const officeOrderDocumentRequest = z.strictObject({
  token: identity,
  fileId: z.string().min(1).max(256),
  fileVersion: z.string().min(1).max(256),
});
export type OfficeOrderDocumentRequest = z.infer<
  typeof officeOrderDocumentRequest
>;
export type OfficeOrderDocumentOutcome =
  | {
      status: 'ready';
      format: 'pdf' | 'docx';
      pages: string[];
      truncated: boolean;
    }
  | { status: 'blocked' }
  | { status: 'unavailable' };

export type OfficeOrderPreview = {
  token: string;
  folderId: string;
  fileId: string;
  fileVersion: string;
  originalName: string;
  fileName: string;
  conflict: 'none' | 'renamed' | 'duplicate';
};
export type OfficeOrderReceipt = Pick<
  OfficeOrderPreview,
  'folderId' | 'fileId' | 'fileVersion'
> & {
  name: string;
  resultId: string;
};
export type OfficeOrderOutcome =
  | {
      status: 'question';
      questionId: string;
      choices: { id: string; label: string }[];
      actions: readonly ['chooseCustomer', 'enterNumber', 'later'];
    }
  | ({ status: 'preview' } & OfficeOrderPreview)
  | { status: 'archived'; receipt: OfficeOrderReceipt }
  | { status: 'blocked' | 'conflict' | 'uncertain'; reason: string }
  | { status: 'deferred' | 'cancelled' };
