import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../client/styles.css';
import '../../client/pages/settings/office-acquisition.css';
import { ImportPanel } from '../../client/pages/settings/acquisition-import-panel.js';
export function Fixture() {
  const [user, setUser] = useState(
    new URLSearchParams(location.search).get('user') ?? 'test',
  );
  const [mandate, setMandate] = useState('synthetic');
  const [open, setOpen] = useState(true);
  const [receipts, setReceipts] = useState(0);
  return (
    <main className='acq-workspace'>
      <nav aria-label='Fixture controls'>
        <button
          type='button'
          onClick={() =>
            setUser((value) => (value === 'test' ? 'other' : 'test'))
          }
        >
          Switch account
        </button>
        <button
          type='button'
          onClick={() =>
            setMandate((value) =>
              value === 'synthetic' ? 'other-mandate' : 'synthetic',
            )
          }
        >
          Switch mandate
        </button>
        {open ? (
          <button type='button' onClick={() => setOpen(false)}>
            Hide import for access refresh
          </button>
        ) : (
          <button type='button' onClick={() => setOpen(true)}>
            Open import
          </button>
        )}
        <output data-testid='receipts'>{receipts}</output>
      </nav>
      {open && (
        <ImportPanel
          key={JSON.stringify([user, mandate])}
          user={user}
          mandate={mandate}
          programIndustries={[]}
          refresh={() => setReceipts((value) => value + 1)}
          onClose={() => setOpen(false)}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
