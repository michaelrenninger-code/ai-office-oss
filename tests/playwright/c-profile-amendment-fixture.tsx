import '../../client/styles.css';
import { createRoot } from 'react-dom/client';
import type {
  OfficeClient,
  Profile,
  ProfilePlanResult,
} from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';

const initial: Profile = {
  id: 'a6000000-0000-4000-8000-000000000001',
  revision: 7,
  scope: 'north',
  name: 'Synthetische Auftragsprüfung',
  subtitle: 'Eingehende Teilmengen prüfen',
  icon: 'sales',
  color: 'copper',
  logo: {
    id: 'a'.repeat(64),
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGOY7qP79tEtAAsmA7qmsPCwAAAAAElFTkSuQmCC',
  },
  labels: [
    {
      id: 'a6000000-0000-4000-8000-000000000002',
      name: 'Einkauf',
      kind: 'contact',
      icon: 'studio',
      color: 'slate',
      active: true,
      related: [],
    },
    {
      id: 'a6000000-0000-4000-8000-000000000003',
      name: 'SynthetischeBestandsprüfung'.repeat(4),
      kind: 'area',
      icon: 'neutral',
      color: 'copper',
      active: true,
      related: [],
    },
    {
      id: 'a6000000-0000-4000-8000-000000000022',
      name: 'Synthetische Folgeprüfung über mehrere Standorte',
      kind: 'area',
      icon: 'neutral',
      color: 'copper',
      active: true,
      related: [],
    },
  ],
  companies: ['synthetic-company'],
  contacts: ['synthetic-contact'],
  accounts: ['synthetic-account'],
  tasks: ['synthetic-task'],
  domains: ['example.test'],
  excluded: ['ignore@example.test'],
  draft: false,
};
let stored = structuredClone(initial);
let lastSettingsBatch: number | undefined;
type Choices = Exclude<ProfilePlanResult, { status: 'blocked' }>['choices'];
const proposals = new Map<string, Choices[number]>();
const audit = {
  plans: [] as {
    id: string;
    revision: number;
    goal: string;
    operation: string;
  }[],
  attempts: [] as {
    proof?: string;
    operation: string;
    revision: number;
    status: number;
  }[],
  writes: [] as Profile[],
  violations: [] as string[],
};
const state = document.body.dataset;
function report() {
  state.audit = JSON.stringify(audit);
  state.stored = JSON.stringify(stored);
}
function unexpected(reason: string): never {
  audit.violations.push(reason);
  report();
  throw Error(reason);
}
const unused = async () => unexpected('Unsupported fixture API call');

