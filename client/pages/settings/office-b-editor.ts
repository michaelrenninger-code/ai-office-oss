import { useState, useRef } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import type { Version } from './office-draft.js';
export function useOfficeDialogText() {
  const { i18n } = useTranslation();
  const german = i18n.language?.startsWith('de');
  return (de: string, en: string) => (german ? de : en);
}

export function useOfficeEditorMode(identity?: string, defaultGuided = false) {
  const [selected, setSelected] = useState<{
    identity?: string;
    automatic: boolean;
  }>();
  const position = useRef<{
    identity?: string;
    field: HTMLElement;
    panel: HTMLElement;
    scroll: number;
  }>(undefined);
  const automatic =
    selected?.identity === identity ? !!selected?.automatic : defaultGuided;

  function remember(field: EventTarget) {
    if (!(field instanceof HTMLElement)) return;
    const panel = field.closest<HTMLElement>('#sheet7');
    if (panel)
      position.current = { identity, field, panel, scroll: panel.scrollTop };
  }

  function show(next: boolean, focus?: () => void) {
    const prior = position.current;
    if (next && prior?.identity === identity && prior?.panel.isConnected)
      prior.scroll = prior.panel.scrollTop;
    setSelected({ identity, automatic: next });
    if (!next)
      requestAnimationFrame(() => {
        if (focus) focus();
        else if (prior?.identity === identity && prior?.field.isConnected) {
          prior.panel.scrollTop = prior.scroll;
          prior.field.focus({ preventScroll: true });
        }
      });
  }
  return { automatic, remember, show };
}

export function allowsCountrySelection(d: Version['definition']) {
  const source = d.sourceSettings;
  return (
    !!source &&
    (d.start === 'manual' || d.start === 'dialog') &&
    d.goals.length === 1 &&
    d.goals[0] === 'O1' &&
    source.readTables.length === 1 &&
    source.readTables[0] === 'crm:crmCompanies' &&
    ['Kunde', 'Tabelle', 'Bericht'].includes(source.origin) &&
    source.view !== 'Aktueller Verlauf' &&
    !source.filter &&
    !source.except &&
    source.conditions.every((condition) => condition === 'Profil passt')
  );
}

// Use the same pointer-relative highlight as the original profile desk.
export function officeHover(event: React.PointerEvent<HTMLElement>) {
  if (event.pointerType === 'touch') return;
  const node = (event.target as Element).closest<HTMLElement>(
    '.office-decision-choice,button:enabled',
  );
  if (!node || !event.currentTarget.contains(node)) return;
  const rect = node.getBoundingClientRect();
  node.style.setProperty('--mx', event.clientX - rect.left + 'px');
  node.style.setProperty('--my', event.clientY - rect.top + 'px');
}
