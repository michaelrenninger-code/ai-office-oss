import { mailAddress } from './mail-target.js';

export type HistoryMessage = {
  id: string;
  direction: 'inbound' | 'sent';
  from: string;
  to: readonly string[];
  date: string;
  subject: string;
  hasAttachments?: boolean;
  spamFlag?: boolean;
  addressConflict?: boolean;
  listUnsubscribe?: boolean;
  inReplyTo?: string | null;
};

export type HistoryReview = {
  address: string;
  category: 'spam' | 'advertising' | 'legitimate' | 'unclear' | 'protected';
  count: number;
  sentCount: number;
  first: string | null;
  last: string | null;
  confidence: 'low' | 'medium' | 'high';
  reasons: string[];
  exceptions: string[];
  candidates: string[];
  rule: 'address' | 'message' | 'none';
};

function offer(message: HistoryMessage) {
  const subject = message.subject.normalize('NFKC').toLowerCase();
  return (
    /newsletter|werbung/u.test(subject) &&
    /rabatt|sonderangebot|black friday|discount|jetzt sparen|limited offer/u.test(
      subject,
    )
  );
}

function evidence(message: HistoryMessage, repeatedOffers: boolean) {
  const subject = message.subject.normalize('NFKC').toLowerCase();
  const reasons = [];
  if (
    /rechnung|mahnung|zahlung|gutschrift|kontoauszug|bestell|bestätigung|sicherheit|passwort|anmeldung|lieferung|versand|termin|frist|vertrag|kündigung|gericht|akte[nz]|invoice|payment|receipt|password|security|order confirmation|verification|sign.in|alert/u.test(
      subject,
    )
  )
    reasons.push('transaction');
  if (message.inReplyTo || /^\s*(?:re|aw|wg|fw|fwd):/u.test(subject))
    reasons.push('reply');
  if (message.hasAttachments) reasons.push('attachment');
  const keep = reasons.length > 0;
  if (message.spamFlag) reasons.push('spamFlag');
  const suspicious =
    /gewinnbenachrichtigung|garantierte rendite|casino.bonus|claim your prize|guaranteed profit|jackpot/u.test(
      subject,
    );
  if (suspicious) reasons.push('spamPattern');
  const marketing =
    /newsletter|rabatt|gutschein|sonderangebot|black friday|sale\b|discount|jetzt sparen|limited offer|werbung/u.test(
      subject,
    );
  if (marketing) reasons.push('marketing');
  if (message.listUnsubscribe) reasons.push('list');
  let category: HistoryReview['category'] = 'unclear';
  if (keep) category = 'protected';
  else if (suspicious && message.spamFlag) category = 'spam';
  else if (
    marketing &&
    (message.listUnsubscribe ||
      message.spamFlag ||
      (repeatedOffers && offer(message)))
  )
    category = 'advertising';
  else reasons.push('unknown');
  return { category, reasons };
}

// Supply one authorized mailbox snapshot at a time. Never use an address
// proposal to suppress future mail without checking each new message again.
export function reviewMailHistory(
  messages: readonly HistoryMessage[],
  exceptions: readonly string[] = [],
): HistoryReview[] {
  const protectedAddresses = new Set(exceptions.map(mailAddress));
  type Group = { incoming: HistoryMessage[]; sent: number; dates: number[] };
  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  for (const message of messages) {
    if (!message.id || seen.has(message.id)) continue;
    seen.add(message.id);
    const sent = message.direction === 'sent';
    const addresses = sent ? message.to : [message.from];
    for (const address of new Set(addresses.map(mailAddress))) {
      if (!address) continue;
      const group: Group = groups.get(address) ?? {
        incoming: [],
        sent: 0,
        dates: [],
      };
      if (sent) group.sent++;
      else group.incoming.push(message);
      const time = Date.parse(message.date);
      if (Number.isFinite(time)) group.dates.push(time);
      groups.set(address, group);
    }
  }
  return [...groups]
    .map(([address, { incoming, sent, dates }]): HistoryReview => {
      const manual = protectedAddresses.has(address);
      const reasons = new Set<string>();
      const types = new Set<HistoryReview['category']>();
      const keep: string[] = [];
      const candidates: string[] = [];
      if (manual) reasons.add('manual');
      if (sent) reasons.add('sent');
      const repeatedOffers =
        new Set(
          incoming.filter(offer).map((m) => m.subject.toLowerCase().trim()),
        ).size >= 2;
      for (const message of incoming) {
        const result = evidence(message, repeatedOffers);
        result.reasons.forEach((reason) => reasons.add(reason));
        types.add(result.category);
        const eligible =
          !manual &&
          !sent &&
          (result.category === 'spam' || result.category === 'advertising');
        (eligible ? candidates : keep).push(message.id);
      }
      const conflict = incoming.some((message) => message.addressConflict);
      if (conflict) reasons.add('addressConflict');
      const mixed = types.size > 1;
      if (mixed) reasons.add('mixed');
      const category = manual
        ? 'protected'
        : sent
          ? 'legitimate'
          : mixed || conflict
            ? 'unclear'
            : ([...types][0] ?? 'unclear');
      dates.sort((a, b) => a - b);
      return {
        address,
        category,
        count: incoming.length,
        sentCount: sent,
        first: dates.length ? new Date(dates[0]).toISOString() : null,
        last: dates.length
          ? new Date(dates[dates.length - 1]).toISOString()
          : null,
        confidence: manual ? 'high' : category === 'unclear' ? 'low' : 'medium',
        reasons: [...reasons].sort(),
        exceptions: keep,
        candidates,
        rule: !candidates.length
          ? 'none'
          : !mixed && !conflict && candidates.length >= 2
            ? 'address'
            : 'message',
      };
    })
    .sort((a, b) => a.address.localeCompare(b.address));
}
