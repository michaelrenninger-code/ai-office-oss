import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import { useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MailProposal,
  Tools,
} from '../../client/pages/settings/office-mail-actions.js';
import { previewConfig } from '../../client/pages/settings/office-preview-config.js';

const config = previewConfig(
  {
    folder: 'synthetic-archive',
    num: 'K-17',
    code: 'PO 4719',
    pattern: '{Kundennummer}.{Endung}',
  },
  { 'a1.batch': '1', 'a2.batch': '1', 'a3.batch': '1', 'a5.batch': '1' },
);
type Action = ComponentProps<typeof Tools>['active'];

export function Fixture() {
  const [ids, setIds] = useState(['M-82', 'M-83']);
  const [action, setAction] = useState<Action>();
  const opener = useRef<HTMLButtonElement | undefined>(undefined);
  const safe = () => undefined;
  const close = () => {
    setAction(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  };

  const embedded = new URLSearchParams(location.search).has('embedded');
  return (
    <main className='office-surface mx-auto max-w-[70rem] p-3'>
      <div
        id='ak9'
        className={
          embedded
            ? action
              ? 'panel'
              : ''
            : 'office-island office-settings r14-trial'
        }
        data-open={embedded || undefined}
      >
        <div className={embedded ? 'aRoot' : undefined}>
          {embedded && <div className='aNav'>Post</div>}
          <div className={embedded ? 'aGrid r-work' : undefined}>
            <section className={embedded ? 'aWork' : undefined}>
              <Tools
                config={config}
                ids={ids}
                text='Bestellung'
                sent={false}
                isolate={(id) => setIds([id])}
                active={action}
                start={(value, trigger) => {
                  opener.current = trigger;
                  setAction(value);
                }}
              />
            </section>
            <section className={embedded ? 'aContent' : undefined}>
              {action && (
                <MailProposal
                  action={action}
                  letter={{
                    id: ids[0],
                    address: 'synthetic@example.test',
                    subject: 'Bestellung',
                    sent: false,
                  }}
                  sample={config}
                  results={[]}
                  hold={safe}
                  later={safe}
                  partial={safe}
                  restart={safe}
                  save={() => {
                    throw Error('This fixture must never save a proposal');
                  }}
                  close={close}
                />
              )}
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}

document.documentElement.lang = 'de-DE';
createRoot(document.getElementById('root')!).render(<Fixture />);
