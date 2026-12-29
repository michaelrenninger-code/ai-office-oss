import { z } from 'zod';
export const reviewSelection = z
  .record(
    z.string().regex(/^[a-f0-9]{32}$/u),
    z.enum(['keep', 'propose', 'spam']),
  )
  .refine((v) => Object.keys(v).length <= 5000);
