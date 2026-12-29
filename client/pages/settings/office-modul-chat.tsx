import type { Version } from './office-draft.js';
import { useState } from 'react';
import { createUuid } from '@nocobase/app-client';
import { useCrmApi } from '../../components/crm/api.js';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
type Reply = {
  labels?: Partial<Record<string, string>>;
  company: string;
  received?: { agent: string; complete: number; fields: string[] };
  revision: number;
  answer: {
    orderId: string;
    lineId: string;
    kind: string;
    value: string;
    location: string;
  }[];
};
type Props = {
  version: Version;
  profileId: string;
  relationshipId: string;
  messageId?: string;
};
export function OrderChat(props: Props) {
  return (
    <BoundOrderChat
      key={JSON.stringify([
        props.profileId,
        props.relationshipId,
        props.messageId,
        props.version?.flowId,
        props.version?.revision,
        props.version?.sequence,
        props.version?.active,
      ])}
      {...props}
    />
  );
}
function BoundOrderChat({
  profileId,
  relationshipId,
  messageId,
  version,
}: Props) {
  const api = useCrmApi();
  const [chatId, setChatId] = useState(() => createUuid());
  const [revision, setRevision] = useState(0);
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<Reply>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const target =
    version?.active && version.definition.goals.includes('O6')
      ? version.definition.outputSettings
      : undefined;
  async function ask(transfer = false) {
    if (busy || !question.trim() || !relationshipId.trim()) return;
    setBusy(true);
    setReply(undefined);
    setFailed(false);
    try {
      const { data } = await api<{ data: Reply }>(
        'systemSettings/officeEvidence',
        'POST',
        {
          action: 'question',
          binding: {
            flowId: version.flowId,
            revision: version.revision,
            sequence: version.sequence,
          },
          profileId,
          chatId,
          revision,
          view: messageId ? 'Postfach' : 'Aufträge',
          messageId,
          question,
          ...(transfer && target && version
            ? {
                transfer: {
                  confirm: true,
                  agent: target.transfer,
                  flowId: version.flowId,
                  revision: version.revision,
                  sequence: version.sequence,
                },
              }
            : {}),
          ...(revision === 0 ? { filter: { relationshipId } } : {}),
        },
      );
      setRevision(data.revision);
      setReply(data);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label='Auftragsstand'>
      <label>
        Frage zum Auftragsstand
        <Input
          maxLength={1000}
          disabled={busy}
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            setReply(undefined);
            setFailed(false);
          }}
        />
      </label>
      <Button
        type='button'
        disabled={busy || !question.trim() || !relationshipId.trim()}
        onClick={() => void ask()}
      >
        Auftragsstand abfragen
      </Button>
      {(failed || revision > 0) && (
        <Button
          type='button'
          disabled={busy}
          onClick={() => {
            setChatId(createUuid());
            setReply(undefined);
            setQuestion('');
            setFailed(false);
            setRevision(0);
          }}
        >
          Neuer Verlauf
        </Button>
      )}
      {failed && (
        <p role='alert'>
          Kundenbeziehung, Zugriff und Frage prüfen. Für einen neuen Verlauf die
          Auswahl erneut öffnen.
        </p>
      )}
      {reply && (
        <div role='status'>
          <strong>{reply.company}</strong>
          {reply.answer.length === 0 && (
            <p>Keine belegten Angaben zur Frage verfügbar.</p>
          )}
          {reply.answer.map((row) => (
            <p key={JSON.stringify(row)}>
              {row.orderId} · {row.lineId} ·{' '}
              {reply.labels?.[row.kind] ?? row.kind} · {row.value} ·{' '}
              {row.location}
            </p>
          ))}
          {reply.received ? (
            <p>
              {reply.received.agent} · Vollständigkeit geprüft für{' '}
              {reply.received.complete} Angaben
            </p>
          ) : (
            target &&
            version &&
            reply.answer.length > 0 && (
              <div>
                <p>
                  {version.definition.instructions} · {target.subset} ·{' '}
                  {target.payload.join(', ')}
                </p>
                <Button
                  type='button'
                  disabled={busy}
                  onClick={() => void ask(true)}
                >
                  An {target.transfer} zur Vollständigkeitsprüfung übergeben
                </Button>
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}