const api: OfficeClient = {
  catalog: async () => ({
    profiles: [structuredClone(stored)],
    scopes: [{ id: 'north', name: 'Mandat Nord' }],
    writeScopes: ['north'],
    companies: [
      { id: 'synthetic-company', scope: 'north', name: 'Musterfirma' },
    ],
    contacts: [
      {
        id: 'synthetic-contact',
        scope: 'north',
        companyId: 'synthetic-company',
        name: 'Musterkontakt',
        email: 'contact@example.test',
      },
    ],
    accounts: [{ id: 'synthetic-account', name: 'Testpostfach' }],
    tasks: [
      {
        id: 'synthetic-task',
        companyId: 'synthetic-company',
        dueAt: '2027-01-15T10:00:00Z',
        name: 'Musteraufgabe',
      },
    ],
  }),
  amendProfile: async (target, goal, operation, signal) => {
    if (
      target.id !== stored.id ||
      target.revision !== stored.revision ||
      target.scope !== stored.scope ||
      !goal ||
      !operation ||
      signal.aborted
    )
      unexpected(
        'Amendment lost its original profile, mandate, revision or request',
      );
    audit.plans.push({
      id: target.id,
      revision: target.revision,
      goal,
      operation,
    });
    if (goal.startsWith('Gemischte Feldanlage')) {
      const undo = goal.includes('zurücknehmen');
      const area = stored.labels[1];
      const otherArea = stored.labels[2];
      const fields = Array.from({ length: 12 }, (_, index) => ({
        table: area.name,
        tableId: area.id,
        fieldId:
          'a6000000-0000-4000-8000-' + String(index + 411).padStart(12, '0'),
        field: 'PrüfprotokollmitbesonderslangemOriginalnamen ' + (index + 1),
      }));
      const ids = new Set(fields.map(({ fieldId }) => fieldId));
      if (
        undo &&
        !stored.labels.some(({ id, active }) => ids.has(id) && active)
      ) {
        report();
        return { status: 'blocked' };
      }
      const labels: Profile['labels'] = undo
        ? stored.labels.map((label) =>
            ids.has(label.id) ? { ...label, active: false } : label,
          )
        : [
            ...stored.labels,
            ...fields.map(({ fieldId, field, tableId }) => ({
              id: fieldId,
              name: field,
              active: true,
              related: [tableId],
              kind: 'field' as const,
              icon: 'neutral' as const,
              color: 'copper' as const,
            })),
          ];
      const edits = [
        {
          table: otherArea.name,
          tableId: otherArea.id,
          field: 'Originalfeld Prüftermin',
          fieldId: 'a6000000-0000-4000-8000-000000000398',
          settings: {
            request: {
              fieldEN: undo ? 'Original appointment' : 'Review appointment',
            },
            differences: [
              {
                key: 'fieldEN' as const,
                before: undo ? 'Review appointment' : 'Original appointment',
                after: undo ? 'Original appointment' : 'Review appointment',
              },
            ],
          },
        },
      ];
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: { ...stored, labels },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-mixed-fields',
          columns: [],
          existing: true,
          schema: undo
            ? {
                undoMixedFields: {
                  archives: fields,
                  edits,
                  retained: 7,
                  originalRevision: stored.revision,
                  fingerprint: 'a'.repeat(64),
                },
              }
            : {
                mixedFields: {
                  additions: fields.map((field) => ({
                    ...field,
                    addition: { type: 'Text' as const },
                  })),
                  edits,
                },
              },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (goal.startsWith('Feldeinstellungssatz')) {
      const undo = goal.includes('zurücknehmen');
      if (undo && lastSettingsBatch === undefined) {
        report();
        return { status: 'blocked' };
      }
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: structuredClone(stored),
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-settings-batch',
          columns: [],
          existing: true,
          schema: {
            fieldSettingsBatch: {
              ...(undo && { restoredRevision: lastSettingsBatch }),
              fields: [
                {
                  table: stored.labels[1].name,
                  tableId: stored.labels[1].id,
                  field: 'FeldmitlangemArbeitsoriginalnamen A',
                  fieldId: 'a6000000-0000-4000-8000-000000000311',
                  settings: {
                    request: {
                      alias: undo ? 'Ursprungsanzeige A' : 'Arbeitsanzeige A',
                      fieldEN: undo ? 'Original name' : 'Working name',
                    },
                    differences: [
                      {
                        key: 'alias',
                        before: undo
                          ? 'Arbeitsanzeige A'
                          : 'Ursprungsanzeige A',
                        after: undo ? 'Ursprungsanzeige A' : 'Arbeitsanzeige A',
                      },
                    ],
                  },
                },
                {
                  table: stored.labels[2].name,
                  tableId: stored.labels[2].id,
                  field: 'FeldmitlangemArbeitsoriginalnamen B',
                  fieldId: 'a6000000-0000-4000-8000-000000000312',
                  settings: {
                    request: { precision: undo ? 2 : 3 },
                    differences: [
                      {
                        key: 'precision',
                        before: undo ? '3' : '2',
                        after: undo ? '2' : '3',
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (goal.startsWith('Tabellenanlage')) {
      const undo = goal.includes('zurücknehmen');
      const table = 'WareneingangsprüfungmitlangemOriginalnamen';
      const tableId = 'a6000000-0000-4000-8000-000000000240';
      const fields = Array.from({ length: 12 }, (_, index) => ({
        id: 'a6000000-0000-4000-8000-' + String(index + 241).padStart(12, '0'),
        name: 'FeldmitlangemPrüfprotokollnamen ' + (index + 1),
      }));
      const source = stored.labels[1];
      const outgoing = stored.labels[2];
      const backLink = {
        id: 'a6000000-0000-4000-8000-000000000264',
        name: 'RückverknüpfungmitlangemOriginalnamen',
        table: source.name,
        tableId: source.id,
      };
      if (undo && !stored.labels.find(({ id }) => id === tableId)?.active) {
        report();
        return { status: 'blocked' };
      }
      const labels: Profile['labels'] = undo
        ? stored.labels.map((label) =>
            tableId === label.id ||
            backLink.id === label.id ||
            fields.some(({ id }) => id === label.id)
              ? { ...label, active: false }
              : label,
          )
        : [
            ...stored.labels,
            {
              id: tableId,
              name: table,
              kind: 'area',
              active: true,
              related: [],
              icon: 'neutral',
              color: 'copper',
            },
            ...fields.map((field) => ({
              ...field,
              kind: 'field' as const,
              active: true,
              related: [tableId],
              icon: 'neutral' as const,
              color: 'copper' as const,
            })),
            {
              id: backLink.id,
              name: backLink.name,
              kind: 'field',
              active: true,
              related: [source.id],
              icon: 'neutral',
              color: 'copper',
            },
          ];
      const shared = { table, tableId };
      const schema: Choices[number]['review']['schema'] = undo
        ? {
            ...shared,
            undoTableCreation: {
              fields,
              addedRevision: stored.revision,
              retained: 932,
              links: [backLink],
              retainedLinked: 7,
              fingerprint: 'b'.repeat(64),
            },
          }
        : {
            ...shared,
            tableCreation: fields.map(({ id, name }, index) => ({
              fieldId: id,
              field: name,
              addition:
                index === 0
                  ? {
                      type: 'Beziehung',
                      settings: { relationId: outgoing.id },
                      relationName: outgoing.name,
                    }
                  : { type: 'Ganzzahl', settings: { initial: '7' } },
            })),
            linkedFields: [
              {
                fieldId: backLink.id,
                tableId: source.id,
                table: source.name,
                field: backLink.name,
                addition: {
                  type: 'Beziehung',
                  settings: { relationId: tableId },
                  relationName: table,
                },
              },
            ],
          };
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: { ...structuredClone(stored), labels },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-table-creation',
          columns: [],
          existing: true,
          schema,
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (goal.startsWith('Feldsatz')) {
      const area = stored.labels[1];
      const across = goal.includes('tabellenübergreifend');
      const undo = goal.includes('zurücknehmen');
      const fields = Array.from({ length: 12 }, (_, index) => {
        const destination = across && index % 2 ? stored.labels[2] : area;
        return {
          id:
            'a6000000-0000-4000-8000-' +
            String(index + (across ? 181 : 81)).padStart(12, '0'),
          name: 'PrüfprotokollangabemitlangemOriginalnamen ' + (index + 1),
          table: destination.name,
          tableId: destination.id,
        };
      });
      if (
        undo &&
        fields.some(
          ({ id }) => !stored.labels.find((label) => label.id === id)?.active,
        )
      ) {
        report();
        return { status: 'blocked' };
      }
      const labels: Profile['labels'] = undo
        ? stored.labels.map((label) =>
            fields.some(({ id }) => id === label.id)
              ? { ...label, active: false }
              : label,
          )
        : [
            ...stored.labels,
            ...fields.map(({ id, name, tableId }) => ({
              id,
              name,
              kind: 'field' as const,
              active: true,
              related: [tableId],
              color: 'copper' as const,
              icon: 'neutral' as const,
            })),
          ];
      const shared = { table: area.name, tableId: area.id };
      const evidence = {
        addedRevision: stored.revision,
        retained: 932,
        fingerprint: 'b'.repeat(64),
      };
      const additions = fields.map(({ id, name, ...destination }) => ({
        ...destination,
        fieldId: id,
        field: name,
        addition: { type: 'Ganzzahl' as const, settings: { initial: '7' } },
      }));
      const schema: Choices[number]['review']['schema'] = undo
        ? across
          ? { undoAcrossTables: { fields, ...evidence } }
          : {
              ...shared,
              undoFieldBatch: {
                fields: fields.map(({ id, name }) => ({ id, name })),
                ...evidence,
              },
            }
        : across
          ? { crossTableAdditions: additions }
          : {
              ...shared,
              additions: additions.map(({ fieldId, field, addition }) => ({
                fieldId,
                field,
                addition,
              })),
            };
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: { ...structuredClone(stored), labels },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-field-batch',
          columns: [],
          existing: true,
          schema,
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (/^(Feld|Datenbereich) (archivieren|reaktivieren)/u.test(goal)) {
      const area = stored.labels[1];
      const field = stored.labels.at(-1)!;
      const isTable = goal.startsWith('Datenbereich');
      const active = goal.includes('reaktivieren');
      const target = isTable ? area : field;
      const stateName = active ? ('active' as const) : ('archived' as const);
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: {
          ...structuredClone(stored),
          labels: stored.labels.map((label) =>
            label.id === target.id ? { ...label, active } : label,
          ),
        },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-lifecycle',
          columns: [],
          existing: true,
          schema: isTable
            ? {
                tableId: area.id,
                table: area.name,
                tableLifecycle: {
                  state: stateName,
                  retained: 932,
                  fields: 1,
                  fingerprint: 'b'.repeat(64),
                },
              }
            : {
                tableId: area.id,
                fieldId: field.id,
                table: area.name,
                field: field.name,
                lifecycle: {
                  state: stateName,
                  retained: 932,
                  writable: active,
                  fingerprint: 'b'.repeat(64),
                },
              },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (goal.startsWith('Anzeigealias')) {
      const area = stored.labels[1];
      const field = stored.labels.at(-1)!;
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: structuredClone(stored),
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-field-alias',
          columns: [],
          existing: true,
          schema: {
            tableId: area.id,
            fieldId: field.id,
            table: area.name,
            field: field.name,
            aliasChange: { to: 'Menge geprüft' },
          },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (
      goal.startsWith('Feldvorgabe') ||
      goal.startsWith('Vorherige Feldvorgabe')
    ) {
      const restoring = goal.startsWith('Vorherige');
      const area = stored.labels[1];
      const field = stored.labels.at(-1)!;
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: structuredClone(stored),
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-field-settings',
          columns: [],
          existing: true,
          schema: {
            tableId: area.id,
            fieldId: field.id,
            table: area.name,
            field: field.name,
            settingsChange: {
              request: {
                initialLabels: [restoring ? 'Messprüfung' : 'Sichtprüfung'],
                alias: restoring ? 'Qualitätsprüfung' : 'Sichtprüfung Lager',
              },
              ...(restoring && { restoring: true }),
              differences: [
                {
                  key: 'initial',
                  before: restoring ? 'Sichtprüfung' : 'Messprüfung',
                  after: restoring ? 'Messprüfung' : 'Sichtprüfung',
                },
                {
                  key: 'alias',
                  before: restoring ? 'Sichtprüfung Lager' : 'Qualitätsprüfung',
                  after: restoring ? 'Qualitätsprüfung' : 'Sichtprüfung Lager',
                },
              ],
            },
          },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (goal.startsWith('Neues Feld')) {
      const area = stored.labels[1];
      const field = {
        id: 'a6000000-0000-4000-8000-000000000009',
        name: 'BestätigtePrüfmenge'.repeat(6),
        kind: 'field' as const,
        icon: 'neutral',
        color: 'copper',
        active: true,
        related: [area.id],
      };
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: {
          ...structuredClone(stored),
          labels: [...stored.labels, field],
        },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-field',
          columns: [],
          existing: true,
          schema: {
            tableId: area.id,
            fieldId: field.id,
            table: area.name,
            field: field.name,
            addition: {
              type: 'Auswahlliste',
              settings: {
                fieldEN: 'Inspection grade',
                items: [
                  'Sichtprüfung',
                  'Messprüfung',
                  'Vergleich',
                  'Kontrolle',
                  'Abgleich',
                  'Eingang',
                ].map((label, i) => ({
                  id: 'a6000000-0000-4000-8000-00000000001' + i,
                  label,
                  initial: i === 1,
                })),
              },
            },
          },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    if (/^(Typwechsel|Beziehungswechsel)/u.test(goal)) {
      const relation = {
        from: {
          id: 'a6000000-0000-4000-8000-000000000005',
          name: 'Altes Lager',
        },
        to: { id: 'a6000000-0000-4000-8000-000000000006', name: 'Neues Lager' },
        mapping: [
          {
            from: {
              id: 'a6000000-0000-4000-8000-000000000007',
              name: 'Fach Nord',
            },
            to: {
              id: 'a6000000-0000-4000-8000-000000000008',
              name: 'Fach Süd',
            },
          },
        ],
      };
      const choice: Choices[number] = {
        label: stored.name,
        consequence: '',
        profile: structuredClone(stored),
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-schema',
          columns: [],
          existing: true,
          schema: {
            tableId: 'a6000000-0000-4000-8000-000000000003',
            fieldId: 'a6000000-0000-4000-8000-000000000004',
            table: 'SynthetischeBestandsprüfung'.repeat(4),
            field: 'BestätigtePrüfmenge'.repeat(6),
            ...(goal.startsWith('Beziehungswechsel')
              ? { relation }
              : { from: 'Text', to: 'Ganzzahl' }),
            affected: 9632,
            proof: 'a'.repeat(64),
          },
        },
      };
      proposals.set(choice.review.proof, choice);
      report();
      return { status: 'preview', choices: [choice] };
    }
    const choices: Choices = [
      ['Restmengen prüfen', 'Teillieferungen bleiben bis zur Restmenge offen.'],
      [
        'Lieferrückstände prüfen',
        'Der bisherige Arbeitsbereich bleibt erhalten.',
      ],
    ].map(([label, consequence], index) => {
      const choice = {
        label,
        consequence,
        profile: { ...structuredClone(stored), name: label },
        review: {
          context: 'fixture-context-' + operation,
          proof: operation + '-' + index,
          columns: [],
          existing: true as const,
        },
      };
      proposals.set(choice.review.proof, choice);
      return choice;
    });
    report();
    return {
      status: 'question',
      question: 'Welche Bezeichnung passt zur Auftragsprüfung?',
      reason: 'Zwei Formulierungen passen zu deinem Wunsch.',
      recommended: 0,
      choices,
    };
  },
  save: async (profile, operation, origin, review) => {
    const proposal = review && proposals.get(review.proof);
    if (
      !operation ||
      origin !== undefined ||
      !proposal ||
      !review ||
      review.context !== proposal.review.context ||
      review.existing !== true ||
      review.columns.length !== 0 ||
      JSON.stringify(review.schema) !==
        JSON.stringify(proposal.review.schema) ||
      JSON.stringify(profile) !== JSON.stringify(proposal.profile)
    )
      unexpected('Save did not use the exact reviewed existing profile');
    const rejection = Number(state.rejectSave);
    if (rejection === 409)
      stored = { ...stored, revision: stored.revision + 1 };
    const status =
      rejection === 403
        ? 403
        : profile.revision !== stored.revision
          ? 409
          : 200;
    audit.attempts.push({
      proof: review.proof,
      operation,
      revision: profile.revision,
      status,
    });
    if (status !== 200) {
      report();
      throw Object.assign(Error('Synthetic amendment rejected'), { status });
    }
    stored = { ...structuredClone(profile), revision: profile.revision + 1 };
    if (review.schema && 'fieldSettingsBatch' in review.schema)
      lastSettingsBatch =
        review.schema.fieldSettingsBatch.restoredRevision === undefined
          ? stored.revision
          : undefined;
    audit.writes.push(stored);
    report();
    return structuredClone(stored);
  },
  list: unused,
  detail: unused,
  preview: unused,
  confirm: unused,
  undo: unused,
  later: unused,
  history: unused,
};
report();
createRoot(document.getElementById('root')!).render(<Editor api={api} />);
