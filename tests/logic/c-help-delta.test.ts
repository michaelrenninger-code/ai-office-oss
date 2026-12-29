import { describe, expect, it, vi } from 'vitest';
import {
  prepareProfileHelp,
  suggestProfiles,
  type ProfileHelpInput,
} from '../../server/providers/crm/c-help.js';
import { researchCompany } from '../../server/providers/crm/c-help-research.js';

const mail = { id: 'm1', revision: 'r1', address: 'lea@synthetic.example' };
const profiles = ['p1', 'p2'].map((id) => ({
  id,
  name: 'Ein sehr langer fiktiver Profilname '.repeat(3),
  scope: id,
  revision: 1,
  draft: false,
  contacts: [],
  domains: [mail.address],
  excluded: [],
}));
const catalog = { contacts: [] };
const state = (candidates = profiles) => ({
  request: prepareProfileHelp('op', 'user', catalog, mail, candidates),
  modelAllowed: true,
  modelRevision: 'local-model@1',
  budgetAvailable: true,
});

const researchState = {
  requested: true,
  sourceAllowed: true,
  centrallyAllowed: true,
  budgetAvailable: true,
  companyDomain: 'NORDLICHT-FIKTIV.DE',
  binding: 'operation:user:mail:profile:company:revisions',
  privateMail: 'SYNTHETIC PRIVATE CONTENT',
};

describe('P06 / X10 – bounded enrichment contracts', () => {
  it('resolves equivalent manual, model-assisted and read-only simulation candidates without ranking the tie', async () => {
    const model = vi.fn(async (input: ProfileHelpInput) =>
      [...input.candidates].reverse(),
    );
    const manual = await suggestProfiles(async () => state());
    const assisted = await suggestProfiles(async () => state(), model);
    const simulation = await suggestProfiles(async () => state(), model);
    expect(manual).toEqual({
      status: 'manual',
      matches: [
        { profileId: 'p1', reason: 'address' },
        { profileId: 'p2', reason: 'address' },
      ],
    });
    expect(assisted).toEqual({ status: 'suggested', matches: manual.matches });
    expect(simulation).toEqual(assisted);
    expect(model.mock.calls).toEqual([
      [state().request.input],
      [state().request.input],
    ]);
    expect(model.mock.calls[0][0]).toEqual({
      version: 1,
      candidates: [
        { profileId: 'p1', revision: 1, reason: 'address' },
        { profileId: 'p2', revision: 1, reason: 'address' },
      ],
    });
  });

  it('keeps manual candidates when model use, budget or network is unavailable', async () => {
    const model = vi.fn(async (_input: ProfileHelpInput) => {
      throw new Error('test network is offline');
    });
    const manual = await suggestProfiles(async () => state());
    for (const disabled of [
      { modelAllowed: false },
      { budgetAvailable: false },
    ]) {
      expect(
        await suggestProfiles(async () => ({ ...state(), ...disabled }), model),
      ).toEqual(manual);
    }
    expect(await suggestProfiles(async () => state([]), model)).toEqual({
      status: 'manual',
      matches: [],
    });
    expect(model).not.toHaveBeenCalled();
    expect(await suggestProfiles(async () => state(), model)).toEqual({
      status: 'unavailable',
      matches: manual.matches,
    });
    expect(model).toHaveBeenCalledTimes(1);
  });

  it('rejects prepared model instructions and suppresses a late result after a profile switch or revocation', async () => {
    const manual = await suggestProfiles(async () => state());
    const prepared = (input: ProfileHelpInput) =>
      Promise.resolve(
        input.candidates.map((candidate) => ({
          ...candidate,
          action: 'confirm',
        })),
      );
    expect(await suggestProfiles(async () => state(), prepared)).toEqual({
      status: 'invalid',
      matches: manual.matches,
    });
    for (const replacement of [
      state(profiles.slice(1)),
      { ...state(), modelRevision: 'local-model@2' },
      undefined,
    ]) {
      let current: ReturnType<typeof state> | undefined = state();
      const model = async (input: ProfileHelpInput) => {
        current = replacement;
        return input.candidates;
      };
      expect(await suggestProfiles(async () => current, model)).toEqual({
        status: 'stale',
        matches: [],
      });
    }
  });

  it('makes zero research calls without consent, source permission, central approval or budget', async () => {
    const transport = vi.fn();
    for (const flag of [
      'requested',
      'sourceAllowed',
      'centrallyAllowed',
      'budgetAvailable',
    ] as const) {
      expect(
        await researchCompany(
          async () => ({ ...researchState, [flag]: false }),
          transport,
        ),
      ).toEqual({ status: 'manual' });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('passes only the confirmed domain, contains network loss and rejects foreign or late findings', async () => {
    const transport = vi.fn(
      async (_request: { domain: string }): Promise<unknown> => {
        throw new Error('test network is offline');
      },
    );
    const load = async () => researchState;
    expect(await researchCompany(load, transport)).toEqual({
      status: 'unavailable',
    });
    expect(transport.mock.calls).toEqual([[{ domain: 'nordlicht-fiktiv.de' }]]);
    const valid = {
      url: 'https://nordlicht-fiktiv.de/products',
      retrievedAt: '2026-12-26T14:00:00Z',
      location: 'Produkte',
      product: 'Fiktives Produkt',
    };
    transport.mockResolvedValueOnce({
      ...valid,
      url: 'https://foreign.example/products',
    });
    expect(await researchCompany(load, transport)).toEqual({
      status: 'invalid',
    });
    let stillAllowed = true;
    transport.mockImplementationOnce(async () => {
      stillAllowed = false;
      return valid;
    });
    expect(
      await researchCompany(
        async () => ({ ...researchState, sourceAllowed: stillAllowed }),
        transport,
      ),
    ).toEqual({ status: 'stale' });
    let hasBudget = true;
    transport.mockImplementationOnce(async () => {
      hasBudget = false;
      return { ...valid, action: 'send CRM contents', contactId: 'injected' };
    });
    expect(
      await researchCompany(
        async () => ({ ...researchState, budgetAvailable: hasBudget }),
        transport,
      ),
    ).toEqual({ status: 'found', finding: valid });
  });
});
