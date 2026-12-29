/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { useRef } from 'react';
import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import { Launch } from '../../client/pages/settings/office-launch.js';
import { version } from './office-preview-action-data.js';

export function Example() {
  const events = useRef(new Map<string, string>());
  return (
    <main id='ak9' data-open=''>
      <div />
      <div className='aRoot'>
        <div />
        <div className='aGrid'>
          <section className='aWork'>
            <Launch
              events={events}
              versions={[version]}
              view={4}
              identity='M-82'
              source='Bitte Prüfmuster kontrollieren.'
              ambiguous={false}
              sent={false}
              opened={false}
            />
          </section>
        </div>
      </div>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Example />);
