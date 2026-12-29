import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Button} from '#components/ui/button';
import { useState } from 'react';
import { useCrmApi } from '../../components/crm/api.js';
export function Samples({
  ownerId,
  finish,
}: {
  ownerId: string;
  finish: (profile: string) => Promise<void>;
}) {
  const api = useCrmApi();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function start() {
    setBusy(true);
    try {
      const { importExamples } = await import('./office-import.js');
      const id = await importExamples(api, ownerId, (n, all) =>
        setMessage('Musterdaten · ' + n + ' von ' + all),
      );
      await finish(id);
    } catch {
      setMessage(
        'Import unvollständig. Erneut starten, um fehlende Beispiele zu ergänzen.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Disclosure className='r-trial' data-samples=''>
      <CollapsibleTrigger>Musterdaten ergänzen</CollapsibleTrigger><CollapsibleContent keepMounted>
      <p>
        Vier Fachprofile und 36 private Ablaufentwürfe. Bestehende Einträge
        bleiben erhalten. Keine Freigabe und kein Versand.
      </p>
      <Button variant='ghost' data-office-action=''
        type='button'
        className='r-violet'
        disabled={busy}
        onClick={() => void start()}
      >
        Beispiele laden
      </Button>
      {message && <p role='status'>{message}</p>}
    </CollapsibleContent></Disclosure>
  );
}
