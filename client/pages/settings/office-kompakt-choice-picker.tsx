import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { useLayoutEffect, useRef, useState } from 'react';
import type { useCrmApi } from '../../components/crm/api.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import type { FlowProposalResult, Version } from './office-draft.js';
import {
  agentValue,
  choicePageSize,
  choiceQueryField,
  mappingChoiceField,
  flowChoiceRequest,
  readFlowChoicePage,
  readTablesField,
  transferField,
  type ChoiceField,
  type FlowChoice,
} from './office-kompakt-choices.js';

const copy = {
  field: ['Feld für die Optionssuche', 'Field to search', '选项搜索字段'],
  query: ['Name oder ID', 'Name or ID', '名称或 ID'],
  search: [
    'Zulässige Optionen suchen',
    'Search allowed options',
    '搜索允许的选项',
  ],
  loading: ['Suche läuft …', 'Searching…', '正在搜索…'],
  more: ['Weitere Treffer laden', 'Load more results', '加载更多结果'],
  choose: ['Auswählen', 'Select', '选择'],
  remove: ['Entfernen', 'Remove', '移除'],
  empty: [
    'Keine passenden Optionen gefunden.',
    'No matching options found.',
    '未找到匹配选项。',
  ],
  unavailable: [
    'Für dieses Feld sind keine Optionen verfügbar.',
    'Options are unavailable for this field.',
    '此字段无可用选项。',
  ],
  retry: [
    'Suche nicht verfügbar oder geändert. Bitte erneut suchen.',
    'Search is unavailable or has changed. Search again.',
    '搜索不可用或已变更，请重试。',
  ],
  step: ['Schritt', 'Step', '步骤'],
  transfer: ['Weitergabe an Fachagent', 'Handoff agent', '交接智能体'],
  addMapping: ['Zuordnung ergänzen', 'Add mapping', '添加映射'],
} as const;

