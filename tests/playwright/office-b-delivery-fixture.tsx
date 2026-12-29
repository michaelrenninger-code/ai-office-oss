import { I18nRuntime } from '@nocobase/i18n';
import { I18nProvider } from '@nocobase/i18n/client';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { Button } from '../../client/components/ui/button.js';
import deDE from '../../client/locales/de-DE.js';
import {
  OfficeQuestion,
  type QuestionAnswer,
} from '../../client/pages/settings/office-b-question.js';
import type { manualDeliveryReview } from '../../server/providers/crm/office-b-delivery.js';
import '../../client/styles.css';

type Snapshot = Awaited<
  ReturnType<ReturnType<typeof manualDeliveryReview>['inspect']>
>;
declare global {
  interface Window {
    delivery: (
      action: 'inspect' | 'start' | 'answer' | 'receipt',
      answer?: QuestionAnswer,
    ) => Promise<
      | {
          state: Snapshot;
          profileId: string;
          runId: string;
        }
      | { status: 'rejected' | 'unknown' }
    >;
  }
}
const namespace = 'delivery-trial';
const i18n = new I18nRuntime({
  defaultLocale: 'de-DE',
  locales: ['de-DE'],
  applicationNamespace: namespace,
});
i18n.registerApplicationNamespace(namespace, { 'de-DE': async () => deDE });
await i18n.init();
const initial = await window.delivery('inspect');
export function Review() {
  const [snapshot, setSnapshot] = useState(initial);
  if ('status' in snapshot) return <p role='alert'>Prüfung gesperrt</p>;
  const { state, profileId, runId } = snapshot;
  if (state.status === 'ready')
    return (
      <Button onClick={async () => setSnapshot(await window.delivery('start'))}>
        Lieferung prüfen
      </Button>
    );
  if (state.status === 'completed')
    return (
      <p role='status'>
        Prüfung abgeschlossen · {state.remaining} {state.unit} offen ·{' '}
        {state.decision}
      </p>
    );
  if (state.status !== 'waiting' || state.question.mode === 'open')
    return <p role='alert'>Prüfung angehalten</p>;
  const submit = async (
    action: 'answer' | 'receipt',
    answer: QuestionAnswer,
  ) => {
    const value = await window.delivery(action, answer);
    if ('status' in value) return value.status;
    return value.state.status === 'completed'
      ? ('accepted' as const)
      : ('unknown' as const);
  };
  return (
    <OfficeQuestion
      data={state.question}
      context={{
        profileId,
        subject: 'run',
        subjectId: runId,
        stepId: state.stepId,
      }}
      allowedOptionIds={new Set(state.question.options.map((o) => o.id))}
      sendAnswer={(answer) => submit('answer', answer)}
      checkAnswer={(answer) => submit('receipt', answer)}
    />
  );
}
createRoot(document.getElementById('root')!).render(
  <I18nProvider runtime={i18n}>
    <main className='mx-auto max-w-3xl p-4'>
      <Review />
    </main>
  </I18nProvider>,
);
