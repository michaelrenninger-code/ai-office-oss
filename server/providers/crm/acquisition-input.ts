import { z } from 'zod';
const str = (length: number) => z.string().max(length);
const country = z
  .string()
  .regex(/^(?:[A-Z]{2})?$/)
  .optional();
// IDs are join keys. Reject ambiguous input instead of rewriting references.
const reference = str(128).refine(
  (value) => value === value.trim() && !/\p{Cc}/u.test(value),
);
const key = reference.min(1);
const factInput = z.strictObject({
  key,
  kind: z.enum([
    'program',
    'part',
    'customerIndustry',
    'application',
    'purchasing',
    'email',
    'research',
    'industryDetail',
    'classification',
    'sourceProfile',
  ]),
  label: str(500),
  detail: str(12000),
  source: str(12000),
  locator: str(500),
  scope: z.enum(['company', 'group', 'unknown']),
  grade: z.enum(['A', 'B', 'C', 'none']),
  state: str(40),
  contactExternalId: key.optional(),
  observedAt: str(60).optional(),
  address: str(500).optional(),
  pattern: str(12000).optional(),
});
const timelinePersonInput = z.strictObject({
  externalId: key,
  contactExternalId: reference,
  companyExternalId: reference,
  role: str(160),
  name: str(500),
  detail: str(12000),
  proof: str(12000),
  source: str(1000),
});
const timelineInput = z.strictObject({
  externalId: key,
  companyExternalId: reference,
  companyName: str(500),
  at: str(60),
  dateLabel: str(100),
  kind: str(40),
  title: str(500),
  summary: str(12000),
  proof: str(500),
  assignment: str(500),
  gmailId: str(128),
  threadId: str(128),
  labels: z.array(str(12000)).max(30),
  source: str(1000),
  detail: str(12000),
  taskReference: str(500),
  people: z.array(timelinePersonInput).max(100),
  hints: z
    .array(
      z.strictObject({
        id: key,
        kind: str(500),
        detail: str(12000),
        scope: str(12000),
        task: str(500),
      }),
    )
    .max(100),
});
export const bundleInput = z.strictObject({
  version: z.literal(1),
  mandate: str(80).regex(/^[a-z0-9][a-z0-9-]*$/),
  label: str(160).regex(/\S/),
  programIndustries: z.array(str(180)).max(30),
  companies: z
    .array(
      z.strictObject({
        externalId: key,
        name: str(500).regex(/\S/),
        industry: str(180),
        country,
        website: str(500).optional(),
        description: str(12000).optional(),
        companyId: key.optional(),
        contacts: z
          .array(
            z.strictObject({
              externalId: key,
              name: str(500).regex(/\S/),
              country,
              jobTitle: str(500).optional(),
              contactId: key.optional(),
            }),
          )
          .max(200),
        facts: z.array(factInput).max(300),
      }),
    )
    .max(1500),
  events: z.array(timelineInput).max(10000).optional(),
});
