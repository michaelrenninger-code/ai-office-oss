import { useEffect, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import type {
  OfficeClient,
  Profile,
  Catalog,
  SharedCompany,
  ShareChange,
} from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { TransferSelect } from './TransferFields.js';
export function SharedCompanies({
  api,
  profile,
  catalog,
  t: officeText,
}: {
  api: OfficeClient;
  profile: Profile;
  catalog: Catalog;
  t: EditorText;
}) {
  const [rows, setRows] = useState<SharedCompany[]>([]);
  const [company, setCompany] = useState('');
  const [recipient, setRecipient] = useState('');
  const [destination, setDestination] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const options = catalog.companies
    .filter(
      (c) => c.scope === profile.scope && profile.companies.includes(c.id),
    )
    .map((c) => ({ ...c, name: c.name + ' · ' + c.id.slice(0, 8) }));
  useEffect(() => {
    let current = true;
    const clear = () => {
      current = false;
      setRows([]);
      setConfirm('');
    };
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener('blur', clear);
    window.addEventListener('focus', refresh);
    void api.sharedCompanies?.(profile).then(
      (items) => {
        if (current) setRows(items);
      },
      () => {
        if (current) {
          setRows([]);
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
      window.removeEventListener('blur', clear);
      window.removeEventListener('focus', refresh);
    };
  }, [api, profile, version]);
  async function change(input: ShareChange) {
    const key = JSON.stringify(input);
    if (input.action !== 'captionCompany' && confirm !== key) {
      setConfirm(key);
      return;
    }
    if (!api.changeShare) return;
    setBusy(true);
    setFailed(false);
    setConfirm('');
    try {
      await api.changeShare(profile, input);
      setRows([]);
      setVersion((v) => v + 1);
    } catch {
      setRows([]);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const offer = {
    action: 'offerCompany',
    recipient,
    destination,
    company,
  } as const;
  return (
    <Collapsible>
      <CollapsibleTrigger>{officeText('shares')}</CollapsibleTrigger>
      <CollapsibleContent>
        <fieldset disabled={busy} className='grid gap-3 py-3'>
          <p className='wrap-anywhere'>
            {officeText('myId')} · {profile.id}
          </p>
          {options.length > 0 &&
            catalog.writeScopes?.includes(profile.scope) && (
              <>
                <p>{officeText('scopeRead')}</p>
                <TransferSelect
                  label={officeText('companies')}
                  options={options}
                  value={company}
                  onChange={(v) => {
                    setConfirm('');
                    setCompany(v);
                  }}
                  placeholder={officeText('companies')}
                />
                <Input
                  value={recipient}
                  placeholder={officeText('delegate')}
                  aria-label={officeText('delegate')}
                  onChange={(e) => {
                    setConfirm('');
                    setRecipient(e.target.value.trim());
                  }}
                />
                <Input
                  value={destination}
                  placeholder={officeText('destId')}
                  aria-label={officeText('destId')}
                  onChange={(e) => {
                    setConfirm('');
                    setDestination(e.target.value.trim());
                  }}
                />
                <Button
                  disabled={!company || !recipient || !destination}
                  onClick={() => void change(offer)}
                >
                  {confirm === JSON.stringify(offer)
                    ? officeText('confirmTeam')
                    : officeText('offer')}
                </Button>
              </>
            )}
          {rows.map((r) => {
            const revoke = {
              action: 'revokeCompany',
              id: r.id,
              revision: r.revision,
            } as const;
            return (
              <div key={r.id} className='grid gap-2 wrap-anywhere'>
                {r.recipient ? (
                  <>
                    <p>
                      {options.find((c) => c.id === r.company)?.name ??
                        r.company}{' '}
                      · {r.recipient}
                    </p>
                    <Button
                      variant='outline'
                      onClick={() => void change(revoke)}
                    >
                      {confirm === JSON.stringify(revoke)
                        ? officeText('confirmTeam')
                        : officeText('revokeShare')}
                    </Button>
                  </>
                ) : (
                  <>
                    <p>
                      {r.name} · {r.company}
                    </p>
                    <Input
                      value={r.caption ?? ''}
                      aria-label={officeText('caption')}
                      placeholder={officeText('caption')}
                      onChange={(e) =>
                        setRows((items) =>
                          items.map((item) =>
                            item.id === r.id
                              ? { ...item, caption: e.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                    <Button
                      variant='outline'
                      onClick={() =>
                        void change({
                          action: 'captionCompany',
                          id: r.id,
                          revision: r.revision,
                          caption: r.caption ?? '',
                        })
                      }
                    >
                      {officeText('caption')}
                    </Button>
                  </>
                )}
              </div>
            );
          })}
          {failed && <p role='alert'>{officeText('saveError')}</p>}
        </fieldset>
      </CollapsibleContent>
    </Collapsible>
  );
}
