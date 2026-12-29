import { useState } from 'react';
import type { OfficeClient } from '../../c-contract.js';
import Editor from './Editor.js';
import Transfer from './Transfer.js';
import { SettingsProfiles } from './SettingsProfiles.js';

export default function ProfileEditor({
  api,
  close,
  starter,
}: {
  api: OfficeClient;
  starter?: { icon: string; color: string; name: string };
  close?: () => void;
}) {
  const [version, setVersion] = useState(0);
  return (
    <Editor
      starter={starter}
      key={version}
      api={api}
      onDone={close}
      renderSettingsProfiles={(catalog) => (
        <SettingsProfiles catalog={catalog} />
      )}
      renderTransfer={(profile, mode, exitRef) => (
        <Transfer
          api={api}
          exitRef={exitRef}
          independentCopy={mode === 'saveAs'}
          source={mode === 'update' ? undefined : profile}
          target={mode === 'update' ? profile : undefined}
          initialMode={mode === 'example' ? 'example' : 'existing'}
          onDone={() => (close ? close() : setVersion((n) => n + 1))}
        />
      )}
    />
  );
}
