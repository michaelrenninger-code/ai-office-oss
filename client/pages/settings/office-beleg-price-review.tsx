import { displayExact, numberStyle } from './office-number-style.js';
import type { ProfileRule } from '../../../server/providers/crm/office-profile-rules.js';
import { evidenceText } from '../../locales/office-evidence.js';
import type { PriceIssue } from '../../../server/providers/crm/office-beleg-target.js';
import { belegText } from '../../locales/office-beleg.js';
import { belegPriceText } from '../../locales/office-beleg-price.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';

type Location = { page: number; line: number; column: number; raw?: string };
type Source = { id: string; version: string; positionId: string };
export type PriceReview = {
  fileId: string;
  orderId: string;
  version: string;
  lineId: string;
  revision: number;
  location: Location;
  pagination?: 'pages' | 'sections';
  sources?: { kind: string; id: string; version: string }[];
  amounts: {
    currency: string;
    scale: 0 | 2;
    total: string;
    delivered: string;
    open: string;
    invoiced?: string;
    credited?: string;
    invoiceNet?: string;
    netDelivered?: string;
  };
  quantities: {
    ordered: number;
    delivered: number;
    open: number;
    unit: string;
  };
  threshold?: 'equal' | 'above' | 'below';
  fingerprint: string;
  settlementSources?: (Source & {
    kind: string;
    fields: { amount: Location; currency: Location };
    appliesTo?: Source;
  })[];
  deliverySources?: (Source & {
    fields: { quantity: Location; unit: Location };
  })[];
};
export function PriceProposal({
  item,
  language,
  rules = [],
}: {
  rules?: ProfileRule[];
  item: PriceReview;
  language: string;
}) {
  const t = evidenceText(language);
  const b = belegText(language);
  const { label } = belegPriceText(language);
  const { amounts, quantities, location } = item;
  const { scale, currency } = amounts;
  const moneyStyle = numberStyle(rules, currency);
  const quantityStyle = numberStyle(rules, quantities.unit);
  const quantity = (value: number) =>
    quantityStyle
      ? displayExact(String(value), 0, quantityStyle)
      : value.toLocaleString(language);
  const formatter = new Intl.NumberFormat(language, {
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  });
  // Keep minor units exact even above Number.MAX_SAFE_INTEGER.
  const money = (raw: string) => {
    if (moneyStyle)
      return displayExact(raw, scale, moneyStyle) + ' ' + currency;
    const n = BigInt(raw),
      base = 10n ** BigInt(scale);
    const fraction = (n % base).toLocaleString(language, {
      useGrouping: false,
      minimumIntegerDigits: scale || 1,
    });
    return (
      formatter
        .formatToParts(n / base)
        .map((part) => (part.type === 'fraction' ? fraction : part.value))
        .join('') +
      ' ' +
      currency
    );
  };
  const cite = (
    { page, line, column }: Location,
    pagination?: PriceReview['pagination'],
  ) =>
    `${pagination === 'sections' ? b.section : t.page} ${page} · ${t.line} ${line} · ${t.column} ${column}`;
  const source = ({ id, version, positionId }: Source) =>
    `${id} · ${t.version} ${version} · ${positionId}`;
  const settlement = (
    ['invoiced', 'credited', 'invoiceNet', 'netDelivered'] as const
  ).flatMap((key) =>
    amounts[key] === undefined ? [] : [{ key, value: amounts[key] }],
  );
  const otherSources = item.sources?.filter(
    (reference) =>
      ![
        ...(item.deliverySources ?? []),
        ...(item.settlementSources ?? []),
      ].some(
        (detail) =>
          detail.id === reference.id && detail.version === reference.version,
      ),
  );
  return (
    <section
      className='min-w-0 space-y-2 break-words rounded-md border p-3 [overflow-wrap:anywhere]'
      aria-label={[label('status'), item.orderId, item.lineId]
        .filter(Boolean)
        .join(' · ')}
    >
      <strong>
        {label('status')} ·{' '}
        {[item.orderId, item.lineId].filter(Boolean).join(' · ')} · {t.version}{' '}
        {item.revision}
      </strong>
      <p className='text-muted-foreground'>
        {label('priceSource')} · {item.fileId} · {t.version} {item.version} ·{' '}
        {cite(location, item.pagination)}
      </p>
      <dl>
        {(['total', 'delivered', 'open'] as const).map((key) => (
          <div
            key={key}
            className='flex min-w-0 flex-wrap justify-between gap-x-3 tabular-nums'
          >
            <dt>{t[key]}</dt>
            <dd className='min-w-0'>
              {quantity(quantities[key === 'total' ? 'ordered' : key])}{' '}
              {quantities.unit} · {money(amounts[key])}
            </dd>
          </div>
        ))}
        {settlement.map(({ key, value }) => (
          <div
            key={key}
            className='flex min-w-0 flex-wrap justify-between gap-x-3 tabular-nums'
          >
            <dt>{key === 'netDelivered' ? b.netDelivered : label(key)}</dt>
            <dd className='min-w-0'>{money(value)}</dd>
          </div>
        ))}
      </dl>
      {item.threshold && <p>{t[item.threshold]}</p>}
      {!!(
        item.settlementSources?.length ||
        item.deliverySources?.length ||
        otherSources?.length
      ) && (
        <Disclosure>
          <CollapsibleTrigger className='min-w-0 whitespace-normal text-start underline-offset-4 hover:underline'>
            {label('sources')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className='mt-2 space-y-2'>
              {item.deliverySources?.map((entry) => (
                <li
                  key={JSON.stringify([
                    entry.id,
                    entry.version,
                    entry.positionId,
                  ])}
                >
                  <p>
                    {label('deliverySource')} · {source(entry)}
                  </p>
                  <p>
                    {label('quantityField')} {entry.fields.quantity.raw} ·{' '}
                    {cite(entry.fields.quantity)}
                  </p>
                  <p>
                    {label('unitField')} {entry.fields.unit.raw} ·{' '}
                    {cite(entry.fields.unit)}
                  </p>
                </li>
              ))}
              {item.settlementSources?.map((entry) => (
                <li
                  key={JSON.stringify([
                    entry.id,
                    entry.version,
                    entry.positionId,
                  ])}
                >
                  <p>
                    {label(entry.kind === 'credit' ? 'credited' : 'invoiced')} ·{' '}
                    {source(entry)}
                  </p>
                  <p>
                    {label('amountField')} {entry.fields.amount.raw} ·{' '}
                    {cite(entry.fields.amount)}
                  </p>
                  <p>
                    {label('currencyField')} {entry.fields.currency.raw} ·{' '}
                    {cite(entry.fields.currency)}
                  </p>
                  {entry.appliesTo && (
                    <p>
                      {label('against')} · {source(entry.appliesTo)}
                    </p>
                  )}
                </li>
              ))}
              {otherSources?.map((entry) => (
                <li key={JSON.stringify(entry)}>
                  {entry.id} · {t.version} {entry.version}
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Disclosure>
      )}
    </section>
  );
}

export function BelegPriceIssue({
  item,
  language,
}: {
  item: PriceIssue;
  language: string;
}) {
  const { reason, label } = belegPriceText(language);
  const t = evidenceText(language);
  const b = belegText(language);
  return (
    <div className='min-w-0 space-y-1 break-words rounded-md border p-3 [overflow-wrap:anywhere]'>
      <p>
        <strong>{label('clarification')}</strong> · {item.name ?? item.fileId} ·{' '}
        {t.version} {item.version} · {reason(item.reason)}
      </p>
      {item.location && (
        <p className='text-muted-foreground'>
          {b.position} {item.location.position} ·{' '}
          {item.location.pagination === 'sections' ? b.section : t.page}{' '}
          {item.location.page} · {t.line} {item.location.line} · {t.column}{' '}
          {item.location.column}
        </p>
      )}
      <p>{b.correction}</p>
    </div>
  );
}
