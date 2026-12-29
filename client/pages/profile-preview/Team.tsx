import { useState } from 'react';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Input } from '#components/ui/input';
import type { OfficeClient, Catalog } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { TransferSelect } from './TransferFields.js';
export function Team({
  api,
  catalog,
  t: officeText,
  reload,
}: {
  api: OfficeClient;
  catalog: Catalog;
  t: EditorText;
  reload: () => void;
}) {
  const options = catalog.accounts.filter((a) => !a.team);
  const [account, setAccount] = useState('');
  const [delegate, setDelegate] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState('');
  if (!api.responsibility || !options.length) return null;
  async function submit(person: string, id?: string) {
    if (!api.responsibility || !account || !person) return;
    if (confirm !== (id ?? person)) {
      setConfirm(id ?? person);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      await api.responsibility(account, person, id);
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{officeText('team')}</CardTitle>
      </CardHeader>
      <CardContent>
        <fieldset disabled={busy} className='grid gap-3'>
          <p>{officeText('teamHint')}</p>
          <TransferSelect
            label={officeText('accounts')}
            options={options}
            value={account}
            onChange={(v) => {
              setAccount(v);
              setConfirm('');
              setDelegate('');
            }}
            placeholder={officeText('accounts')}
          />
          {account && (
            <>
              {catalog.responsibilities
                ?.filter((r) => r.account === account)
                .map((r) => (
                  <Button
                    variant='outline'
                    key={r.id}
                    onClick={() => void submit(r.delegate, r.id)}
                  >
                    {confirm === r.id ? officeText('confirmTeam') : officeText('revokeTeam')} ·{' '}
                    {r.delegate}
                  </Button>
                ))}
              <Input
                value={delegate}
                onChange={(e) => {
                  setDelegate(e.target.value);
                  setConfirm('');
                }}
                aria-label={officeText('delegate')}
                placeholder={officeText('delegate')}
              />
              <Button
                disabled={!delegate.trim()}
                onClick={() => void submit(delegate.trim())}
              >
                {confirm && confirm === delegate.trim()
                  ? officeText('confirmTeam')
                  : officeText('assignTeam')}
              </Button>
            </>
          )}
          {failed && <p role='alert'>{officeText('saveError')}</p>}
        </fieldset>
      </CardContent>
    </Card>
  );
}
