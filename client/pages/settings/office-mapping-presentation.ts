import { definitions } from '../../../server/providers/crm/schema.js';
import { fieldLabelKey, type useCrmText } from '../../components/crm/api.js';
import type { TableChoice } from './office-flows.js';
import type { MappingChoice, MappingKey } from './office-mapping-options.js';

export type MappingCopy = (german: string, english: string) => string;
type Text = ReturnType<typeof useCrmText>['text'];

const types: Record<string, [string, string]> = {
  Text: ['Text', 'Text'],
  text: ['Text', 'Text'],
  textarea: ['Mehrzeiliger Text', 'Long text'],
  email: ['E-Mail-Adresse', 'Email address'],
  'E-Mail': ['E-Mail-Adresse', 'Email address'],
  url: ['Webadresse', 'Web address'],
  Zahl: ['Zahl', 'Number'],
  number: ['Zahl', 'Number'],
  Ganzzahl: ['Ganzzahl', 'Whole number'],
  Dezimalzahl: ['Dezimalzahl', 'Decimal number'],
  Betrag: ['Betrag', 'Amount'],
  Währung: ['Währung', 'Currency'],
  date: ['Datum', 'Date'],
  Datum: ['Datum', 'Date'],
  datetime: ['Datum und Uhrzeit', 'Date and time'],
  'Datum und Uhrzeit': ['Datum und Uhrzeit', 'Date and time'],
  select: ['Auswahlliste', 'Choice list'],
  Auswahlliste: ['Auswahlliste', 'Choice list'],
  boolean: ['Ja / Nein', 'Yes / no'],
  'Ja / Nein': ['Ja / Nein', 'Yes / no'],
  'Ja/Nein': ['Ja / Nein', 'Yes / no'],
  relation: ['Beziehung', 'Relation'],
  Beziehung: ['Beziehung', 'Relation'],
  contacts: ['Kontakte', 'Contacts'],
  country: ['Land', 'Country'],
  subdivision: ['Region', 'Region'],
  multi: ['Mehrfachauswahl', 'Multiple choices'],
  Mehrfachauswahl: ['Mehrfachauswahl', 'Multiple choices'],
  files: ['Dateien', 'Files'],
  Formel: ['Formel', 'Formula'],
};

export function mappingType(type: string | undefined, copy: MappingCopy) {
  const label = type && Object.hasOwn(types, type) ? types[type] : undefined;
  return label ? copy(...label) : type;
}

export function mappingPresentation(
  key: MappingKey,
  option: MappingChoice,
  tables: TableChoice[],
  text: Text,
  copy: MappingCopy,
) {
  const crm =
    option.ref || option.tableId
      ? undefined
      : tables.find((t) => t.name === (option.tableName ?? option.value));
  const entity = crm?.entity;
  function translated(key: string, fallback: string) {
    const translation = text(key);
    return translation === key || translation === 'crm.' + key
      ? fallback
      : translation;
  }
  const tableReference = option.tableName ?? option.value;
  const tableName = entity
    ? translated('entities.' + entity, tableReference)
    : tableReference;
  if (key === 'table')
    return {
      name: tableName,
      detail: entity ? option.value : copy('Profiltabelle', 'Profile table'),
    };
  if (!option.tableName) return { name: option.value };
  const name =
    key === 'source'
      ? option.value.slice(option.tableName.length + 1)
      : option.value;
  const crmField = entity
    ? definitions[entity].fields.find((field) => field.key === name)
    : undefined;
  const label =
    entity && crmField
      ? translated(
          fieldLabelKey(
            entity,
            name,
            crm.read.includes(name) ? text : undefined,
          ),
          name,
        )
      : name;
  const type = mappingType(option.ref?.type ?? crmField?.type, copy);
  return {
    name: label,
    detail: [
      key === 'source' ? tableName : undefined,
      type,
      label !== name ? name : undefined,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
