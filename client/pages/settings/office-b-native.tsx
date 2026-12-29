import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { ShieldCheck } from 'lucide-react';
import type { isolatedNativeOfficeResponse } from '../../../server/providers/crm/office-b-native-response.js';
import { useOfficeDialogText } from './office-b-editor.js';

export type NativePort = ReturnType<typeof isolatedNativeOfficeResponse>;
type Target = 'task' | 'draft';
type Preview = Awaited<ReturnType<NativePort['review']>>;
type Result = Awaited<ReturnType<NativePort['inspect']>>;

export function OfficeNativeConfirmation({
  target,
  children,
  port,
  withdraw,
}: {
  target: Target;
  children: ReactNode;
  port: NativePort;
  withdraw: () => void;
}) {
  const officeText = useOfficeDialogText();
  const [preview, setPreview] = useState<Preview>();
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    const epoch = generation.current;
    lock.current = false;
    async function read() {
      try {
        const next = await port.inspect(target);
        if (epoch !== generation.current) return;
        if (next.target !== target) throw Error();
        setFailed(false);
        setResult(next);
      } catch (error) {
        if (epoch !== generation.current) return;
        if (
          [401, 403, 404, 409].includes((error as { status: number })?.status)
        )
          withdraw();
        else setFailed(true);
      } finally {
        if (epoch === generation.current) {
          setBusy(false);
          setPreview(undefined);
        }
      }
    }
    void read();
    return () => {
      generation.current = epoch + 1;
    };
  }, [port, target, withdraw]);
  async function act(action: 'review' | 'confirm' | 'inspect') {
    if (lock.current || (action === 'confirm' && !preview)) return;
    lock.current = true;
    const epoch = generation.current;
    setBusy(true);
    setFailed(false);
    setPreview(undefined);
    try {
      if (action === 'review') {
        const next = await port.review(target);
        if (epoch !== generation.current) return;
        if (next.target !== target || next.expiresAt <= Date.now())
          throw Error();
        setPreview(next);
      } else {
        const next =
          action === 'confirm' && preview
            ? await port.confirm({
                target,
                token: preview.token,
                confirmed: true,
              })
            : await port.inspect(target);
        if (epoch !== generation.current) return;
        if (next.target !== target) throw Error();
        setResult(next);
      }
    } catch (error) {
      if (epoch !== generation.current) return;
      if ([401, 403, 404, 409].includes((error as { status: number })?.status))
        withdraw();
      else setFailed(true);
    } finally {
      if (epoch === generation.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  if (!result && !failed)
    return (
      <p role='status'>{officeText('Beleg wird geprüft …', 'Checking receipt …')}</p>
    );
  const task = target === 'task';
  const uncertain = failed || result?.status === 'uncertain';
  const done = result?.status === 'proposed' || result?.status === 'saved';
  return (
    <div className='office-native' aria-busy={busy}>
      {!preview && children}
      {preview && (
        <div className='office-native-preview'>
          {preview.target === 'draft' ? (
            <>
              <p>
                {officeText('Von', 'From')} · {preview.from}
              </p>
              <p>
                {officeText('An', 'To')} · {preview.draft.recipient}
              </p>
              <strong>{preview.draft.subject}</strong>
              <p className='whitespace-pre-wrap'>{preview.draft.text}</p>
            </>
          ) : (
            <>
              <strong>{preview.proposal.title}</strong>
              <p>
                {officeText('Fällig', 'Due')} ·{' '}
                <time dateTime={preview.proposal.dueAt}>
                  {formatDue(
                    preview.proposal.dueAt,
                    preview.proposal.zone,
                    officeText('de-DE', 'en-GB'),
                  )}
                </time>
              </p>
            </>
          )}
          <small>
            {task
              ? officeText(
                  'Nur ein Vorschlag. Die Aufgabe bleibt offen zur Freigabe.',
                  'Proposal only. The task awaits approval.',
                )
              : officeText(
                  'Nur als Entwurf speichern. Kein Versand.',
                  'Save as a draft only. No delivery.',
                )}
          </small>
        </div>
      )}
      <div role='status'>
        {busy
          ? officeText('Wird abgeglichen …', 'Checking …')
          : uncertain
            ? officeText(
                'Stand unklar. Bitte Beleg prüfen.',
                'Status unknown. Check the receipt.',
              )
            : done
              ? task
                ? officeText('Aufgabe vorgeschlagen', 'Task proposed')
                : officeText('Entwurf gespeichert', 'Draft saved')
              : null}
      </div>
      <div className='office-decision-actions'>
        {!done && !uncertain && (
          <Button
            disabled={busy}
            type='button'
            variant={preview ? 'default' : 'outline'}
            onClick={() => void act(preview ? 'confirm' : 'review')}
          >
            {preview
              ? task
                ? officeText('Vorschlag bestätigen', 'Confirm proposal')
                : officeText('Entwurf speichern', 'Save draft')
              : task
                ? officeText('Aufgabe prüfen', 'Review task')
                : officeText('Entwurf prüfen', 'Review draft')}
          </Button>
        )}
        {preview ? (
          <Button
            type='button'
            variant='ghost'
            onClick={() => setPreview(undefined)}
          >
            {officeText('Abbrechen', 'Cancel')}
          </Button>
        ) : (
          <Button
            disabled={busy}
            type='button'
            variant='ghost'
            onClick={() => void act('inspect')}
          >
            <ShieldCheck />
            {officeText('Beleg prüfen', 'Check receipt')}
          </Button>
        )}
      </div>
    </div>
  );
}

function formatDue(value: string, timeZone: string, locale: string) {
  try {
    return (
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone,
      }).format(new Date(value)) +
      ' · ' +
      timeZone
    );
  } catch {
    return value;
  }
}
