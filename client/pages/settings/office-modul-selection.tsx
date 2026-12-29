import { useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { voiceStatus } from './office-editor-settings.js';
import { useCrmQuery } from '../../components/crm/api.js';

type Choice = {
  id: string;
  operation: string;
  detail: Record<string, unknown>;
};
type Props = {
  profileId: string;
  choices: Choice[];
  select: (ids: string[]) => void;
};
export function ForwardSelection({ profileId, choices, select }: Props) {
  const prefs = useCrmQuery<Record<string, Record<string, string>>>(
    'users/me/preferences',
  );
  const prefix = 'office.r14.' + profileId + '.';
  const personal = prefs.data?.[prefix + '3.0'] ?? {};
  const preview = prefs.data?.[prefix + 'preview'] ?? {};
  const sample = prefs.data?.[prefix + 'sample'];
  const usable =
    sample?.allowVoice === '1' && voiceStatus(true, personal, preview).usable;
  const drafts = choices.filter(
    (c) =>
      c.operation === 'draft' &&
      typeof c.detail.recipientId === 'string' &&
      c.detail.recipientId &&
      c.detail.accountId &&
      c.detail.signature &&
      Array.isArray(c.detail.lines) &&
      c.detail.lines.length &&
      Array.isArray(c.detail.attachments) &&
      c.detail.attachments.length,
  );
  if (!drafts.length) return null;
  return (
    <SelectDraft
      key={JSON.stringify([profileId, usable, drafts.map((d) => d.id)])}
      drafts={drafts}
      usable={usable}
      select={select}
    />
  );
}
function SelectDraft({
  drafts,
  usable,
  select,
}: {
  drafts: Choice[];
  usable: boolean;
  select: Props['select'];
}) {
  const [text, setText] = useState('');
  const [matches, setMatches] = useState<Choice[]>();
  function edit(value: string) {
    setText(value);
    setMatches(undefined);
    select([]);
  }
  function resolve() {
    const query = text
      .trim()
      .match(
        /^(?:weiterleiten an|leite (?:diese )?bestellung an) (.+?)(?: weiter)?[.!]?$/iu,
      )?.[1]
      ?.toLocaleLowerCase('de');
    const found = query
      ? drafts.filter(
          (c) => String(c.detail.recipientId).toLocaleLowerCase('de') === query,
        )
      : [];
    setMatches(found);
    select(found.length === 1 ? [found[0].id] : []);
  }
  return (
    <div>
      <label>
        Weiterleitung an Empfänger-ID
        <Input
          value={text}
          placeholder='Weiterleiten an …'
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      {usable && (
        <Button
          type='button'
          onClick={() =>
            edit('Weiterleiten an ' + String(drafts[0].detail.recipientId))
          }
        >
          Diktat simulieren · erstes Ziel
        </Button>
      )}
      <Button type='button' onClick={resolve}>
        Weiterleitung prüfen
      </Button>
      {matches?.length === 0 && (
        <p role='alert'>
          Kein eindeutiges erlaubtes Ziel gefunden. Empfänger-ID prüfen.
        </p>
      )}
      {matches && matches.length > 1 && (
        <p>Bitte einen Auftrag und ein Konto wählen.</p>
      )}
      {matches?.map((c) => (
        <div key={c.id}>
          <p>
            {String(c.detail.orderId)} · {String(c.detail.accountId)} ·{' '}
            {String(c.detail.recipientId)} · {String(c.detail.signature)}
          </p>
          {matches.length > 1 && (
            <Button
              type='button'
              onClick={() => {
                select([c.id]);
                setMatches([c]);
              }}
            >
              Diesen Entwurf auswählen
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
