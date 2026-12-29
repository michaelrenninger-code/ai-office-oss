import { ArrowRight, Check, ChevronDown, Columns3, Table2 } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '#components/ui/button';
import { useCrmText } from '../../components/crm/api.js';
import type { TableChoice } from './office-flows.js';
import type {
  mappingOptions,
  MappingKey,
  MappingRow,
} from './office-mapping-options.js';
import {
  mappingPresentation,
  mappingType,
  type MappingCopy,
} from './office-mapping-presentation.js';
import './office-mapping-path.css';

export function MappingPath({ children }: { children: ReactNode }) {
  return <div className='office-mapping-path'>{children}</div>;
}

const icons = { source: Columns3, table: Table2, field: Columns3 };

export function MappingChoiceCard({
  side,
  label,
  row,
  tableId,
  menu,
  tables,
  copy,
  disabled,
  waiting,
  onChange,
  children,
}: {
  side: MappingKey;
  label: string;
  row: MappingRow;
  tableId?: string;
  menu: ReturnType<typeof mappingOptions>;
  tables: TableChoice[];
  copy: MappingCopy;
  disabled?: boolean;
  waiting?: boolean;
  onChange: (id: string) => void;
  children?: ReactNode;
}) {
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const options = menu.options(side, row, tableId);
  const selected = menu.choice(side, row, tableId);
  const identity = menu.identityChoice(side, row, tableId);
  const current =
    identity && mappingPresentation(side, identity, tables, text, copy);
  const binding =
    side === 'source'
      ? row.sourceBinding
      : side === 'field'
        ? row.binding
        : undefined;
  const typeChanged = Boolean(
    binding && identity?.ref && binding.type !== identity.ref.type,
  );
  const renamed = Boolean(
    identity && row[side] && row[side] !== identity.value,
  );
  const unavailable = !identity && Boolean(row[side] || binding);
  const closed = disabled || waiting || !options.length;
  const expanded = open && !closed;
  const Icon = icons[side];
  const empty =
    side === 'field' && !menu.choice('table', row, tableId)
      ? copy('Zieltabelle zuerst wählen', 'Choose a target table first')
      : copy('Keine berechtigten Optionen', 'No permitted options');
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className='office-mapping-choice'
      data-mapping-side={side}
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      {side !== 'source' && (
        <ArrowRight className='office-mapping-arrow' aria-hidden='true' />
      )}
      <Button
        ref={trigger}
        type='button'
        variant='outline'
        data-office-action=''
        className='office-mapping-card'
        data-selected={Boolean(selected)}
        disabled={closed}
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setOpen(!expanded)}
      >
        <Icon className='office-mapping-icon' aria-hidden='true' />
        <span className='office-mapping-card-text'>
          <span>{label}</span>
          <strong>{current?.name || copy('Auswählen', 'Select')}</strong>
          {current?.detail && <small>{current.detail}</small>}
        </span>
        <ChevronDown className='office-mapping-chevron' aria-hidden='true' />
      </Button>
      <div
        id={listId}
        className='office-mapping-options'
        role='group'
        aria-label={label}
        hidden={!expanded}
      >
        {expanded &&
          options.map((option) => {
            const detail = mappingPresentation(
              side,
              option,
              tables,
              text,
              copy,
            );
            const active = selected?.id === option.id;
            return (
              <Button
                key={option.id}
                type='button'
                variant='outline'
                data-office-action=''
                data-selected={active}
                aria-pressed={active}
                className='office-mapping-option'
                onClick={() => {
                  if (!active) onChange(option.id);
                  close();
                }}
              >
                <span className='office-mapping-card-text'>
                  <strong>{detail.name}</strong>
                  {detail.detail && <small>{detail.detail}</small>}
                </span>
                {active && <Check aria-hidden='true' />}
              </Button>
            );
          })}
      </div>
      {waiting ? (
        <small role='status'>
          {copy('Feldrechte werden geladen …', 'Loading field permissions …')}
        </small>
      ) : (
        <>
          {typeChanged && (
            <small role='alert' className='office-mapping-warning'>
              {copy('Datentyp geändert', 'Field type changed')} ·{' '}
              {mappingType(binding?.type, copy)} →{' '}
              {mappingType(identity?.ref?.type, copy)}.{' '}
              {copy('Feld erneut auswählen.', 'Select the field again.')}
            </small>
          )}
          {renamed && (
            <small className='office-mapping-note'>
              {copy('Umbenannt · gleiche ID', 'Renamed · same ID')}
            </small>
          )}
          {unavailable && (
            <small role='alert' className='office-mapping-warning'>
              {text('fieldUnavailable')}
            </small>
          )}
          {!options.length && !unavailable && (
            <small className='office-mapping-note'>{empty}</small>
          )}
        </>
      )}
      {children}
    </div>
  );
}
