import { z } from 'zod';

const text = z.string().trim().min(1).max(500);
export const reviewFields = {
  deadlineOrigin: z
    .enum(['court', 'authority', 'agreement', 'lawyer', 'other'])
    .optional(),
  deadlineGap: z.enum(['delivery', 'uncertain', 'attachment']).optional(),
  deadlineBasis: text.optional(),
  deadlineZone: text
    .max(100)
    .refine((zone) => {
      if (/^[+-]/u.test(zone)) return false;
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    })
    .optional(),
};
export const deadlineReview = z.object(reviewFields);
