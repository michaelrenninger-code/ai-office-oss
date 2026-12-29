import { Building2, Handshake, Link2, Radar, Users } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import {
  toText,
  fieldLabelKey,
  useCrmScopeKey,
  useCrmText,
  useMetadata,
  type CrmRecord,
  type Data,
  type Entity,
} from './api.js';
import { recordTitle } from './lookups.js';
import { useDebounced, useMatches } from './record-search.js';
import { TaskSearchChip, type SearchOption } from './task-quick.js';

// A new task's chips that search (RecordForm's quick mode): the record it
// concerns, one lead, company or opportunity found by one search across the
// three, as Clarify's record chip does; and the colleagues taking part.

// The colleagues listed before a name is typed.
const PEOPLE = 8;

const arrayOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(toText) : [];

interface TaskLinkProps {
  input: Data;
  onChange: (changes: Data) => void;
  // The names the form already knows (records it opened with or picked).
  names: Record<string, string>;
}

export function TaskLinkChips(props: TaskLinkProps): ReactElement {
  const scope = useCrmScopeKey();
  return <ScopedTaskLinkChips data-office-cluster='control' key={JSON.stringify(scope)} {...props} />;
}

function ScopedTaskLinkChips({ input, onChange, names }: TaskLinkProps): ReactElement | null {
  const { text, language } = useCrmText();
  const { data: meta } = useMetadata();
  const [recordSearch, setRecordSearch] = useState('');
  const [peopleSearch, setPeopleSearch] = useState('');
  // What was picked here, by id, so a chip names it at once.
  const [known, setKnown] = useState<Record<string, string>>({});
  const recordQuery = useDebounced(recordSearch);
  // Only an open picker needs matching records.
  const [looking, setLooking] = useState(false);
  const canRead = (entity: Entity): boolean => Boolean(meta?.permissions[entity]?.read);
  const leadMatches = useMatches('leads', recordQuery, looking && canRead('leads'), {
    excludeStatus: 'converted',
  });
  const companyMatches = useMatches('companies', recordQuery, looking && canRead('companies'));
  const dealMatches = useMatches('opportunities', recordQuery, looking && canRead('opportunities'));
  const searching = looking && (recordQuery !== recordSearch || [leadMatches, companyMatches, dealMatches].some((match) => match.loading));
  const failed = [leadMatches, companyMatches, dealMatches].some((match) => match.failed);
  const rows = (matches: typeof leadMatches) => recordQuery === recordSearch ? matches.rows : [];
  const leads = rows(leadMatches);
  const companies = rows(companyMatches);
  const opportunities = rows(dealMatches);
  if (!meta) return null;
  const listed = (items: string[]): string =>
    items.join(language.startsWith('zh') ? '、' : ', ');
  const options = (entity: Entity, records: CrmRecord[], titles: Record<string, string>): SearchOption[] =>
    records.map((record) => ({
      id: toText(record.id),
      label: recordTitle(entity, record, titles),
    })).filter(({ id, label }) => id && label);
  const linkedId = toText(input.opportunityId || input.leadId || input.companyId);
  const linkedEntity = input.opportunityId
    ? 'opportunities'
    : input.leadId
      ? 'leads'
      : 'companies';
  const linkedMatch = linkedEntity === 'opportunities'
    ? dealMatches : linkedEntity === 'leads' ? leadMatches : companyMatches;
  const linked = canRead(linkedEntity) && !linkedMatch.failed
    ? known[linkedEntity + '/' + linkedId] ?? names[linkedId] ?? ''
    : '';
  const LinkedIcon = input.opportunityId
    ? Handshake
    : input.leadId
      ? Radar
      : input.companyId
        ? Building2
        : Link2;
  const colleagues = arrayOf(input.internalParticipants);
  const colleagueNames = colleagues
    .map((id) => meta.users.find((u) => u.id === id && !u.disabled && u.roles.length)?.name)
    .filter((name): name is string => Boolean(name));
  const team = meta.users.filter(
    (u) =>
      !u.disabled &&
      u.roles.length &&
      (!peopleSearch.trim() ||
        u.name.toLowerCase().includes(peopleSearch.trim().toLowerCase())),
  );
  const toggle = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((v) => v !== id) : [...list, id];
  return (
    <>
      <TaskSearchChip
        icon={<LinkedIcon />}
        label={linked || text('taskQuick.record')}
        empty={!linkedId}
        feedback={{
          status: searching ? text('globalSearch.searching') : undefined,
          error: !searching && failed ? text('globalSearch.failed') : undefined,
          empty: text('globalSearch.noResults'),
        }}
        placeholder={toText(text('taskQuick.searchRecords'))}
        groups={[
          {
            key: 'leads',
            selected: new Set(linkedEntity === 'leads' ? [linkedId] : []),
            title: toText(text('entities.leads')),
            options: options('leads', leads, leadMatches.titles),
          },
          {
            key: 'companies',
            selected: new Set(linkedEntity === 'companies' ? [linkedId] : []),
            title: toText(text('entities.companies')),
            options: options('companies', companies, companyMatches.titles),
          },
          {
            key: 'opportunities',
            selected: new Set(linkedEntity === 'opportunities' ? [linkedId] : []),
            title: toText(text('entities.opportunities')),
            options: options('opportunities', opportunities, dealMatches.titles),
          },
        ]}
        selected={new Set()}
        onSearch={setRecordSearch}
        onOpenChange={setLooking}
        clearLabel={toText(text('taskQuick.clear'))}
        onClear={() =>
          onChange({
            leadId: null,
            companyId: null,
            opportunityId: null,
          })
        }
        onPick={(group, option) => {
          setKnown((current) => ({ ...current, [group + '/' + option.id]: option.label }));
          const key =
            group === 'leads'
              ? 'leadId'
              : group === 'companies'
                ? 'companyId'
                : 'opportunityId';
          // One record: picking the one linked takes it out.
          if (group === linkedEntity && linkedId === option.id)
            return onChange({
              leadId: null,
              companyId: null,
              opportunityId: null,
            });
          // A deal carries its company, so the task shows on the company too.
          const deal = opportunities.find((r) => toText(r.id) === option.id);
          const company =
            key === 'companyId'
              ? option.id
              : key === 'opportunityId'
                ? toText(deal?.companyId ?? '') || null
                : null;
          onChange({
            leadId: key === 'leadId' ? option.id : null,
            companyId: company,
            opportunityId: key === 'opportunityId' ? option.id : null,
          });
        }}
      />
      <TaskSearchChip
        icon={<Users />}
        label={listed(colleagueNames) || text(fieldLabelKey('tasks', 'internalParticipants', text, 'fields.internalParticipants'))}
        feedback={{ empty: text('globalSearch.noResults') }}
        empty={!colleagues.length}
        multiple
        placeholder={toText(text('taskQuick.searchPeople'))}
        groups={[
          {
            key: 'users',
            options: team.map((u) => ({ id: u.id, label: u.name })),
          },
        ]}
        selected={new Set(colleagues)}
        onSearch={setPeopleSearch}
        limit={PEOPLE}
        clearLabel={toText(text('taskQuick.clear'))}
        onClear={() => onChange({ internalParticipants: [] })}
        onPick={(_group, option) =>
          onChange({ internalParticipants: toggle(colleagues, option.id) })
        }
      />
    </>
  );
}
