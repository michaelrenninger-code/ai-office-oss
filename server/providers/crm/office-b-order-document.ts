import { extname } from 'node:path';
import { orderText } from './office-beleg-extract.js';
import type { OfficeOrderDocumentOutcome } from './office-b-order-contract.js';

const formats = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export async function readOrderDocumentText(
  filename: string,
  bytes: Buffer,
): Promise<OfficeOrderDocumentOutcome> {
  const format = extname(filename).slice(1).toLowerCase();
  if (format !== 'pdf' && format !== 'docx') return { status: 'unavailable' };
  const text = await orderText(formats[format], bytes);
  if (!text.trim()) return { status: 'unavailable' };

  // Transport only a bounded literal excerpt. The isolated extractor checks
  // container type, restrictions, control characters and expansion limits.
  const limit = 16_000;
  let excerpt = text.slice(0, limit);
  if (excerpt.length < text.length && /[\uD800-\uDBFF]$/u.test(excerpt))
    excerpt = excerpt.slice(0, -1);
  return {
    status: 'ready',
    format,
    pages: excerpt.split('\f'),
    truncated: excerpt.length < text.length,
  };
}