export function FlowChoicePicker({
  plan,
  api,
  onSelect,
  onAddMapping,
  agentQuery,
  language,
}: {
  plan: Version;
  api: ReturnType<typeof useCrmApi>;
  onSelect: (field: ChoiceField, choice: FlowChoice) => void;
  onAddMapping?: () => void;
  agentQuery?: string;
  language?: string;
}) {
  const locale = language?.startsWith('en')
    ? 1
    : language?.startsWith('zh')
      ? 2
      : 0;
  const officeText = (key: keyof typeof copy) => copy[key][locale];
  const { field: fieldLabel } = flowProposalText(language);
  const agentFields = (plan.definition.steps ?? []).flatMap(
    ({ id, type }, index) =>
      type === 'Agent'
        ? [
            {
              id: `steps.${id}.agent` as const,
              label: `${officeText('step')} ${index + 1} · ${fieldLabel('agent')}`,
            },
          ]
        : [],
  );
  const fields: { id: ChoiceField; label: string }[] = [
    ...agentFields,
    ...(!agentFields.length
      ? [{ id: 'agent' as const, label: fieldLabel('agent') }]
      : []),
    { id: readTablesField, label: fieldLabel('readTables') },
    ...(plan.definition.goals.includes('O2')
      ? plan.definition.mapping.flatMap((_, index) =>
          (['sourceId', 'targetId'] as const).map((side) => ({
            id: `mapping.${index}.${side}` as const,
            label: `${fieldLabel('mapping')} ${index + 1} · ${fieldLabel(side)}`,
          })),
        )
      : []),
    ...(plan.definition.outputSettings && plan.definition.goals.includes('O6')
      ? [
          {
            id: transferField as typeof transferField,
            label: officeText('transfer'),
          },
        ]
      : []),
  ];
  const [selectedField, setSelectedField] = useState<ChoiceField>(fields[0].id);
  const field = fields.some(({ id }) => id === selectedField)
    ? selectedField
    : fields[0].id;
  const [query, setQuery] = useState(agentQuery?.slice(0, 200) ?? '');
  const [searchState, setSearchState] = useState<{
    plan: Version;
    api: typeof api;
    page?: ReturnType<typeof readFlowChoicePage>;
    pending?: boolean;
    failed?: boolean;
  }>();
  const { page, pending, failed } =
    searchState?.plan === plan && searchState.api === api ? searchState : {};
  const request = useRef<AbortController>(undefined);

  function reset() {
    request.current?.abort();
    setSearchState(undefined);
  }
  useLayoutEffect(() => {
    return () => request.current?.abort();
  }, [plan, api]);

  async function search(offset = 0) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearchState({
      plan,
      api,
      page: offset ? page : undefined,
      pending: true,
    });
    const q = query.trim();
    const input = flowChoiceRequest(plan, field);
    const params = new URLSearchParams({
      sourceFor: choiceQueryField(field),
      q,
      offset: String(offset),
      limit: String(choicePageSize),
    });
    try {
      const { data } = await api<{ data: FlowProposalResult }>(
        `systemSettings/officeFlows/proposal?${params}`,
        'POST',
        input,
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const result = readFlowChoicePage(data, input, field, q, offset);
      if (
        offset &&
        (result.unavailable || !page || result.context !== page.context)
      )
        throw Error('Choice context changed');
      const sources = [
        ...(offset ? (page?.sources ?? []) : []),
        ...result.sources,
      ];
      setSearchState({
        plan,
        api,
        page: {
          ...result,
          sources: [
            ...new Map(sources.map((choice) => [choice.id, choice])).values(),
          ],
        },
      });
    } catch {
      if (!controller.signal.aborted)
        setSearchState({ plan, api, failed: true });
    }
  }

  const nextOffset = page?.nextOffset;
  const many = field === readTablesField;
  const mapping = mappingChoiceField(field);
  const row = mapping && plan.definition.mapping[mapping.row];
  const values = many
    ? plan.definition.sourceSettings?.readTables
    : [
        mapping && row
          ? mapping.side === 'sourceId'
            ? row.source
            : [row.table, row.field].filter(Boolean).join('.')
          : agentValue(plan.definition, field),
      ].filter(Boolean);
  return (
    <section className='r-composer' data-office-flow-choices=''>
      <OfficeSelect
        label={officeText('field')}
        clearable={false}
        options={fields.map(({ id, label }) => ({ id, name: label }))}
        placeholder={''}
        value={field}
        onChange={(next) => {
          reset();
          setSelectedField(next as ChoiceField);
          setQuery('');
        }}
      />
      {onAddMapping && (
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          disabled={plan.definition.mapping.length >= 100}
          onClick={() => {
            reset();
            setSelectedField(
              `mapping.${plan.definition.mapping.length}.sourceId`,
            );
            setQuery('');
            onAddMapping();
          }}
        >
          {officeText('addMapping')}
        </Button>
      )}
      {values?.length ? <p>{values.join(' · ')}</p> : null}
      <label>
        {officeText('query')}
        <Input
          value={query}
          maxLength={200}
          onChange={(event) => {
            reset();
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void search();
            }
          }}
        />
      </label>
      <Button
        variant='ghost'
        type='button'
        data-office-action=''
        disabled={pending}
        onClick={() => void search()}
      >
        {officeText('search')}
      </Button>
      {pending && <p role='status'>{officeText('loading')}</p>}
      {failed && <p role='alert'>{officeText('retry')}</p>}
      {page && !page.sources.length && !pending && (
        <p role='status'>
          {officeText(page.unavailable ? 'unavailable' : 'empty')}
        </p>
      )}
      {!!page?.sources.length && (
        <ul className='space-y-1'>
          {page.sources.map((choice) => (
            <li className='flex flex-wrap items-center gap-x-2' key={choice.id}>
              <span className='break-all'>
                {choice.label} · {choice.id}
              </span>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                disabled={pending}
                aria-label={`${officeText(many && values?.includes(choice.id) ? 'remove' : 'choose')} ${choice.label} (${choice.id})`}
                onClick={() => {
                  reset();
                  onSelect(field, choice);
                }}
              >
                {officeText(
                  many && values?.includes(choice.id) ? 'remove' : 'choose',
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {nextOffset != null && (
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          disabled={pending}
          onClick={() => void search(nextOffset)}
        >
          {officeText('more')}
        </Button>
      )}
    </section>
  );
}
