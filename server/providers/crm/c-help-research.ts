import { canonicalDomain } from './mail-domain-policy.js';
import { domainOf } from './mail-target.js';

type ResearchConsent = {
  requested: boolean;
  sourceAllowed: boolean;
  centrallyAllowed: boolean;
  budgetAvailable: boolean;
  companyDomain: string;
};

// The domain comes from the current, permitted, confirmed company record. This
// function produces the complete outbound payload for a separately approved
// research transport. Without one, manual assignment remains available.
export function prepareCompanyResearch(consent: ResearchConsent) {
  const domain = canonicalDomain(consent.companyDomain);
  if (
    !consent.requested ||
    !consent.sourceAllowed ||
    !consent.centrallyAllowed ||
    !consent.budgetAvailable ||
    !domainOf(domain) ||
    /\.(?:arpa|example|internal|invalid|local|localhost|onion|test)$/u.test(
      domain,
    )
  )
    return undefined;
  return { domain };
}

export type CompanyResearchFinding = {
  url: string;
  retrievedAt: string;
  location: string;
  product: string;
};

// The transport owns public DNS/IP validation and redirect validation before
// each connection, HTML-only reads, cancellation and charging. Evidence also
// stays confined to the confirmed domain when it returns from that transport.
export function validateResearchFinding(
  request: NonNullable<ReturnType<typeof prepareCompanyResearch>>,
  finding: unknown,
): CompanyResearchFinding | undefined {
  if (typeof finding !== 'object' || finding === null) return undefined;
  const { url, retrievedAt, location, product } = finding as Record<
    string,
    unknown
  >;
  if (
    typeof url !== 'string' ||
    url.length > 2000 ||
    typeof retrievedAt !== 'string' ||
    !Number.isFinite(Date.parse(retrievedAt)) ||
    typeof location !== 'string' ||
    !location.trim() ||
    location.length > 300 ||
    typeof product !== 'string' ||
    !product.trim() ||
    product.length > 300
  )
    return undefined;
  const parsed = URL.parse(url);
  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    parsed.hostname !== request.domain ||
    parsed.port ||
    parsed.username ||
    parsed.password
  )
    return undefined;
  return { url: parsed.href, retrievedAt, location, product };
}

export type CompanyResearchState = ResearchConsent & {
  // Bind this to the current source, caller, company, profile and revisions.
  binding: string;
};

type CompanyResearchTransport = (request: {
  domain: string;
}) => Promise<unknown>;

// Supply an approved transport with cancellation and an atomic budget reserve.
// This helper has no network client or tools and only returns evidence.
export async function researchCompany(
  load: () => Promise<CompanyResearchState | undefined>,
  transport?: CompanyResearchTransport,
): Promise<
  | { status: 'found'; finding: CompanyResearchFinding }
  | { status: 'manual' | 'invalid' | 'unavailable' | 'stale' }
> {
  const initial = await load();
  const request = initial && prepareCompanyResearch(initial);
  if (!initial || !request || !transport) return { status: 'manual' };
  let response: unknown;
  try {
    response = await transport({ ...request });
  } catch {
    return { status: 'unavailable' };
  }
  const current = await load();
  // The call may have spent the final reservation. Recheck permission and
  // scope, without requiring budget for another call.
  if (
    !current ||
    current.binding !== initial.binding ||
    prepareCompanyResearch({ ...current, budgetAvailable: true })?.domain !==
      request.domain
  )
    return { status: 'stale' };
  const finding = validateResearchFinding(request, response);
  return finding ? { status: 'found', finding } : { status: 'invalid' };
}
