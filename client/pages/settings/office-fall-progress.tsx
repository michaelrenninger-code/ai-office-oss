import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import type { inspectCases } from '../../../server/providers/crm/office-fall-operations.js';
import { CaseRecovery } from './office-fall-recovery.js';
type View = Awaited<ReturnType<typeof inspectCases>>['caseView'];
const decisions: Record<string, string> = {
  answered: 'Fachantwort',
  wait: 'Warten',
  stop: 'Beendet',
  remind: 'Wiedervorlage',
};
const types: Record<string, string> = {
  automatic: 'Automatische Antwort',
  'paid-review': 'Kostenpflichtige Prüfung',
  'funding-declined': 'Finanzierungsform abgelehnt',
  declined: 'Absage',
  answer: 'Antwort',
};
export function CaseProgress({ value }: { value: View }) {
  return (
    <>
      {value.recovery && <CaseRecovery value={value.recovery} />}
      {value.candidates?.map((row) => (
        <p key={JSON.stringify([row.id, row.source, row.location])}>
          {row.id} · {row.source} · {row.location} ·{' '}
          {row.approved ? 'Kontaktprüfung freigegeben' : 'Kandidat'}{' '}
          {row.privateProfile && '· Privat, ohne CRM-Übernahme'}
        </p>
      ))}
      {value.status.map((s) => (
        <p key={s.key}>
          {s.id} · Stand {s.revision} ·{' '}
          {s.due
            ? new Date(s.due).toISOString()
            : s.remaining + ' offen · ' + s.processed + ' bearbeitet'}{' '}
          {s.decision && decisions[s.decision]}
        </p>
      ))}
      {value.history.map((h) => (
        <Disclosure key={h.firm}>
          <CollapsibleTrigger>
            {h.firm} · {h.history.length} Ereignisse
          </CollapsibleTrigger>
          <CollapsibleContent keepMounted>
            {h.history.map((e) => (
              <p key={e.message}>
                {e.message} · {types[e.kind]} · {new Date(e.at).toISOString()}
              </p>
            ))}
          </CollapsibleContent>
        </Disclosure>
      ))}
      {value.refresh.map((x) => (
        <p key={x.runId}>
          {x.id} · {x.version} → {x.target}
        </p>
      ))}
      {value.pendingSeries?.map((p) => (
        <p key={JSON.stringify(p)}>
          Entwurf offen · {p.id} · {p.version} · {p.recipient}
        </p>
      ))}
      {value.blockedMail && (
        <p role='status'>Postfachregel offen · Anschluss für Label fehlt.</p>
      )}
      {value.steps.map((x) => (
        <p key={x.key}>
          {x.effect === 'archive'
            ? 'Aus Posteingang entfernen'
            : 'Label setzen'}{' '}
          · {x.message} · {x.label}
        </p>
      ))}
    </>
  );
}
