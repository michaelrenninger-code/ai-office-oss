import { z } from 'zod';
import { ownText } from './mail-context.js';
import { CrmError } from './schema.js';

export type AcquisitionLine = Readonly<{ line: number; text: string }>;
export type AcquisitionRead = Readonly<{
  subject: string;
  lines: readonly AcquisitionLine[];
}>;
export type AcquisitionReader = (mail: AcquisitionRead) => Promise<unknown>;

// The injected reader gets one selected message's bounded plain text.
// A clipped message could omit a decisive qualification, so abstain.
export function acquisitionRead(
  subject: string,
  text: string,
): AcquisitionRead {
  const limit = 12_000;
  const quote =
    /^\s*(?:[│]|begin forwarded message:|weitergeleitete nachricht:|[_-]{2,}\s*(?:(?:original|forwarded) message|ursprüngliche nachricht|weitergeleitete nachricht)|am .+ schrieb(?: .+)?:)\s*/imu;
  const boundary = quote.exec(text)?.index ?? text.length;
  const own = ownText(text.slice(0, boundary), limit + 1);
  const lines = own
    .split('\n')
    .map((text, index) => ({ line: index + 1, text }));
  if (!own || own.length > limit || lines.length > 200 || subject.length > 1000)
    throw new CrmError('conflict', 409);
  return { subject, lines };
}

const citedLines = z.array(z.number().int().min(1).max(200)).min(1).max(12);
export function acquisitionAnswer<T extends z.ZodType>(response: T) {
  return z.strictObject({ response, evidenceLines: citedLines });
}

export async function readAcquisition<T extends z.ZodType>(
  input: AcquisitionRead,
  schema: T,
  read: AcquisitionReader,
) {
  const result = acquisitionAnswer(schema).safeParse(
    await read(structuredClone(input)),
  );
  if (!result.success) throw new CrmError('invalidInput', 400);
  const { evidenceLines } = result.data;
  const lines = new Set(
    input.lines.filter(({ text }) => text.trim()).map(({ line }) => line),
  );
  if (
    new Set(evidenceLines).size !== evidenceLines.length ||
    evidenceLines.some((line) => !lines.has(line))
  )
    throw new CrmError('invalidInput', 400);
  return {
    ...result.data,
    evidenceLines: [...evidenceLines].sort((a, b) => a - b),
  };
}

export function acquisitionUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return;
    return url.href;
  } catch {
    return;
  }
}
