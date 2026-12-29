/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import { Launch } from '../../client/pages/settings/office-launch.js';
import { TrialHistory } from '../../client/pages/settings/office-trial-history.js';
import { corrected, versions } from './office-launch-data.js';

export function Example() {
  const [revisionTwo, setRevisionTwo] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [view, setView] = useState(4);
  const events = useRef(new Map<string, string>());
  const initial = versions.find((v) => v.definition.event === 'Antwort fehlt')!;
  return (
    <main id='ak9' data-open=''>
      <div />
      <div className='aRoot'>
        <header className='aRow' style={{ position: 'relative', zIndex: 10 }}>
          <button type='button' onClick={() => setRevisionTwo(true)}>
            Testfassung 2 laden
          </button>
          <button type='button' onClick={() => setShowHistory(true)}>
            Historie Fassung 1
          </button>
          <button type='button' onClick={() => setView(9)}>
            Unternehmensansicht
          </button>
        </header>
        <div className='aGrid'>
          <section className='aWork'>
            <Launch
              events={events}
              versions={revisionTwo ? versions.map(corrected) : versions}
              view={view}
              identity={view === 4 ? 'M-82' : 'test-company'}
              source='Synthetischer Beleg'
              ambiguous={false}
              sent={false}
              opened={false}
            />
            {showHistory && (
              <section aria-label='Archivierte Fassung'>
                <TrialHistory version={initial} current={false} />
              </section>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Example />);
