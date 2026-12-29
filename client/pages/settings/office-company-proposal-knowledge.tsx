import type { companyProposalText } from '../../locales/office-company-proposal.js';
import type { Knowledge } from './office-company-proposal-review.js';

export function CompanyKnowledgeSources({
  knowledge,
  t: officeText,
}: {
  knowledge: Knowledge;
  t: ReturnType<typeof companyProposalText>;
}) {
  const sources = new Map(
    knowledge.evidence.map((source) => [JSON.stringify(source), source]),
  );
  return (
    <section className='space-y-2 rounded-md border p-3 text-sm'>
      <h4 className='font-medium'>{officeText('knowledgeSources')}</h4>
      <p className='break-all text-muted-foreground'>
        {officeText('knowledgeVersion')} · {knowledge.version}
      </p>
      <ul className='space-y-2'>
        {[...sources].map(([key, source]) => (
          <li key={key} className='break-words'>
            <p className='font-medium'>
              {source.kind === 'knowledge'
                ? officeText('knowledgeArticle') + ' · V' + source.revision
                : source.category +
                  ' · ' +
                  source.number +
                  ' · ' +
                  source.position}
            </p>
            <p>
              {source.fact} · {source.field} · {source.value}
            </p>
            <p className='break-all text-muted-foreground'>
              {source.kind === 'knowledge' ? source.documentId : source.digest}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
