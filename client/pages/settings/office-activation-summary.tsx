import type { ReactNode } from 'react';
import { officeActivationText } from '../../locales/office-activation.js';
import type { Definition, Version } from './office-draft.js';

type Text = ReturnType<typeof officeActivationText>;

function outputTargets(definition: Definition, text: Text) {
  const output = definition.outputSettings;
  return definition.goals.flatMap((goal) => {
    switch (goal) {
      case 'O1':
        return [[text('display'), output?.format]];
      case 'O2':
        return [
          [
            text('table'),
            ...definition.mapping.map(({ table, field }) =>
              [table, field].filter(Boolean).join(' · '),
            ),
          ],
        ];
      case 'O3':
        return [[text('document'), output?.folder, output?.file]];
      case 'O4':
        return [
          [text('communication'), output?.communication, output?.recipient],
        ];
      case 'O5':
        return [[text('followUp'), output?.task, output?.owner]];
      case 'O6':
        return [[text('handoff'), output?.transfer]];
      default:
        return [];
    }
  });
}

export function ActivationSummary({
  actor,
  version,
  language,
}: {
  actor?: string;
  version: Version;
  language?: string;
}) {
  const text = officeActivationText(language);
  const { definition, revision, sequence } = version;
  const source = definition.sourceSettings;
  const sources = [source?.origin, ...(source?.parts ?? [])].filter(Boolean);
  const outputs = outputTargets(definition, text);
  const fields: readonly [Parameters<Text>[0], ReactNode][] = [
    ['actor', actor || text('signedIn')],
    [
      'purpose',
      <>
        <p>{text('purposeDetail')}</p>
        {definition.instructions?.trim() && (
          <blockquote
            className='whitespace-pre-wrap'
            data-office-cluster='info'
          >
            {definition.instructions}
          </blockquote>
        )}
      </>,
    ],
    [
      'sources',
      <>
        {sources.length > 0 ? (
          <p>{sources.join(' · ')}</p>
        ) : (
          <p>{text('unspecified')}</p>
        )}
        {source?.fileSource && (
          <p>
            {text('files')} · {source.fileSource}
          </p>
        )}
        {source?.before && (
          <p>
            {text('before')} · {source.before}
          </p>
        )}
        {source?.after && (
          <p>
            {text('after')} · {source.after}
          </p>
        )}
      </>,
    ],
    [
      'target',
      <>
        <p>
          {[definition.profileName, definition.name]
            .filter(Boolean)
            .join(' · ') || text('unspecified')}
        </p>
        {outputs.length > 0 && (
          <>
            <span className='text-muted-foreground' data-office-cluster='info'>
              {text('outputs')}
            </span>
            <ul>
              {outputs.map((parts) => (
                <li key={parts[0]}>{parts.filter(Boolean).join(' · ')}</li>
              ))}
            </ul>
          </>
        )}
      </>,
    ],
    ['version', `V${revision} · ${text('sequence')} ${sequence ?? 0}`],
    ['change', text('changeDetail')],
    ['cost', text('costDetail')],
    ['validity', text('validityDetail')],
    ['rollback', text('rollbackDetail')],
    [
      'excluded',
      <>
        <p>{text('excludedDetail')}</p>
        {source?.except && <p>{source.except}</p>}
      </>,
    ],
  ];
  return (
    <section
      aria-label={text('context')}
      className='grid min-w-0 gap-2 wrap-anywhere'
      data-office-cluster='info'
    >
      <h3 className='font-semibold'>{text('context')}</h3>
      <dl className='min-w-0 divide-y'>
        {fields.map(([name, value]) => (
          <div
            key={name}
            className='grid min-w-0 gap-x-3 gap-y-1 py-2 sm:grid-cols-[minmax(8rem,0.6fr)_minmax(0,1.4fr)]'
            data-office-cluster='info'
          >
            <dt className='font-medium'>{text(name)}</dt>
            <dd className='min-w-0'>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
