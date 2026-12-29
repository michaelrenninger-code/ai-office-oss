import {
  OfficeNativeConfirmation,
  type NativePort,
} from './office-b-native.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  CircleAlert,
  ClipboardCheck,
  Clock3,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import type { isolatedOfficeResponse } from '../../../server/providers/crm/office-b-response.js';
import {
  OfficeQuestion,
  OfficeQuestionFrame,
  type QuestionAnswer,
} from './office-b-question.js';
import { useTrialAccess } from './office-trial-access.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { Button } from '#components/ui/button';

type State = Awaited<
  ReturnType<ReturnType<typeof isolatedOfficeResponse>['inspect']>
>;
export type ResponseReviewPort = {
  profileId: string;
  runId: string;
  native?: NativePort;
  inspect: () => Promise<State>;
  answer: (answer: QuestionAnswer) => Promise<State>;
};
// Only an authorized, already-bound run can be inspected. There is deliberately
// no start, external delivery or approval command in this surface.
export function OfficeResponseReview({ port }: { port: ResponseReviewPort }) {
  return (
    <Review key={JSON.stringify([port.profileId, port.runId])} port={port} />
  );
}
function Review({ port }: { port: ResponseReviewPort }) {
  const officeText = useOfficeDialogText();
  const [result, setResult] = useState<State>();
  const [readError, setReadError] = useState<'changed' | 'unavailable'>();
  const [reading, setReading] = useState(true);
  const [answerState, setAnswerState] = useState<'pending' | 'unknown'>();
  const [differentAnswer, setDifferentAnswer] = useState(false);
  const operation = useRef(0);
  const clear = useCallback((reason: 'changed' | 'unavailable' = 'changed') => {
    setResult(undefined);
    setReadError(reason);
    setReading(false);
    setAnswerState(undefined);
    setDifferentAnswer(false);
  }, []);
  const generation = useTrialAccess(port.profileId, clear);
  const refresh = useCallback(async () => {
    const seq = generation.current;
    const id = ++operation.current;
    const current = () =>
      generation.current === seq && operation.current === id;

    try {
      const next = await port.inspect();
      if (current()) {
        setResult(next);
        setReadError(undefined);
      }
    } catch (error) {
      if (current())
        clear(isAuthorizationConflict(error) ? 'changed' : 'unavailable');
    } finally {
      if (current()) setReading(false);
    }
  }, [generation, port, clear]);
  useLayoutEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void refresh();
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  async function reconcile(answer: QuestionAnswer, submit: boolean) {
    const seq = generation.current;
    const id = ++operation.current;
    const current = () =>
      generation.current === seq && operation.current === id;
    const unknown = () => {
      setAnswerState('unknown');
      return 'unknown' as const;
    };
    setAnswerState('pending');
    try {
      const next = await (submit ? port.answer(answer) : port.inspect());
      if (!current()) return 'rejected' as const;
      if (next.status === 'completed') {
        const accepted = next.classification.answerId === answer.answerId;
        setDifferentAnswer(!accepted);
        setResult(next);
        return accepted ? ('accepted' as const) : ('rejected' as const);
      }
      if (
        next.status === 'running' ||
        (next.status === 'waiting' &&
          next.stepId === answer.stepId &&
          next.question.id === answer.questionId &&
          next.question.revision === answer.revision)
      ) {
        return unknown();
      }
      setResult(next);
      return 'rejected' as const;
    } catch (error) {
      if (!current()) return 'rejected' as const;
      if (isAuthorizationConflict(error)) {
        clear();
        return 'rejected' as const;
      }
      return unknown();
    } finally {
      if (current())
        setAnswerState((state) => (state === 'pending' ? undefined : state));
    }
  }
  return (
    <div className='profile-desk guide-main guide-answer-card mx-auto max-w-3xl'>
      {readError ? (
        <div className='office-decision-status' data-tone='attention'>
          <CircleAlert aria-hidden='true' />
          <p role='alert'>
            {readError === 'changed'
              ? officeText(
                  'Zugriff oder Auftrag hat sich geändert.',
                  'Access or the job has changed.',
                )
              : officeText(
                  'Der Stand konnte nicht abgerufen werden.',
                  'The current status could not be loaded.',
                )}
          </p>
        </div>
      ) : result?.status === 'waiting' ? (
        <OfficeQuestion
          data={result.question}
          context={{
            profileId: port.profileId,
            subject: 'run',
            subjectId: port.runId,
            stepId: result.stepId,
          }}
          allowedOptionIds={
            new Set(
              result.question.mode === 'open'
                ? []
                : result.question.options.map((o) => o.id),
            )
          }
          sendAnswer={(answer) => reconcile(answer, true)}
          checkAnswer={(answer) => reconcile(answer, false)}
          checking={reading}
        />
      ) : result?.status === 'completed' ? (
        <OfficeQuestionFrame
          headingLabel={officeText(
            'Kundenantwort · Einordnung',
            'Customer reply · Classification',
          )}
          prompt={result.classification.label}
          description={
            port.native
              ? officeText(
                  'Aufgabe und Entwurf getrennt prüfen. Kein Versand.',
                  'Review task and draft separately. No delivery.',
                )
              : officeText(
                  'Isolierte Prüfung · Kein Versand',
                  'Isolated review · No delivery',
                )
          }
          busy={reading}
        >
          {differentAnswer && (
            <p
              role='status'
              className='office-decision-status'
              data-tone='attention'
            >
              <CircleAlert aria-hidden='true' />
              {officeText(
                'Für deine Antwort liegt keine Bestätigung vor. Angezeigt wird das protokollierte Ergebnis.',
                'There is no confirmation for your answer. The recorded result is shown.',
              )}
            </p>
          )}
          <div className='office-decision-results'>
            <article className='guide-result'>
              <h4>
                <ClipboardCheck aria-hidden='true' />
                {officeText('Aufgabenvorschlag', 'Task proposal')}
              </h4>
              {port.native && !reading && !differentAnswer ? (
                <OfficeNativeConfirmation
                  key={result.receipt}
                  target='task'
                  port={port.native}
                  withdraw={clear}
                >
                  <>
                    <p>{result.taskProposal.title}</p>
                  </>
                </OfficeNativeConfirmation>
              ) : (
                <>
                  <p>{result.taskProposal.title}</p>
                </>
              )}
            </article>
            <article className='guide-result'>
              <h4>
                <FileText aria-hidden='true' />
                {officeText('Persönlicher Testentwurf', 'Personal test draft')}
              </h4>
              {port.native && !reading && !differentAnswer ? (
                <OfficeNativeConfirmation
                  key={result.receipt}
                  target='draft'
                  port={port.native}
                  withdraw={clear}
                >
                  <>
                    <strong>{result.draft.subject}</strong>
                    <p className='whitespace-pre-wrap'>{result.draft.text}</p>
                  </>
                </OfficeNativeConfirmation>
              ) : (
                <>
                  <strong>{result.draft.subject}</strong>
                  <p className='whitespace-pre-wrap'>{result.draft.text}</p>
                </>
              )}
            </article>
          </div>
        </OfficeQuestionFrame>
      ) : (
        <div className='office-decision-status' data-tone='pending'>
          <Clock3 aria-hidden='true' />
          <p role='status'>
            {reading
              ? officeText('Wird geprüft …', 'Checking …')
              : result?.status === 'expired'
                ? officeText('Rückfrage abgelaufen', 'Question expired')
                : result?.status === 'running'
                  ? officeText('Prüfung läuft', 'Review in progress')
                  : officeText('Noch kein Ergebnis', 'No result yet')}
          </p>
        </div>
      )}
      <div className='office-decision-actions'>
        <Button
          type='button'
          variant='outline'
          disabled={reading || !!answerState}
          onClick={() => {
            setReading(true);
            void refresh();
          }}
        >
          <ShieldCheck aria-hidden='true' />
          {officeText('Stand neu prüfen', 'Recheck status')}
        </Button>
      </div>
    </div>
  );
}

function isAuthorizationConflict(error: unknown) {
  return [401, 403, 404, 409].some(
    (status) => (error as { status?: number } | null)?.status === status,
  );
}
