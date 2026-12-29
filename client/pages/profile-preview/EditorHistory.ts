import { useState } from 'react';

// Bound retained snapshots for profiles with large source selections.
const historyLimit = 40;

type Entry<T> = { value: T; step: number };
type History<T> = {
  past: Entry<T>[];
  value: T;
  future: Entry<T>[];
  group?: string;
};

function initial<T>(value: T): History<T> {
  return { past: [], value, future: [] };
}

export function useEditorHistory<T>(base: T) {
  const [history, setHistory] = useState(() => initial(base));

  function update(change: (value: T) => T, step: number, group?: string) {
    setHistory((current) => {
      const value = change(current.value);
      const snapshot = JSON.stringify(value);
      if (snapshot === JSON.stringify(current.value)) return current;
      const grouped = group && current.group === group;
      if (grouped && snapshot === JSON.stringify(current.past.at(-1)?.value))
        return { value, past: current.past.slice(0, -1), future: [] };
      const past = grouped
        ? current.past
        : [
            ...current.past.slice(1 - historyLimit),
            { value: current.value, step },
          ];
      return { value, past, group, future: [] };
    });
  }

  function stopGrouping() {
    setHistory((current) =>
      current.group ? { ...current, group: undefined } : current,
    );
  }

  function undo() {
    setHistory((current) => {
      const entry = current.past.at(-1);
      if (!entry) return current;
      return {
        value: entry.value,
        past: current.past.slice(0, -1),
        future: [...current.future, { value: current.value, step: entry.step }],
      };
    });
  }

  function redo() {
    setHistory((current) => {
      const entry = current.future.at(-1);
      if (!entry) return current;
      return {
        value: entry.value,
        past: [...current.past, { value: current.value, step: entry.step }],
        future: current.future.slice(0, -1),
      };
    });
  }

  return {
    value: history.value,
    undoStep: history.past.at(-1)?.step,
    redoValue: history.future.at(-1)?.value,
    redoStep: history.future.at(-1)?.step,
    update,
    // Paging between stored previews changes one pending action. Undo
    // returns to the editor exactly as it was before opening the history.
    replacePreview: (value: T) =>
      setHistory((current) => ({
        ...current,
        value,
        group: undefined,
        future: [],
      })),
    stopGrouping,
    undo,
    redo,
    reset: (value: T) => setHistory(initial(value)),
  };
}
