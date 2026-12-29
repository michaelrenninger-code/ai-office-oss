import type { Definition } from './office-draft.js';

const offerEvent = 'Antwort fehlt';
const safeCents = BigInt(Number.MAX_SAFE_INTEGER);

export function parseOfferCents(value: string) {
  const match = /^(\d{1,14})(?:[,.](\d{1,2}))?$/u.exec(value.trim());
  if (!match) return;
  const cents =
    BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents <= safeCents ? Number(cents) : undefined;
}

export function validOfferCents(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function offerEuros(value: number, language = 'de-DE', grouped = false) {
  const digits = String(value).padStart(3, '0');
  const euros = digits.slice(0, -2);
  const separator = language.startsWith('de') ? ',' : '.';
  const whole = grouped
    ? new Intl.NumberFormat(language).format(BigInt(euros))
    : euros;
  return whole + separator + digits.slice(-2);
}

function personalTask(d: Definition) {
  return (
    d.goals.length === 1 &&
    d.goals[0] === 'O5' &&
    d.outputSettings?.owner === 'Ich' &&
    !!d.outputSettings.task?.trim()
  );
}

export function offerReminderIssue(d: Definition) {
  const cents = d.sourceSettings?.offerMinimumCents;
  if (cents === undefined) return;
  if (!validOfferCents(cents)) return 'amountError';
  if (d.event !== offerEvent || d.start !== 'event' || d.kind !== 'automation')
    return 'eventIssue';
  if (!personalTask(d)) return 'chooseOutput';
  if (
    d.sourceSettings?.trigger ||
    d.steps?.length ||
    d.agent ||
    d.agentSlot ||
    d.mapping.length
  )
    return 'bindingsIssue';
}
